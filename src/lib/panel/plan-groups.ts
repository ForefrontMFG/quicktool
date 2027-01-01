// A plan's lines as the panel lists them: grouped by what to do, the work first.

import { ALREADY_DONE } from "@/lib/changeover/job-tools";
import { saysInMachine } from "@/lib/changeover/program-measures";

type Line = { action: string; status: string; toolNumber: number | null; needsBuild: boolean; manualTouchOff: boolean; notes: string[] };

/**
 * What to do with it, for showing. The program measures most tools itself, so those are only
 * loaded; the others are loaded and touched off. A job tool that was
 * already in the machine at Check isn't built again.
 */
export function shownAction(l: Pick<Line, "action" | "needsBuild" | "manualTouchOff" | "notes">): string {
  const isIn = l.notes.some(saysInMachine);
  const work = l.manualTouchOff ? (isIn ? "TOUCH_OFF" : "BUILD_TOUCH_OFF") : isIn ? "MEASURED" : "LOAD_POCKET";
  if (l.action === "JOB_BUILD") {
    if (l.needsBuild) return "JOB_BUILD";
    return l.notes.some((n) => n.startsWith(ALREADY_DONE)) ? "READY" : work;
  }
  // Released by hand since its touch-off, one the program can't measure stops it.
  if (l.action === "READY") return l.manualTouchOff && isIn ? "TOUCH_OFF" : "READY";
  // On the shelf it was pulled by hand, so it isn't checked any more: the same, even with its length known.
  return l.action === "LOAD_POCKET" || l.action === "BUILD_TOUCH_OFF" ? work : l.action;
}

export const ACTIONS = [
  { action: "JOB_BUILD", label: "Build for this job, then load" },
  { action: "BUILD_TOUCH_OFF", label: "Load and touch off" },
  { action: "TOUCH_OFF", label: "Touch off, already in the machine" },
  { action: "LOAD_POCKET", label: "Load" },
  { action: "MEASURED", label: "In the machine, the program measures it" },
  { action: "READY", label: "Ready in the machine" },
] as const;

export function planGroups<L extends Line>(lines: L[]): { action: string; label: string; lines: L[] }[] {
  return ACTIONS.map(({ action, label }) => ({
    action,
    label,
    lines: lines.filter((l) => shownAction(l) === action).sort((a, b) => (a.toolNumber ?? 999) - (b.toolNumber ?? 999)),
  })).filter((g) => g.lines.length > 0);
}

/** Job tools still waiting for keep or discard; the plan can't close until none are. */
export const undecided = <L extends { action: string; disposition: string | null }>(lines: L[]): L[] =>
  lines.filter((l) => l.action === "JOB_BUILD" && l.disposition === null);
