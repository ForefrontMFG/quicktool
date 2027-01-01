import "server-only";
import { changerNotes, keepEmpty, MARKED_LATER, NO_ROOM, MORE_MAY_COME_OUT, ROOM_LEFT, toolsBeside, type ChangerSize } from "@/lib/changer-size";
import { isBeingRead } from "@/lib/changeover/job-tools";
import { db } from "@/lib/db";
import { jobToolSize, largeInChanger } from "@/lib/machine/large";
import { parsePocket } from "@/lib/machine-connections/types";
import { shownAction } from "@/lib/panel/plan-groups";

// What a changeover says about large and heavy tools. Worked
// out each time it's shown: tools move in the changer, and a mark can be set after Check.

type Line = {
  id: string;
  action: string;
  status: string;
  needsBuild: boolean;
  manualTouchOff: boolean;
  notes: string[];
  toolNumber: number | null;
  toolJson: unknown;
  rtaDefinition: { id: string; changerSize: ChangerSize | null } | null;
};
type Plan = { machineId: string; status: string; machine: { pocketCount: number; lastGoodPollAt: Date | null; lastPollError: string | null }; lines: Line[] };

const LOADS = ["JOB_BUILD", "BUILD_TOUCH_OFF", "LOAD_POCKET"];
const NOT_READ = "The machine isn't being read right now, so where the tools are may have changed.";

/** The mark, or for a job tool the library doesn't have, what its cutter says. */
export const sizeOfLine = (l: Pick<Line, "rtaDefinition" | "toolJson">): ChangerSize | null => (l.rtaDefinition ? l.rtaDefinition.changerSize : jobToolSize(l.toolJson));

export async function changerFor(plan: Plan): Promise<{ keepEmpty: string[]; sizes: Map<string, ChangerSize | null>; notes: Map<string, string[]> }> {
  const sizes = new Map(plan.lines.map((l) => [l.id, sizeOfLine(l)]));
  const none = { keepEmpty: [], sizes, notes: new Map<string, string[]>() };
  if (plan.status === "DONE" || plan.status === "CANCELLED") return none;
  const large = await largeInChanger(plan.machineId);
  if (large.size === 0 && [...sizes.values()].every((s) => !s)) return none;
  const tools = (await db.machineReading.findMany({ where: { machineId: plan.machineId, pocket: { not: null } }, select: { toolNumber: true, pocket: true } })).map((r) => ({
    toolNumber: r.toolNumber,
    pocket: r.pocket === "SPINDLE" ? ("SPINDLE" as const) : parsePocket(r.pocket ?? ""),
  }));
  const count = plan.machine.pocketCount;
  const notes = new Map<string, string[]>();
  for (const l of plan.lines) {
    const size = sizes.get(l.id);
    if (!size) continue;
    const toLoad = LOADS.includes(shownAction(l)) && l.status !== "DONE";
    // The slot doesn't say what a job tool is, but the line does once it's in.
    if (size === "LARGE" && !l.rtaDefinition && !toLoad && l.toolNumber !== null) large.add(l.toolNumber);
    // Before it's in, what has its number is another tool.
    const pocket = !toLoad && large.has(l.toolNumber ?? -1) ? (tools.find((t) => t.toolNumber === l.toolNumber)?.pocket ?? null) : null;
    const later = size === "LARGE" && !!l.rtaDefinition && !l.notes.includes(ROOM_LEFT) && !l.notes.includes(NO_ROOM);
    notes.set(l.id, [...changerNotes({ size, toLoad, beside: toolsBeside(pocket, tools, count) }), ...(later ? [plan.status === "DRAFT" ? MARKED_LATER : MORE_MAY_COME_OUT] : [])]);
  }
  const empty = keepEmpty(tools.filter((t) => large.has(t.toolNumber)), tools, count);
  return { sizes, notes, keepEmpty: empty.length > 0 && !isBeingRead(plan.machine, new Date()) ? [...empty, NOT_READ] : empty };
}
