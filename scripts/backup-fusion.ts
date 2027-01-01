/**
 * A copy of every tool library in Fusion's cloud, holders and presets included, to
 * go back to. Read-only toward Fusion.
 *
 *   npm run fusion:backup            # save and check a new copy
 *   npm run fusion:backup -- <dir>   # only check a copy that's already there
 *
 * The check has Fusion build each saved library in its memory, which saves nothing
 * there, and compares the result with what's in the cloud now.
 */
import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { runFusionScript } from "@/lib/fusion/run-script";

type Entry = { url: string; file: string; entries: number; presets: number };
type Json = { data: { "start-values"?: { presets?: unknown[] } }[]; version: number };

const ROOT = path.join(homedir(), "Backups", "quicktool", "fusion");
const presetsIn = (j: Json) => j.data.reduce((n, t) => n + (t["start-values"]?.presets?.length ?? 0), 0);

const LIST = `
import adsk.core, adsk.cam, json

def run(context):
    libs = adsk.cam.CAMManager.get().libraryManager.toolLibraries
    out = []
    def walk(u):
        out.extend(a.toString() for a in libs.childAssetURLs(u))
        for f in libs.childFolderURLs(u):
            walk(f)
    walk(libs.urlByLocation(adsk.cam.LibraryLocations.CloudLibraryLocation))
    print(json.dumps({"urls": out}))
`;

// An empty library is falsy in Python, so it's compared with None.
const READ = (url: string) => `
import adsk.core, adsk.cam, json

def run(context):
    libs = adsk.cam.CAMManager.get().libraryManager.toolLibraries
    lib = libs.toolLibraryAtURL(adsk.core.URL.create(json.loads(${JSON.stringify(JSON.stringify(url))})))
    print(json.dumps({"error": "Fusion couldn't open it."} if lib is None else {"count": lib.count, "text": lib.toJson()}))
`;

// Reads the file itself: the whole library in the script would be too long for one call.
const CHECK = (url: string, file: string) => `
import adsk.core, adsk.cam, json

def same(a, b):
    if isinstance(a, dict) and isinstance(b, dict):
        return set(a) == set(b) and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) <= 1e-6 * max(1, abs(a), abs(b))
    return a == b

def run(context):
    libs = adsk.cam.CAMManager.get().libraryManager.toolLibraries
    with open(json.loads(${JSON.stringify(JSON.stringify(file))}), encoding="utf-8") as f:
        text = f.read()
    saved = json.loads(text)
    built = adsk.cam.ToolLibrary.createFromJson(text)
    live = libs.toolLibraryAtURL(adsk.core.URL.create(json.loads(${JSON.stringify(JSON.stringify(url))})))
    by = lambda lib: {t["guid"]: t for t in json.loads(lib.toJson())["data"]}
    want = {t["guid"]: t for t in saved["data"]}
    got = None if built is None else by(built)
    now = None if live is None else by(live)
    print(json.dumps({
        "built": -1 if built is None else built.count,
        "different": [] if got is None else [t.get("description", "") for g, t in want.items() if not same(got.get(g), t)],
        "asInCloud": now is not None and same(now, want),
    }))
`;

async function save(): Promise<string> {
  const { urls } = await runFusionScript<{ urls: string[] }>(LIST);
  if (urls.length === 0) throw new Error("Fusion shows no cloud libraries. Is it signed in and online?");
  const dir = path.join(ROOT, new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const entries: Entry[] = [];
  for (const url of urls) {
    const { count, text } = await runFusionScript<{ count: number; text: string }>(READ(url));
    const json = JSON.parse(text) as Json;
    if (json.data.length !== count) throw new Error(`${url}: read ${json.data.length} of ${count}.`);
    const file = path.join(...url.replace(/^\w+:\/\//, "").split("/").map((p) => p.replace(/[^\w .-]+/g, "_"))) + ".json";
    const to = path.join(dir, file);
    mkdirSync(path.dirname(to), { recursive: true });
    // Fusion's own text, untouched. Never over another one.
    writeFileSync(to, text, { flag: "wx" });
    entries.push({ url, file, entries: count, presets: presetsIn(json) });
  }
  // Last: a folder without it is a copy that didn't finish.
  writeFileSync(path.join(dir, "contents.json"), JSON.stringify(entries, null, 1), { flag: "wx" });
  return dir;
}

async function check(dir: string): Promise<boolean> {
  if (!existsSync(path.join(dir, "contents.json"))) throw new Error(`Not a finished copy: ${dir}`);
  const entries = JSON.parse(readFileSync(path.join(dir, "contents.json"), "utf8")) as Entry[];
  let good = true;
  for (const e of entries) {
    const r = await runFusionScript<{ built: number; different: string[]; asInCloud: boolean }>(CHECK(e.url, path.join(dir, e.file)));
    const ok = r.built === e.entries && r.different.length === 0;
    good &&= ok;
    const problem = `Fusion made ${r.built} of ${e.entries}${r.different.length > 0 ? `, different: ${r.different.join("; ")}` : ""}`;
    console.log(`${ok ? "ok " : "BAD"} ${e.url}: ${e.entries} entries, ${e.presets} presets${ok ? "" : ` (${problem})`}${r.asInCloud ? "" : " (the cloud has changed since)"}`);
  }
  const sum = (k: "entries" | "presets") => entries.reduce((n, e) => n + e[k], 0);
  console.log(`${entries.length} libraries, ${sum("entries")} entries, ${sum("presets")} presets in ${dir}`);
  return good;
}

async function main(): Promise<void> {
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : await save();
  if (!(await check(dir))) throw new Error("Not every library came back the same. Don't count on this copy.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
