import "server-only";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { captureStandardTools } from "@/lib/fusion/capture";
import { runFusionScript } from "@/lib/fusion/run-script";
import type { RawSnapshot } from "@/lib/fusion/snapshot";
import { presetExpressions, type RawPreset } from "./presets";
import { changesKey, feedsOverview, isSending, SENDING, setSending, syncFeeds, toolsIn, type PendingChange } from "./store";

// Puts the changes made here into the presets in Fusion's Standard Tools. The
// only thing in this app that writes there, and presets are all it writes
// 

type WantPreset = { name: string; values: [string, string][] };
export type ToolJob = { guid: string; expect: RawPreset[]; change: (WantPreset & { guid: string })[]; add: (WantPreset & { line: string })[]; remove: string[] };
export type LibraryJob = { url: string; tools: ToolJob[] };
export type LibraryResult = { url: string } & (
  | { ok: true; added: Record<string, string>; presets: Record<string, RawPreset[]> }
  | { ok: false; reason: string; putBack: boolean | null }
);

/** What to do in Fusion, library by library. */
export function jobFor(changes: PendingChange[]): LibraryJob[] {
  const libraries = new Map<string, Map<string, ToolJob>>();
  for (const c of changes) {
    const tools = libraries.get(c.tool.url) ?? new Map<string, ToolJob>();
    libraries.set(c.tool.url, tools);
    const job = tools.get(c.tool.guid) ?? { guid: c.tool.guid, expect: c.tool.presets, change: [], add: [], remove: [] };
    tools.set(c.tool.guid, job);
    const preset = { name: c.line.presetName, values: presetExpressions(c.tool, c.cut, c.tool.unit) };
    if (c.change.kind === "remove") job.remove.push(c.line.fusionPresetGuid!);
    else if (c.change.kind === "add") job.add.push({ ...preset, line: c.line.id });
    else job.change.push({ ...preset, guid: c.line.fusionPresetGuid! });
  }
  return [...libraries].map(([url, tools]) => ({ url, tools: [...tools.values()] }));
}

const helper = () => readFileSync(path.join(process.cwd(), "helpers", "fusion-presets", "write_presets.py"), "utf8");

/**
 * Writes one library in Fusion. The job goes in as a string inside a string, so
 * nothing in a name can become code. When Fusion stops halfway nobody knows what
 * it saved (`putBack: null`); reading it again afterwards tells.
 */
export async function writePresets(library: LibraryJob, writer = helper()): Promise<LibraryResult> {
  const job = JSON.stringify(JSON.stringify(library));
  const script = `${writer}

import adsk.core, adsk.cam

def run(context):
    print(json.dumps(write_job(adsk, json.loads(${job}))))
`;
  try {
    return { url: library.url, ...(await runFusionScript<Omit<LibraryResult, "url">>(script, { write: true })) } as LibraryResult;
  } catch (e) {
    console.error("feeds and speeds: writing to Fusion failed", library.url, e);
    return { url: library.url, ok: false, reason: "Fusion stopped with an error (details are in the server log).", putBack: null };
  }
}

const BACKUPS = path.join("data", "fusion-backups");
const KEEP = 40;

/** Copies of the libraries about to change, each one a file Fusion's Tool Library can import. */
function backUp(raw: RawSnapshot, urls: string[], now: Date): string {
  const root = path.join(process.cwd(), BACKUPS);
  const name = now.toISOString().replace(/[:.]/g, "-");
  mkdirSync(path.join(root, name), { recursive: true });
  for (const url of urls) {
    const lib = raw.libraries.find((l) => l.url === url);
    if (lib?.version === undefined) throw new Error(`No copy to go back to: ${url}`);
    const file = url.replace(/^\w+:\/\//, "").replace(/\.json$/, "").replace(/[^\w .-]+/g, " - ");
    writeFileSync(path.join(root, name, `${file}.json`), JSON.stringify({ data: lib.tools, version: lib.version }, null, 1), { flag: "wx" });
  }
  for (const old of readdirSync(root).sort().slice(0, -KEEP)) rmSync(path.join(root, old), { recursive: true });
  return path.join(BACKUPS, name);
}

export type SendResult =
  | { ok: true; sent: number; backup: string; problems: string[] }
  | { ok: false; status: 409; error: string };

/** Which changes to send: one RTA's, or everything that waits in these libraries. */
export type SendScope = { rtaId: string } | { libraries: string[] };
export const inScope = (scope: SendScope) => (c: PendingChange): boolean => ("rtaId" in scope ? c.rtaId === scope.rtaId : scope.libraries.includes(c.tool.url));

/**
 * Sends the changes in `scope`, one library after the other. `key` stands for them as the person saw them: Fusion is
 * read again first, and if that moves anything nothing is sent. Throws only while
 * nothing has been written; from then on it always says what happened.
 */
export async function sendChanges(scope: SendScope, key: string, now = new Date()): Promise<SendResult> {
  if (isSending()) return { ok: false, status: 409, error: SENDING };
  setSending(true);
  try {
    const file = path.join(process.cwd(), "data", "standard-tools.json");
    const { snapshot } = await captureStandardTools(file);
    await syncFeeds({ fresh: true });
    const changes = (await feedsOverview(toolsIn(snapshot))).pending.filter(inScope(scope));
    if (changes.length === 0 || changesKey(changes) !== key) {
      return { ok: false, status: 409, error: "Something changed in the meantime, here or in Fusion. Nothing was sent. Look at the changes again." };
    }
    const job = jobFor(changes);
    const writer = helper();
    const backup = backUp(snapshot, job.map((l) => l.url), now);

    const problems: string[] = [];
    const name = (url: string) => changes.find((c) => c.tool.url === url)?.tool.library ?? url;
    const done = new Set<string>();
    /** Nobody knows what Fusion saved there; reading it again tells. */
    const unsure = new Set<string>();
    const added: [string, string][] = [];
    for (const [i, library] of job.entries()) {
      const r = await writePresets(library, writer);
      if (r.ok) {
        done.add(r.url);
        added.push(...Object.entries(r.added));
        continue;
      }
      problems.push(`${name(r.url)}: ${r.reason}${r.putBack === true ? " Nothing in it was changed." : ` Check it in Fusion; the copy from before is in ${backup}.`}`);
      console.error("feeds and speeds: a library wasn't sent", r, backup);
      if (r.putBack === null) unsure.add(r.url);
      // Not sure what Fusion is doing: don't start on the next one.
      if (r.putBack !== true) {
        const rest = job.slice(i + 1).map((l) => name(l.url));
        if (rest.length > 0) problems.push(`Not sent: ${rest.join(", ")}.`);
        break;
      }
    }

    const inFusion = changes.filter((c) => done.has(c.tool.url));
    try {
      for (const [line, guid] of added) await db.cuttingData.updateMany({ where: { id: line }, data: { fusionPresetGuid: guid } });
      // Fusion's own numbers, read back, decide what counts as sent.
      const after = toolsIn((await captureStandardTools(file)).snapshot);
      await syncFeeds({ fresh: true });
      const now = await feedsOverview(after);
      // A line that took over another number from Fusion doesn't wait any more, but it isn't what was sent.
      const left = new Set([...now.pending, ...now.followed].map((c) => c.line.id));
      for (const c of inFusion) if (left.has(c.line.id)) problems.push(`RTA #${c.rtaNumber ?? "?"} ${c.line.presetName}: Fusion didn't take it as it is here.`);
      return { ok: true, sent: changes.filter((c) => (done.has(c.tool.url) || unsure.has(c.tool.url)) && !left.has(c.line.id)).length, backup, problems };
    } catch (e) {
      console.error("feeds and speeds: sent, but reading Fusion back failed", e);
      problems.push("Reading Fusion back afterwards failed. Press Read Fusion again on the Fusion import page: after that, this page shows what's really left.");
      return { ok: true, sent: inFusion.length, backup, problems };
    }
  } finally {
    setSending(false);
  }
}
