/** The panel add-in's scripts, to run inside Fusion from the command line. */
import { readFileSync } from "node:fs";
import path from "node:path";

export { runFusionScript } from "@/lib/fusion/run-script";

// The panel add-in's Python files, sent as script text so the command line and
// the panel read and write a document with the same code.
const addin = (file: string) => readFileSync(path.join(import.meta.dirname, "..", "..", "addin", "QuickTool", "qt", file), "utf8");

/** A read-only script: one call into doc_read.py, printed as JSON. */
export const readScript = (call: string) => `${addin("doc_read.py")}

def run(context):
    try:
        print(json.dumps(${call}))
    except DocError as e:
        print(json.dumps({"error": str(e)}))
`;

/** A script that writes: one call into doc_write.py, printed as JSON. */
export const writeScript = (call: string) => `${addin("doc_write.py")}

def run(context):
    print(json.dumps(${call}))
`;
