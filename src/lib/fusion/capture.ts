import { renameSync, writeFileSync } from "node:fs";
import { runFusionScript } from "@/lib/fusion/run-script";
import { normalizeSnapshot, type RawSnapshot } from "@/lib/fusion/snapshot";

// Reads Fusion's "Standard Tools" cloud folder through the Fusion-Essentials MCP
// server into data/standard-tools.json: `npm run fusion:capture`, or "Read Fusion
// again" on the import page.
//
// READ-ONLY toward Fusion: it runs one script with read_only=true that only calls
// tool.toJson(). The one thing that writes to Standard Tools is src/lib/feeds/send.ts.

// Another name only to try things on a copy of the folder.
const FOLDER = process.env.FUSION_TOOLS_FOLDER ?? "Standard Tools";

// Runs inside Fusion. Walks the cloud folder (sub-folders included) and dumps
// every library's tools as Fusion's own JSON.
const DUMP_SCRIPT = `
import adsk.core, adsk.cam, json

def run(context):
    libs = adsk.cam.CAMManager.get().libraryManager.toolLibraries
    root = libs.urlByLocation(adsk.cam.LibraryLocations.CloudLibraryLocation)
    out = {"libraries": []}
    def walk(folder_url, inside):
        for f in libs.childFolderURLs(folder_url):
            if not inside and not f.toString().rstrip('/').endswith("/" + ${JSON.stringify(FOLDER)}):
                continue
            walk(f, True)
        if not inside:
            return
        for a in libs.childAssetURLs(folder_url):
            lib = libs.toolLibraryAtURL(a)
            tools = [json.loads(lib.item(i).toJson()) for i in range(lib.count)]
            out["libraries"].append({"url": a.toString(), "version": json.loads(lib.toJson())["version"], "tools": tools})
    walk(root, False)
    print(json.dumps(out))
`;

/** Replaces the snapshot file once the whole folder was read and makes sense. */
export async function captureStandardTools(outPath: string): Promise<{ libraries: number; tools: number; snapshot: RawSnapshot }> {
  const dump = await runFusionScript<{ libraries: RawSnapshot["libraries"] }>(DUMP_SCRIPT, { timeoutMs: 90_000 });
  if (dump.libraries.length === 0) throw new Error(`No libraries found under "${FOLDER}".`);

  const snapshot = {
    source: `fusion:${FOLDER}`,
    capturedAt: new Date().toISOString(),
    libraries: dump.libraries,
  };
  // A read that doesn't parse, or a write cut short, must not lose the good copy.
  normalizeSnapshot(snapshot);
  const part = `${outPath}.part`;
  writeFileSync(part, JSON.stringify(snapshot, null, 1) + "\n");
  renameSync(part, outPath);
  return { libraries: dump.libraries.length, tools: dump.libraries.reduce((n, l) => n + l.tools.length, 0), snapshot };
}
