import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import type { ChangeoverLabel } from "./changeover-label";
import { qlProblem, type ToolTag } from "./tag";

// The tag is drawn and printed by a small Python program (helpers/tool-tag), with
// the brother_ql library. The picture on
// the page and the print come from the same drawing.

const helperPath = (file: string) => path.join(process.cwd(), "helpers", "tool-tag", file);
const TAG = "tool_tag.py";
const CHANGEOVER = "changeover_label.py";
const PYTHON = process.env.TOOL_TAG_PYTHON || "/usr/bin/python3";
const PRINTER = process.env.TOOL_TAG_PRINTER || "usb://0x04f9:0x20c0";
const TIMEOUT_MS = 30_000;

type Printed = { ok: true } | { ok: false; error: string };

let printing = false;

function helper(file: string, args: string[], content: ToolTag | ChangeoverLabel): Promise<Buffer> {
  // Fusion's PYTHONHOME stops every other Python on this Mac from starting.
  const env = { ...process.env };
  delete env.PYTHONHOME;
  delete env.PYTHONPATH;
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/arch", ["-arm64", PYTHON, "-B", helperPath(file), ...args], { env, timeout: TIMEOUT_MS });
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => (err += b));
    child.stdin.on("error", () => {}); // it stopped early; "close" says so
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.trim().split("\n").at(-1) || "the tag helper stopped"))));
    child.stdin.end(JSON.stringify(content));
  });
}

/** The tag as a picture. */
export const tagPicture = (tag: ToolTag): Promise<Buffer> => helper(TAG, ["png"], tag);

/** Prints one tag on the QL-600. Never tries twice by itself: a second tag is a wasted label. */
export const printTag = (tag: ToolTag): Promise<Printed> => print(TAG, tag, "tag");

/** Prints the changeover label: one, or more when the job has too many tools for one. */
export const printChangeoverLabel = (label: ChangeoverLabel): Promise<Printed> => print(CHANGEOVER, label, "label");

async function print(file: string, content: ToolTag | ChangeoverLabel, what: "tag" | "label"): Promise<Printed> {
  if (printing) return { ok: false, error: "The QL-600 is still printing." };
  printing = true;
  try {
    const answer = z.object({ ok: z.boolean(), error: z.string().nullable() }).parse(JSON.parse((await helper(file, ["print", PRINTER], content)).toString()));
    return answer.ok ? { ok: true } : { ok: false, error: qlProblem(answer.error, what) };
  } catch (e) {
    console.error(`QL-600 ${what}:`, e);
    return { ok: false, error: qlProblem(null, what) };
  } finally {
    printing = false;
  }
}
