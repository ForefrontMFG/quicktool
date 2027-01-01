import { describe, expect, it } from "vitest";
import { programMeasures } from "@/lib/changeover/program-measures";

const tool = (fusionType: string, diameterMm: number | null, g: object = {}, tip?: number, unit: "INCH" | "MM" = "MM") => ({
  unit,
  source: tip === undefined ? undefined : { geometry: { "tip-diameter": tip } },
  geometry: {
    fusionType, diameterMm, flutes: null, fluteLengthMm: null, shoulderLengthMm: null, oalMm: null, shankMm: null,
    cornerRadiusMm: null, tipAngleDeg: null, taperAngleDeg: null, toolMaterial: null, grade: null, ...g,
  },
});
const measures = (...a: Parameters<typeof tool>) => programMeasures(tool(...a), 10);

describe("programMeasures", () => {
  it("measures anything up to 10 mm", () => {
    expect(measures("flat end mill", 3.175)).toBe(true);
    expect(measures("flat end mill", 10)).toBe(true);
    expect(measures("flat end mill", 10.001)).toBe(false);
    expect(measures("face mill", 9.525)).toBe(true);
  });

  it.each([
    ["an 11 mm drill", tool("drill", 11, { tipAngleDeg: 142 }), true],
    ["an 11 mm flat bottom drill", tool("drill", 11, { tipAngleDeg: 180 }), false],
    ["a drill without a tip angle", tool("drill", 11), false],
    ["a 1/2-13 tap", tool("tap right hand", 12.7), true],
    ["a 1/2 in ball", tool("ball end mill", 12.7, { cornerRadiusMm: 6.35 }), true],
    ["1/2 in with R.12", tool("bull nose end mill", 12.7, { cornerRadiusMm: 3.048 }), true],
    ["1/2 in with R.06", tool("bull nose end mill", 12.7, { cornerRadiusMm: 1.524 }), true],
    ["1/2 in with R.03", tool("bull nose end mill", 12.7, { cornerRadiusMm: 0.762 }), false],
    ["the double angle cutter", tool("chamfer mill", 12.7, {}, 7.9375), true],
    ["a 3/4 in chamfer mill with a 1/2 in tip, in inches", tool("chamfer mill", 19.05, {}, 0.5, "INCH"), false],
    ["a big chamfer mill without a tip diameter", tool("chamfer mill", 19.05), false],
    ["a sharp 1/2 in end mill", tool("flat end mill", 12.7), false],
    ["a .490 in thread mill", tool("thread mill", 12.446), false],
    ["the dovetail", tool("dovetail mill", 30, { cornerRadiusMm: 0.25 }), false],
    ["the saw", tool("slot mill", 40), false],
    ["one without a diameter", tool("flat end mill", null), false],
  ])("%s", (_what, t, is) => expect(programMeasures(t, 10)).toBe(is));
});
