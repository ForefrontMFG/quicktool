import { describe, expect, it } from "vitest";
import { qlProblem, toolTag } from "./tag";

const n = (v: number) => ({ toNumber: () => v });
const rta = (over: object = {}) => ({
  rtaNumber: 205,
  name: '1/4" 3FL Finish',
  stockingStatus: "PREBUILT",
  residentToolNumber: 30,
  stickoutMm: n(75),
  nominalGaugeLengthMm: n(175),
  holder: { description: 'ER32 4"' },
  cutter: { kind: "CUTTER", status: "ACTIVE", cutterOf: [], cuttingToolNumber: 5, geometry: { diameterMm: 6.35, flutes: 3, fluteLengthMm: 19.05, cornerRadiusMm: 0 } },
  inserts: [],
  extensions: [],
  ...over,
});
const body = (...cts: number[]) => rta({ cutter: { kind: "BODY", status: "ACTIVE", cutterOf: [], cuttingToolNumber: null, geometry: {} }, inserts: cts.map((ct) => ({ insert: { cuttingToolNumber: ct, status: "ACTIVE" } })) });
const tagOf = (r: ReturnType<typeof rta>) => {
  const t = toolTag(r);
  if ("error" in t) throw new Error(t.error);
  return t.tag;
};

describe("toolTag", () => {
  it("has the old tag's fields, and no extension unless there is one", () => {
    expect(tagOf(rta())).toEqual({
      rta: "205",
      name: '1/4" 3FL Finish',
      toolNumber: "5",
      gaugeLength: "175 mm",
      holder: 'ER32 4"',
      stickout: "75 mm",
      extension: null,
      specs: [["Ø ", "6.35 mm"], ["Flutes ", "3"], ["LOC ", "19.05 mm"]],
    });
  });

  it("shows how far the extensions stick out, together", () => {
    expect(tagOf(rta({ extensions: [{ stickoutMm: n(45) }] })).extension).toBe("45 mm");
    expect(tagOf(rta({ extensions: [{ stickoutMm: n(45) }, { stickoutMm: n(12.7) }] })).extension).toBe("57.7 mm");
  });

  it("has the inserts' CT # on an insert tool", () => {
    expect(tagOf(body(118)).toolNumber).toBe("118");
    expect(tagOf(body(150, 153)).toolNumber).toBe("150 + 153");
  });

  it("rounds a length from inches", () => {
    expect(tagOf(rta({ nominalGaugeLengthMm: n(201.5998), stickoutMm: n(44.45) }))).toMatchObject({ gaugeLength: "201.6 mm", stickout: "44.45 mm" });
  });

  it("leaves off a size that isn't this tool's, and says so", () => {
    // RTA 70 shares CT #9 with RTA 30: Fusion has R.008 and 1.1" for it, the cutter R.03 and 2".
    const shared = rta({ cutter: { kind: "CUTTER", status: "ACTIVE", cutterOf: [{}], cuttingToolNumber: 9, geometry: { diameterMm: 12.7, flutes: 3, fluteLengthMm: 50.8, cornerRadiusMm: 0.762 } } });
    const t = toolTag(shared, { diameterMm: 12.7, fluteLengthMm: 27.94, cornerRadiusMm: 0.2032 });
    expect(t).toMatchObject({ tag: { specs: [["Ø ", "12.7 mm"], ["Flutes ", "3"]] }, note: expect.stringMatching(/27\.94 mm in Fusion.*0\.203 mm in Fusion/) });
    expect(toolTag(shared, { diameterMm: 12.7, fluteLengthMm: 50.8, cornerRadiusMm: 0.762 })).toMatchObject({ note: null });
    // .188" and .1875" are the same LOC.
    expect(toolTag(shared, { diameterMm: 12.7, fluteLengthMm: 50.813, cornerRadiusMm: 0.762 })).toMatchObject({ note: null });
    expect(toolTag(shared, null)).toMatchObject({ note: expect.stringContaining("couldn't be compared") });
  });

  it.each([
    ["a retired cutter", rta({ cutter: { kind: "CUTTER", status: "RETIRED", cutterOf: [], cuttingToolNumber: 5, geometry: {} } })],
    ["the probe", rta({ residentToolNumber: 1 })],
    ["a job tool", rta({ rtaNumber: null })],
    ["a retired RTA", rta({ stockingStatus: "RETIRED" })],
    ["a body without inserts", body()],
  ])("isn't made for %s", (_what, r) => expect(toolTag(r)).toHaveProperty("error"));
});

describe("qlProblem", () => {
  it("says what to do", () => {
    expect(qlProblem("off")).toContain("Switch it on");
    expect(qlProblem("No media when printing")).toContain("No media when printing");
    expect(qlProblem(null)).toContain("before you print again");
  });
});
