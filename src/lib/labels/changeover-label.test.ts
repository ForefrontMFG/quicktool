import { describe, expect, it } from "vitest";
import { ALREADY_DONE, ALREADY_IN } from "@/lib/changeover/job-tools";
import { IN_AND_MEASURED } from "@/lib/changeover/program-measures";
import { LEFTOVER_WEAR, WEAR_TO_CHECK } from "@/lib/changeover/plan";
import { changeoverLabel } from "./changeover-label";

const line = (toolNumber: number | null, action: string, over: object = {}) => ({
  toolNumber,
  action,
  status: "OPEN",
  needsBuild: false,
  manualTouchOff: false,
  notes: [] as string[],
  ...over,
});
const plan = (lines: ReturnType<typeof line>[], over: object = {}) => ({
  title: "Bracket · Op 1",
  status: "LOADING",
  createdAt: new Date("2026-12-19T18:43:49Z"),
  errors: [],
  removals: [] as { toolNumber: number }[],
  lines,
  ...over,
});
const label = (p: ReturnType<typeof plan>) => {
  const l = changeoverLabel(p);
  if ("error" in l) throw new Error(l.error);
  return l.label;
};

describe("changeoverLabel", () => {
  const lines = [
    line(100, "BUILD_TOUCH_OFF"),
    line(62, "BUILD_TOUCH_OFF", { needsBuild: true }),
    line(3, "JOB_BUILD", { needsBuild: true, manualTouchOff: true, notes: ["Over 10 mm.", `${LEFTOVER_WEAR} (length 0.000, diameter -0.150 mm): zero it.`] }),
    line(2, "JOB_BUILD", { needsBuild: true, notes: ["No offset on the control: touch it off."] }),
    line(51, "LOAD_POCKET"),
    line(78, "READY"),
  ];
  const steps = [
    ["TAKE OUT", ["T3", "T40"]],
    ["BUILD", ["T2", "T3", "T62"]],
    ["ZERO OLD WEAR", ["T3"]],
    ["LOAD, TOUCH OFF", ["T3"]],
    ["LOAD", ["T2", "T51", "T62", "T100"]],
    ["ALREADY IN", ["T78"]],
  ];
  const removals = [{ toolNumber: 40 }, { toolNumber: 3 }];

  it("lists each step's tools in the order it's done", () => {
    expect(label(plan(lines, { removals })).steps).toEqual(steps);
  });

  it("is the whole changeover when it's printed again halfway or at the end", () => {
    const done = lines.map((l) => ({ ...l, status: "DONE" }));
    expect(label(plan(done, { removals })).steps).toEqual(steps);
    expect(label(plan(done, { removals, status: "VERIFIED" })).steps).toEqual(steps);
  });

  it("says which check it is and whether it has started", () => {
    expect(label(plan(lines))).toMatchObject({ job: "Bracket · Op 1", checked: "12/19 1:43 PM", started: true });
    expect(label(plan(lines, { status: "DRAFT" })).started).toBe(false);
  });

  it("doesn't build a job tool again that was in the machine before the Check", () => {
    const l = [
      // Touched off since Check: the label stays the whole changeover.
      line(3, "JOB_BUILD", { status: "DONE", notes: [`${ALREADY_IN} T3 for this job.`, IN_AND_MEASURED] }),
      line(4, "JOB_BUILD", { status: "DONE", notes: [`${ALREADY_DONE} T4 for this job: 178.20 mm.`, `${WEAR_TO_CHECK} (length 0.000, diameter -0.150 mm)`] }),
    ];
    expect(label(plan(l)).steps).toEqual([["CHECK WEAR", ["T4"]], ["ALREADY IN", ["T3", "T4"]]]);
  });

  it("has a number once when two of the document's tools are the same one", () => {
    expect(label(plan([line(51, "LOAD_POCKET"), line(51, "LOAD_POCKET")])).steps).toEqual([["LOAD", ["T51"]]]);
  });

  it.each([
    ["a closed one", plan([], { status: "DONE" })],
    ["a cancelled one", plan([], { status: "CANCELLED" })],
    ["a plan with errors", plan([], { errors: ["More than 19 flex tools."] })],
    ["a tool without a number", plan([line(null, "JOB_BUILD")])],
  ])("isn't made for %s", (_what, p) => expect(changeoverLabel(p)).toHaveProperty("error"));
});
