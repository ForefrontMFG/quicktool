import { describe, expect, it } from "vitest";
import { BLANK_CUTTER, cutterProblem, cutterShape, draftOf, startingTouchOff, typedSize, type CutterDraft } from "@/lib/cutter-form";

const draft = (over: Partial<CutterDraft> = {}): CutterDraft => ({ ...BLANK_CUTTER, manufacturer: "Acmetal", partNumber: "X1", diameter: '1/4"', flutes: "3", ...over });

describe("cutterShape", () => {
  it.each([
    ["a sharp end mill", draft(), '1/4" 3FL SH', "flat end mill"],
    ["an end mill with a radius", draft({ cornerRadius: ".015" }), '1/4" 3FL R.015', "bull nose end mill"],
    ["a long metric one", draft({ diameter: "6mm", cornerRadius: "0.5", lengthStyle: "LONG" }), "6MM 3FL Long R0.5", "bull nose end mill"],
    ["a reach tool", draft({ lengthStyle: "REACH", lbs: ".75" }), '1/4" 3FL LBS .75 SH', "flat end mill"],
    ["a ball", draft({ type: "ball", flutes: "2" }), '1/4" 2FL Ball', "ball end mill"],
    ["a drill with coolant through it", draft({ type: "drill", diameter: "6.8mm", depth: "5", tsc: true, flutes: "" }), "6.8MM 5XD TSC Drill", "drill"],
    ["a spot drill", draft({ type: "spot", tipAngle: "142" }), '1/4" 142° Spot', "spot drill"],
    ["a chamfer mill", draft({ type: "chamfer", includedAngle: "90" }), '1/4" 90° 3FL Chamfer', "chamfer mill"],
    ["a back chamfer", draft({ type: "chamfer", includedAngle: "90", back: true }), '1/4" 90° 3FL Back Chamfer', "chamfer mill"],
    ["a tap", draft({ type: "tap", diameter: "6mm", thread: "M6x1" }), "M6x1 Cut Tap", "tap right hand"],
  ])("names %s by the shop's rules", (_, d, name, fusionType) => {
    expect(cutterProblem(d)).toBeNull();
    expect(cutterShape(d)).toMatchObject({ name, geometry: { fusionType } });
  });

  it("reads a plain size in the cutter's own unit", () => {
    expect(cutterShape(draft({ fluteLength: "0.75", shank: "6mm" }))!.geometry).toMatchObject({ diameterMm: 6.35, fluteLengthMm: 19.05, shankMm: 6 });
    expect(cutterShape(draft({ diameter: "6mm", fluteLength: "13" }))!.geometry.fluteLengthMm).toBe(13);
  });

  it("gives a ball half its diameter as radius, and stores half the included angle", () => {
    expect(cutterShape(draft({ type: "ball" }))!.geometry.cornerRadiusMm).toBe(3.175);
    expect(cutterShape(draft({ type: "chamfer", includedAngle: "60" }))!.geometry.taperAngleDeg).toBe(30);
  });

  it("doesn't guess a name for a drill without its depth or a tap without its thread", () => {
    expect(cutterShape(draft({ type: "drill", fluteLength: "1" }))!.name).toBeNull();
    expect(cutterShape(draft({ type: "tap" }))!.name).toBeNull();
  });

  it("forgets what was typed for another kind of tool", () => {
    expect(cutterShape(draft({ type: "drill", depth: "5", cornerRadius: ".015", lengthStyle: "REACH", lbs: "1" }))).toMatchObject({ lbsMm: null, lengthStyle: null, geometry: { cornerRadiusMm: null } });
  });
});

describe("cutterProblem", () => {
  it.each([
    ["no part number", { partNumber: " " }, /maker and a part number/],
    ["no diameter", { diameter: "" }, /Give the diameter/],
    ["words for a size", { shank: "fat" }, /"fat" isn't a shank/],
    ["a radius that doesn't fit", { cornerRadius: ".2" }, /more than half/],
    ["a reach tool without its reach", { lengthStyle: "REACH" as const }, /length below the shank/],
    ["no flutes on a mill", { flutes: "" }, /How many flutes/],
    ["no angle on a chamfer mill", { type: "chamfer" as const }, /included angle/],
  ])("stops %s", (_, over, says) => {
    expect(cutterProblem(draft(over))).toMatch(says);
  });
});

describe("draftOf", () => {
  it("opens the form with what was typed, so saving it changes nothing", () => {
    for (const d of [
      draft({ cornerRadius: ".015", lengthStyle: "REACH", lbs: ".75", shank: ".25", overall: "3" }),
      draft({ type: "drill", diameter: "6.8mm", depth: "5", tsc: true, tipAngle: "140" }),
      draft({ type: "chamfer", includedAngle: "90", back: true }),
      draft({ type: "tap", diameter: "6mm", thread: "M6x1" }),
      draft({ type: "ball", flutes: "2" }),
    ]) {
      const s = cutterShape(d)!;
      const again = draftOf({ manufacturer: "Acmetal", partNumber: "X1", description: s.name!, nativeUnit: s.unit, lengthStyle: s.lengthStyle, lbsMm: s.lbsMm, geometry: s.geometry, supplierName: null, supplierPartNumber: null, unitCost: null, notes: null });
      expect(cutterShape(again)).toEqual(s);
      expect(again.type).toBe(d.type);
    }
  });

  it("writes a size so it reads back the same", () => {
    expect([typedSize(6.35, "INCH"), typedSize(6.8, "MM"), typedSize(null, "MM")]).toEqual(['0.25"', "6.8mm", ""]);
  });
});

describe("startingTouchOff", () => {
  it.each([
    [{ fusionType: "flat end mill", diameterMm: 10 }, "AUTO"],
    [{ fusionType: "flat end mill", diameterMm: 12.7 }, "MANUAL"],
    [{ fusionType: "ball end mill", diameterMm: 12.7 }, "AUTO"],
    [{ fusionType: "drill", diameterMm: 14, tipAngleDeg: 140 }, "AUTO"],
    [{ fusionType: "drill", diameterMm: 14, tipAngleDeg: 180 }, "MANUAL"],
    [{ fusionType: "drill", diameterMm: 14, tipAngleDeg: null }, "MANUAL"],
    [{ fusionType: "tap right hand", diameterMm: 12 }, "AUTO"],
  ])("%j is %s", (g, how) => {
    expect(startingTouchOff(g, 10)).toBe(how);
  });
});
