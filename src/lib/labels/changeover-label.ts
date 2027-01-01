import { LEFTOVER_WEAR, WEAR_TO_CHECK } from "@/lib/changeover/plan";
import { shownAction } from "@/lib/panel/plan-groups";
import { LOCAL_TIME } from "@/lib/config";

// What's on the label for one changeover: the tool
// numbers for each step at the machine, in the order the steps are done. A tool
// to build is there twice, under BUILD and under LOAD. A job tool that
// was in the machine before the Check isn't built again.
//
// Always the whole changeover, never only what's left: the app can't tell which
// old tools are out, and an offset can be right before its tool is in.

export type ChangeoverLabel = { job: string; checked: string; started: boolean; steps: [step: string, tools: string[]][] };

type Line = { toolNumber: number | null; action: string; needsBuild: boolean; manualTouchOff: boolean; notes: string[] };
type Plan = {
  title: string;
  status: string;
  createdAt: Date;
  errors: string[];
  removals: { toolNumber: number }[];
  lines: Line[];
};

/** "12/19 10:43 AM", shop time: tells two checks of one document apart. */
const shopTime = (d: Date) =>
  d
    .toLocaleString("en-US", { ...LOCAL_TIME, month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })
    .replace(",", "")
    .replace(/\s/g, " ");

/** The label, or why there isn't one. */
export function changeoverLabel(plan: Plan): { label: ChangeoverLabel } | { error: string } {
  if (plan.status === "DONE" || plan.status === "CANCELLED") return { error: "This changeover is closed." };
  if (plan.errors.length > 0 || plan.lines.some((l) => l.toolNumber === null)) {
    return { error: "Not every tool has a number yet. Fix what the check found, then run Check again." };
  }
  const load = (l: Line) => ["JOB_BUILD", "BUILD_TOUCH_OFF", "LOAD_POCKET"].includes(shownAction(l));
  const byHand = (l: Line) => l.manualTouchOff && ["JOB_BUILD", "BUILD_TOUCH_OFF"].includes(shownAction(l));
  const numbers = (tools: { toolNumber: number | null }[]) =>
    [...new Set(tools.map((t) => t.toolNumber as number))].sort((a, b) => a - b).map((n) => `T${n}`);
  const those = (is: (l: Line) => boolean) => numbers(plan.lines.filter(is));

  const steps: ChangeoverLabel["steps"] = [
    ["TAKE OUT", numbers(plan.removals)],
    ["BUILD", those((l) => l.needsBuild)],
    ["ZERO OLD WEAR", those((l) => l.notes.some((n) => n.startsWith(LEFTOVER_WEAR)))],
    ["CHECK WEAR", those((l) => l.notes.some((n) => n.startsWith(WEAR_TO_CHECK)))],
    ["LOAD, TOUCH OFF", those(byHand)],
    ["TOUCH OFF", those((l) => shownAction(l) === "TOUCH_OFF")],
    ["LOAD", those((l) => load(l) && !byHand(l))],
    ["ALREADY IN", those((l) => ["READY", "MEASURED"].includes(shownAction(l)))],
  ];
  return {
    label: {
      job: plan.title,
      checked: shopTime(plan.createdAt),
      started: plan.status !== "DRAFT",
      steps: steps.filter(([, tools]) => tools.length > 0),
    },
  };
}
