import { describe, expect, it } from "vitest";
import { preparePlan, sameShape, toolShape, verifyPrepared, withoutNumbers, type DocLibraryTool, type DocumentRead, type PlanForPrepare } from "@/lib/changeover/prepare";

function json(guid: string, n: number, extra: object = {}) {
  return JSON.stringify({
    guid,
    description: guid,
    geometry: { DC: 6.35 },
    "post-process": { number: n, "length-offset": n, "diameter-offset": n, comment: "" },
    expressions: { tool_number: String(n), tool_lengthOffset: "tool_number" },
    ...extra,
  });
}

function tool(index: number, guid: string, n: number, setups: string[], o: Partial<DocLibraryTool> = {}): DocLibraryTool {
  return {
    index,
    guid,
    description: guid,
    toolNumber: n,
    lengthOffsetExpr: "tool_number",
    diameterOffsetExpr: "tool_number",
    compensationOffsetExpr: "tool_number",
    setups,
    json: json(guid, n),
    ...o,
  };
}

const doc = (tools: DocLibraryTool[]): DocumentRead => ({ documentName: "Test Part", setups: ["Op 1", "Op 2", "Soft Jaws"], tools });

const plan = (tools: PlanForPrepare["tools"], o: Partial<PlanForPrepare> = {}): PlanForPrepare => ({
  status: "LOADING",
  errors: [],
  documentName: "Test Part",
  setups: ["Op 1", "Op 2"],
  tools,
  ...o,
});

const line = (fusionGuid: string, documentToolNumber: number, toolNumber: number | null) => ({ fusionGuid, documentToolNumber, toolNumber, description: fusionGuid });

/** Copies of one library tool "em" at different stickouts. */
const emJson = (n: number, stickout: number) => json("em", n, { geometry: { DC: 6.35, assemblyGaugeLength: stickout } });
const copy = (index: number, n: number, stickout: number) => tool(index, "em", n, ["Op 1"], { json: emJson(n, stickout) });
const copyLine = (from: number, to: number, stickout: number) => ({ ...line("em", from, to), shape: toolShape(JSON.parse(emJson(from, stickout))) });

describe("preparePlan", () => {
  it("renumbers a guest from its placeholder and a job tool into flex, leaves residents alone", () => {
    const d = doc([tool(0, "ripper", 198, ["Op 1"]), tool(1, "pcb-drill", 1201, ["Op 1"]), tool(2, "job-em", 3, ["Op 2"])]);
    const r = preparePlan(d, plan([line("ripper", 198, 198), line("pcb-drill", 1201, 16), line("job-em", 3, 7)]));
    expect(r.problems).toEqual([]);
    expect(r.unchanged).toBe(1);
    expect(r.edits.map((e) => [e.from, e.to])).toEqual([
      [1201, 16],
      [3, 7],
    ]);
  });

  it("tells copies of one library tool apart by their number, and swaps numbers safely", () => {
    // Two copies share a guid (Fusion keeps it on copy); T3 → T7 while T7 → T4.
    const d = doc([copy(0, 3, 20), copy(1, 7, 40)]);
    const r = preparePlan(d, plan([copyLine(3, 7, 20), copyLine(7, 4, 40)]));
    expect(r.problems).toEqual([]);
    expect(r.edits.map((e) => [e.index, e.from, e.to])).toEqual([
      [0, 3, 7],
      [1, 7, 4],
    ]);
  });

  it("leaves copies alone once their numbers are written, even when one took the other's old number", () => {
    const p = plan([copyLine(3, 2, 20), copyLine(2, 3, 40)]);
    const first = preparePlan(doc([copy(0, 3, 20), copy(1, 2, 40)]), p);
    expect(first.edits.map((e) => [e.index, e.to])).toEqual([[0, 2], [1, 3]]);
    expect(preparePlan(doc([copy(0, 2, 20), copy(1, 3, 40)]), p)).toMatchObject({ edits: [], unchanged: 2, problems: [] });
    // Cut off after the first one: only the other is left to do.
    expect(preparePlan(doc([copy(0, 2, 20), copy(1, 2, 40)]), p)).toMatchObject({ edits: [{ index: 1, from: 2, to: 3 }], unchanged: 1, problems: [] });
  });

  it("refuses copies it can't tell apart from the plan: one changed since Check, or a plan from before shapes were kept", () => {
    const d = doc([copy(0, 3, 20), copy(1, 2, 41)]);
    const changed = preparePlan(d, plan([copyLine(3, 2, 20), copyLine(2, 3, 40)]));
    expect(changed.edits).toEqual([]);
    expect(changed.problems).toEqual([expect.stringMatching(/T3 em and T2 em are from one library tool.*Run Check again/)]);
    expect(preparePlan(d, plan([line("em", 3, 2), line("em", 2, 3)])).problems).toHaveLength(1);
  });

  it("tells copies apart by description when nothing else differs", () => {
    // The rougher is on T3 and gets T2; the finisher is on T2 and gets T3.
    const named = (d: string) => ({ description: d });
    const as = (from: number, to: number, d: string) => ({ ...line("em", from, to), shape: toolShape(JSON.parse(json("em", from, named(d)))) });
    const d = doc([tool(0, "em", 3, ["Op 1"], { json: json("em", 3, named("rougher")) }), tool(1, "em", 2, ["Op 1"], { json: json("em", 2, named("finisher")) })]);
    expect(preparePlan(d, plan([as(3, 2, "rougher"), as(2, 3, "finisher")])).edits.map((e) => [e.index, e.from, e.to])).toEqual([[0, 3, 2], [1, 2, 3]]);
  });

  it("prepares two copies that share a number", () => {
    const p = plan([copyLine(5, 2, 20), copyLine(5, 3, 40)]);
    expect(preparePlan(doc([copy(0, 5, 40), copy(1, 5, 20)]), p).edits.map((e) => [e.index, e.to])).toEqual([[0, 3], [1, 2]]);
  });

  it("takes the same tool twice in the document as the plan's one", () => {
    const p = plan([copyLine(5, 2, 20)], { status: "DRAFT" });
    const two = (a: number, b: number, stickout = 20) => preparePlan(doc([copy(0, a, 20), copy(1, b, stickout)]), p);
    expect(two(5, 5)).toMatchObject({ problems: [], edits: [{ index: 0, to: 2 }, { index: 1, to: 2 }] });
    expect(two(2, 5)).toMatchObject({ problems: [], edits: [{ index: 1, to: 2 }], unchanged: 1 }); // cut off after the first one
    // Not when one of them is another tool by now, also once loading has started.
    for (const status of ["DRAFT", "LOADING"] as const) {
      const r = preparePlan(doc([copy(0, 5, 20), copy(1, 5, 40)]), { ...p, status });
      expect([r.edits.length === 0 || r.problems.length > 0, r.problems[0]]).toEqual([true, expect.stringContaining("isn't in the plan")]);
    }
    expect(two(5, 9).problems[0]).toContain("isn't in the plan");
    // Beside another version of it: each copy goes with its own.
    const three = preparePlan(doc([copy(0, 5, 20), copy(1, 5, 40), copy(2, 5, 20)]), plan([copyLine(5, 2, 20), copyLine(5, 3, 40)]));
    expect([three.problems, three.edits.map((e) => [e.index, e.to])]).toEqual([[], [[0, 2], [1, 3], [2, 2]]]);
  });

  it("stops a draft when a tool changed since Check, and warns once loading has started", () => {
    const d = doc([copy(0, 3, 40)]);
    expect(preparePlan(d, plan([copyLine(3, 2, 20)], { status: "DRAFT" }))).toMatchObject({ edits: [], problems: [expect.stringMatching(/T3 em isn't the same tool Check saw.*Run Check again/)] });
    expect(preparePlan(d, plan([copyLine(3, 2, 20)]))).toMatchObject({ edits: [{ to: 2 }], problems: [], warnings: [expect.stringMatching(/Make sure the tool in the machine/)] });
  });

  it("sees the same tool in both of Fusion's versions of it", () => {
    // The ripper mill as Check and as Prepare read it.
    const asCheck = { geometry: { DC: 2, LB: 1.75, SFDM: 1.771654, "tip-diameter": 0 }, holder: { gaugeLength: 2 } };
    const asPrepare = { geometry: { DC: 1.9999999999999998, LB: 1.7499999999999998, SFDM: 1.9, "tip-diameter": 1.937 }, holder: { gaugeLength: 1.9999999999999998 } };
    expect(sameShape(toolShape(asCheck), toolShape(asPrepare))).toBe(true);
    expect(sameShape(toolShape(asCheck), toolShape({ ...asPrepare, holder: { gaugeLength: 2.01 } }))).toBe(false);
    // A chamfer mill's tip is part of what it is.
    const chamfer = (tip: number) => toolShape({ type: "chamfer mill", geometry: { DC: 0.25, "tip-diameter": tip } });
    expect([sameShape(chamfer(0.06), chamfer(0.05999999999999999)), sameShape(chamfer(0), chamfer(0.06))]).toEqual([true, false]);
    // Either side of where rounding would split them.
    expect(sameShape(toolShape({ geometry: { DC: 0.09375 } }), toolShape({ geometry: { DC: 0.0937499999 } }))).toBe(true);
  });

  it("pairs identical copies whichever way leaves the most numbers alone", () => {
    const p = plan([copyLine(3, 2, 20), copyLine(2, 3, 20)]);
    expect(preparePlan(doc([copy(0, 2, 20), copy(1, 3, 20)]), p)).toMatchObject({ edits: [], unchanged: 2, problems: [] });
  });

  it("knows the document by its id: a rename is fine, another one with the same name isn't", () => {
    const p = plan([line("em", 3, 7)], { documentId: "urn:1" });
    const d = doc([tool(0, "em", 3, ["Op 1"])]);
    expect(preparePlan({ ...d, documentId: "urn:1", documentName: "Renamed" }, p)).toMatchObject({ problems: [], edits: [{ to: 7 }] });
    expect(preparePlan({ ...d, documentId: "urn:2" }, p).problems[0]).toMatch(/another document/);
  });

  it("puts H / D back on the tool number where they were typed over", () => {
    const d = doc([tool(0, "em", 5, ["Op 1"], { lengthOffsetExpr: "25" })]);
    const r = preparePlan(d, plan([line("em", 5, 5)]));
    expect(r.edits).toEqual([expect.objectContaining({ from: 5, to: 5, fixOffsets: true })]);
  });

  it("is a no-op when run again after the numbers are written", () => {
    const d = doc([tool(0, "pcb-drill", 16, ["Op 1"])]);
    const r = preparePlan(d, plan([line("pcb-drill", 1201, 16)]));
    expect(r).toMatchObject({ edits: [], unchanged: 1, problems: [] });
  });

  it("still renumbers an out-of-date copy, with a warning to update it before posting", () => {
    const d = doc([tool(0, "tap-drill", 103, ["Op 1"])]);
    const r = preparePlan(d, plan([{ ...line("tap-drill", 103, 103), outOfDate: "stickout 40 vs 39" }]));
    expect(r.problems).toEqual([]);
    expect(r.warnings).toEqual(["T103 tap-drill is out of date with the library: update it before posting."]);
  });

  it("ignores tools the plan's setups don't use, but warns when one would clash", () => {
    const d = doc([tool(0, "job-em", 3, ["Op 1"]), tool(1, "flat-25", 7, ["Soft Jaws"]), tool(2, "unused", 7, [])]);
    const r = preparePlan(d, plan([line("job-em", 3, 7)]));
    expect(r.problems).toEqual([]);
    expect(r.edits).toHaveLength(1);
    expect(r.warnings).toEqual([expect.stringMatching(/Soft Jaws also uses T7 flat-25/)]);
  });

  it("never edits the probe, and doesn't need it in the plan", () => {
    const probe = (n: number, o: Partial<DocLibraryTool> = {}) => tool(0, "omp-40", n, ["Op 1"], { json: json("omp-40", n, { type: "probe" }), ...o });
    const em = tool(1, "job-em", 3, ["Op 1"]);
    const p = plan([line("job-em", 3, 7)]);
    expect(preparePlan(doc([probe(1), em]), p)).toMatchObject({ problems: [], warnings: [], unchanged: 0, edits: [{ index: 1, from: 3, to: 7 }] });
    // H typed over: said, not changed.
    const typed = preparePlan(doc([probe(1, { lengthOffsetExpr: "5" }), em]), p);
    expect(typed.edits.map((e) => e.index)).toEqual([1]);
    expect(typed.warnings).toEqual([expect.stringMatching(/probe's H or D/)]);
    // On another number the machine would probe with that tool.
    const wrong = preparePlan(doc([probe(7), em]), p);
    expect(wrong.edits).toEqual([]);
    expect(wrong.problems).toEqual(["The probe is T7 in the document, but it's T1 in the machine. Change it back in Fusion."]);
  });

  it("warns when another setup has a cutter on the probe's T1, but not about another copy of the probe", () => {
    const probe = (index: number, guid: string, setups: string[]) => tool(index, guid, 1, setups, { json: json(guid, 1, { type: "probe" }) });
    const p = plan([line("job-em", 3, 7)], { setups: ["Op 1"] });
    const em = tool(1, "job-em", 3, ["Op 1"]);
    const drill = preparePlan(doc([probe(0, "omp-40", ["Op 1"]), em, tool(2, "drill", 1, ["Op 2"])]), p);
    expect(drill.warnings).toEqual([expect.stringMatching(/Op 2 also uses T1 drill, a different tool on the same number/)]);
    expect(preparePlan(doc([probe(0, "omp-40", ["Op 1"]), em, probe(2, "old-omp-40", ["Op 2"])]), p).warnings).toEqual([]);
  });

  it("writes nothing when the document and the plan disagree", () => {
    const d = doc([tool(0, "job-em", 3, ["Op 1"]), tool(1, "new-tool", 9, ["Op 2"])]);
    const r = preparePlan(d, plan([line("job-em", 3, 7), line("gone", 5, 8)]));
    expect(r.edits).toEqual([]);
    expect(r.problems).toEqual([
      expect.stringMatching(/T9 new-tool \(Op 2\) isn't in the plan. Run Check again/),
      expect.stringMatching(/The plan's T5 gone isn't used by these setups any more/),
    ]);
  });

  it("refuses a closed plan, a plan with errors, the wrong document, a missing slot, a placeholder", () => {
    const d = doc([tool(0, "em", 3, ["Op 1"])]);
    expect(preparePlan(d, plan([line("em", 3, 7)], { status: "CANCELLED" })).problems[0]).toMatch(/closed/);
    expect(preparePlan(d, plan([line("em", 3, 7)], { errors: ["20 flex tools"] })).problems[0]).toMatch(/20 flex tools/);
    expect(preparePlan(d, plan([line("em", 3, 7)], { documentName: "Other Job" })).problems[0]).toMatch(/"Other Job"/);
    expect(preparePlan(d, plan([line("em", 3, null)])).problems[0]).toMatch(/no tool number/);
    expect(preparePlan(d, plan([line("em", 3, 1283)])).problems[0]).toMatch(/T1283, which the control has no offset for/);
  });

  it("refuses two different tools on one number", () => {
    const d = doc([tool(0, "a", 3, ["Op 1"]), tool(1, "b", 4, ["Op 1"])]);
    expect(preparePlan(d, plan([line("a", 3, 4), line("b", 4, 4)])).problems).toContain("Two different tools would both be T4.");
  });
});

describe("verifyPrepared", () => {
  const before = doc([tool(0, "pcb-drill", 1201, ["Op 1"]), tool(1, "ripper", 198, ["Op 1"])]);
  const edits = [{ index: 0, guid: "pcb-drill", description: "pcb-drill", from: 1201, to: 16, fixOffsets: false }];

  it("passes when only the edited numbers changed", () => {
    const after = doc([tool(0, "pcb-drill", 16, ["Op 1"]), before.tools[1]]);
    expect(verifyPrepared(before, after, edits)).toEqual([]);
  });

  it("catches a number that didn't land, a tool that moved, and any other change", () => {
    expect(verifyPrepared(before, before, edits)).toEqual(["T1201 pcb-drill is T1201, expected T16."]);
    const moved = doc([before.tools[1], tool(1, "pcb-drill", 16, ["Op 1"])]);
    expect(verifyPrepared(before, moved, edits)[0]).toMatch(/isn't where it was/);
    const changed = doc([tool(0, "pcb-drill", 16, ["Op 1"], { json: json("pcb-drill", 16, { geometry: { DC: 1 } }) }), before.tools[1]]);
    expect(verifyPrepared(before, changed, edits)).toEqual(["T1201 pcb-drill: something other than its numbers changed."]);
  });

  it("ignores key order and the number fields when comparing", () => {
    expect(withoutNumbers(json("x", 3))).toBe(withoutNumbers(json("x", 16)));
  });
});
