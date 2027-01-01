import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRequest } from "@/lib/changeover/check-request";
import { askApp, parseReply } from "./bridge";
import { ALREADY_DONE, ALREADY_IN } from "@/lib/changeover/job-tools";
import { IN_AND_MEASURED, IN_BY_HAND, IN_TOUCH_OFF } from "@/lib/changeover/program-measures";
import { planGroups, undecided } from "./plan-groups";

afterEach(() => vi.unstubAllGlobals());

describe("the add-in's replies", () => {
  it("returns the data, or throws the add-in's message", () => {
    expect(parseReply('{"ok":true,"data":{"setups":["Op 1"]}}')).toEqual({ setups: ["Op 1"] });
    expect(() => parseReply('{"ok":false,"error":"No document is open."}')).toThrow("No document is open.");
  });

  it("says so when Fusion gives an empty or broken answer", () => {
    expect(() => parseReply("")).toThrow("Fusion didn't answer");
    expect(() => parseReply("{}")).toThrow("Fusion couldn't do that");
  });
});

describe("the app's replies", () => {
  const reply = (status: number, body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

  it("throws the app's message, or the status when it isn't text", async () => {
    reply(409, '{"error":"The plan is already closed."}');
    await expect(askApp("POST", "/x", {})).rejects.toThrow("The plan is already closed.");
    reply(500, "<html>");
    await expect(askApp("GET", "/x")).rejects.toThrow("The tooling app said 500.");
  });

  it("says the app isn't answering when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(askApp("GET", "/x")).rejects.toThrow("isn't answering");
  });
});

describe("planGroups", () => {
  const line = (action: string, toolNumber: number | null) => ({ action, toolNumber, status: "OPEN", needsBuild: action === "JOB_BUILD", manualTouchOff: false, notes: [] as string[], disposition: null });

  it("puts the work first, sorts by number, and leaves out empty groups", () => {
    const groups = planGroups([line("READY", 53), line("READY", 25), line("JOB_BUILD", null), line("JOB_BUILD", 4)]);
    expect(groups.map((g) => [g.action, g.lines.map((l) => l.toolNumber)])).toEqual([
      ["JOB_BUILD", [4, null]],
      ["READY", [25, 53]],
    ]);
    expect(planGroups([])).toEqual([]);
  });

  it("doesn't ask to build a job tool that was already in the machine", () => {
    const loaded = { ...line("JOB_BUILD", 3), needsBuild: false };
    const groups = planGroups([loaded, { ...loaded, toolNumber: 4, notes: [`${ALREADY_DONE} T4 for this job: 178.20 mm.`] }]);
    expect(groups.map((g) => [g.action, g.lines.map((l) => l.toolNumber)])).toEqual([["LOAD_POCKET", [3]], ["READY", [4]]]);
    const already = { ...loaded, notes: [`${ALREADY_IN} T3 for this job.`, IN_AND_MEASURED] };
    expect(planGroups([already, { ...already, manualTouchOff: true }]).map((g) => g.action)).toEqual(["TOUCH_OFF", "MEASURED"]);
    // Maybe not this tool any more: not "in".
    const maybe = { ...already, notes: [`${ALREADY_IN} T3 for this job, but it may have been released by hand since it was measured: make sure it's this tool.`] };
    expect(planGroups([maybe, { ...maybe, manualTouchOff: true }]).map((g) => g.action)).toEqual(["BUILD_TOUCH_OFF", "LOAD_POCKET"]);
    // It still has to be kept or discarded.
    expect(undecided([loaded])).toHaveLength(1);
  });

  it("says to touch off only what the program doesn't measure", () => {
    const big = (action: string, toolNumber: number, notes: string[] = []) => ({ ...line(action, toolNumber), manualTouchOff: true, notes });
    const groups = planGroups([
      line("BUILD_TOUCH_OFF", 62),
      line("LOAD_POCKET", 51),
      { ...line("BUILD_TOUCH_OFF", 75), notes: [IN_AND_MEASURED] },
      big("BUILD_TOUCH_OFF", 197),
      big("LOAD_POCKET", 44),
      big("READY", 179, [IN_BY_HAND]),
      big("READY", 195),
      big("BUILD_TOUCH_OFF", 199, [IN_TOUCH_OFF]),
    ]);
    expect(groups.map((g) => [g.label, g.lines.map((l) => l.toolNumber)])).toEqual([
      ["Load and touch off", [44, 197]],
      ["Touch off, already in the machine", [179, 199]],
      ["Load", [51, 62]],
      ["In the machine, the program measures it", [75]],
      ["Ready in the machine", [195]],
    ]);
  });

  it("counts only job tools without a decision", () => {
    expect(undecided([line("JOB_BUILD", 4), { ...line("JOB_BUILD", 5), disposition: "DISCARDED" }, line("READY", 25)]).map((l) => l.toolNumber)).toEqual([4]);
  });
});

describe("checkRequest", () => {
  it("has a tool once when Fusion describes it in two ways", () => {
    // T53 of "Bracket Machining" as Check read it.
    const t53 = (more: object, geometry: object = {}, n = 53) => ({ guid: "g53", description: "1/4 Ferrous Rougher", "post-process": { number: n }, geometry: { DC: 0.25, LB: 1, ...geometry }, ...more });
    const read = t53({}, { DC: 0.24999999999999997, LB: 0.9999999999999999, "tip-diameter": 0.22 });
    const typed = t53({ expressions: { tool_diameter: "0.25 in" } });
    const row = (tool: object, setup: string, operations: number) => ({ tool, setups: [setup], operations });
    const tools = (...rows: ReturnType<typeof row>[]) => checkRequest({ documentName: "Job", documentId: null, setups: ["Op 1", "Op 2"], tools: rows }).tools;
    expect(tools(row(read, "Op 2", 14), row(typed, "Op 1", 2))).toEqual([{ tool: typed, setups: ["Op 2", "Op 1"], operations: 16 }]);
    const chamfer = (tip: number) => t53({ type: "chamfer mill" }, { "tip-diameter": tip });
    expect(tools(row(chamfer(0), "Op 1", 1), row(chamfer(0.07), "Op 1", 1))).toHaveLength(2);
    // Another stickout, number or library tool is another tool.
    expect(tools(row(typed, "Op 1", 1), row(t53({}, { LB: 1.25 }), "Op 1", 1), row(t53({}, {}, 54), "Op 1", 1), row({ ...typed, guid: "other" }, "Op 1", 1))).toHaveLength(4);
  });

  const doc = { documentName: "Job", documentId: "urn:1", setups: ["Op 1", "Op 2"], tools: [{ tool: {}, setups: ["Op 1"], operations: 1 }] };

  it("names the plan after the document and setups, and uses the first NC folder", () => {
    expect(checkRequest(doc)).toMatchObject({ title: "Job · Op 1, Op 2", documentId: "urn:1", setups: ["Op 1", "Op 2"] });
  });

  it("keeps a long title within the app's limit and refuses a job with no tools", () => {
    expect(checkRequest({ ...doc, setups: Array.from({ length: 60 }, (_, i) => `Setup ${i}`) }).title).toHaveLength(200);
    expect(() => checkRequest({ ...doc, tools: [] })).toThrow("use no tools");
  });
});
