import { describe, expect, it } from "vitest";
import { cutterSizes } from "./cutter-size";

describe("cutterSizes", () => {
  it("lists what a cutter has, one to a line, in its own unit", () => {
    const mill = { fusionType: "bull nose end mill", diameterMm: 6.35, flutes: 5, cornerRadiusMm: 0.381, fluteLengthMm: 19.05, shoulderLengthMm: 19.05, shankMm: 6.35, oalMm: 63.5, tipAngleDeg: null, taperAngleDeg: 0 };
    expect(cutterSizes(mill, "INCH", 31.75)).toEqual([
      ["Type", "Bull nose end mill"],
      ["Diameter", '0.250"'],
      ["Flutes", "5"],
      ["Corner radius", '0.015"'],
      ["Flute length", '0.750"'],
      ["Shoulder length", '0.750"'],
      ["LBS (neck length)", '1.250"'],
      ["Shank diameter", '0.250"'],
      ["Overall length", '2.500"'],
    ]);
  });
  it("calls a drill's lengths what the maker does, and shows a chamfer's whole angle", () => {
    expect(cutterSizes({ fusionType: "drill", diameterMm: 5.8, tipAngleDeg: 140, fluteLengthMm: 35, shoulderLengthMm: 44 }, "MM", null)).toEqual([
      ["Type", "Drill"],
      ["Diameter", "5.8 mm"],
      ["Tip angle", "140°"],
      ["Usable length", "35 mm"],
      ["Flute length", "44 mm"],
    ]);
    expect(cutterSizes({ taperAngleDeg: 45 }, "MM", null)).toEqual([["Included angle", "90°"]]);
  });
});
