import "server-only";
import { readFile, stat } from "node:fs/promises";
import { MACHINE } from "@/lib/config";
import type { CurrentReading, MachineConnection, ToolTableRow } from "./types";

// Any machine, from a CSV file with its tool table: exported at the control, or written by
// your own script (docs/connections.md). MACHINE_HOST in .env is the file's path. The first
// row names the columns; tool, pocket and length_mm have to be there.

const NEEDED = ["tool", "pocket", "length_mm"] as const;
const NUMBERS = { lengthWearMm: "length_wear_mm", diameterGeometryMm: "diameter_mm", diameterWearMm: "diameter_wear_mm", actualDiameterMm: "measured_diameter_mm" } as const;

export function parseToolCsv(text: string): ToolTableRow[] {
  const rows = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => l.split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1")));
  const head = (rows.shift() ?? []).map((h) => h.toLowerCase());
  const missing = NEEDED.filter((n) => !head.includes(n));
  if (missing.length > 0) throw new Error(`The tool file has no column ${missing.join(", ")}.`);
  const seen = new Set<number>();
  const tools = rows.map((cells, i) => {
    const line = `Line ${i + 2} of the tool file`;
    const cell = (name: string) => (head.includes(name) ? (cells[head.indexOf(name)] ?? "") : "");
    const number = (name: string, needed: boolean) => {
      const raw = cell(name);
      if (raw === "" && !needed) return 0;
      const n = Number(raw);
      if (raw === "" || !Number.isFinite(n)) throw new Error(`${line} has no number for ${name}.`);
      return n;
    };
    const toolNumber = number("tool", true);
    if (!Number.isInteger(toolNumber) || toolNumber < 1) throw new Error(`${line} has tool ${cell("tool")}. It has to be a whole number.`);
    if (seen.has(toolNumber)) throw new Error(`${line} has T${toolNumber} a second time.`);
    seen.add(toolNumber);
    const at = cell("pocket").toLowerCase();
    const pocket = at === "" ? null : at === "spindle" ? ("SPINDLE" as const) : Number(at);
    if (typeof pocket === "number" && !(Number.isInteger(pocket) && pocket > 0)) throw new Error(`${line} has pocket "${cell("pocket")}". Use a number, spindle, or nothing.`);
    return {
      toolNumber,
      pocket,
      toolType: cell("type"),
      lengthMm: number("length_mm", true),
      lengthWearMm: number(NUMBERS.lengthWearMm, false),
      diameterGeometryMm: number(NUMBERS.diameterGeometryMm, false),
      diameterWearMm: number(NUMBERS.diameterWearMm, false),
      actualDiameterMm: number(NUMBERS.actualDiameterMm, false),
    };
  });
  if (tools.length === 0) throw new Error("The tool file has no tools in it.");
  return tools;
}

/**
 * Every number the machine has needs a row, also the tools that aren't in it. One that's left out
 * and turns up later could have been touched off or only put back: nothing would notice it.
 */
function requireAll(tools: ToolTableRow[], highest: number): ToolTableRow[] {
  const have = new Set(tools.map((t) => t.toolNumber));
  const gone = Array.from({ length: highest }, (_, i) => i + 1).filter((t) => !have.has(t));
  if (gone.length === 0) return tools;
  const some = gone.slice(0, 3).map((t) => `T${t}`).join(", ");
  throw new Error(`The tool file has no row for ${some}${gone.length > 3 ? ` and ${gone.length - 3} more` : ""}. It needs one for every number up to T${highest}, with length 0 when there's none.`);
}

/** A file this old doesn't say what's in the machine now. */
const OLD_MS = 12 * 3600_000;

export const csvFile: MachineConnection = {
  label: "CSV file",
  defaultPort: 0,
  async read({ host: file }): Promise<CurrentReading> {
    let text: string;
    try {
      if (Date.now() - (await stat(file)).mtimeMs > OLD_MS) throw new Error("The tool file is more than 12 hours old. Export it again.");
      text = await readFile(file, "utf8");
    } catch (e) {
      if (e instanceof Error && !("code" in e)) throw e;
      throw new Error(`Can't read the tool file ${file}.`);
    }
    return { availability: null, controllerMode: null, runStatus: null, program: null, tools: requireAll(parseToolCsv(text), MACHINE.highestTool) };
  },
};
