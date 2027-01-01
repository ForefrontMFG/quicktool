import { describe, expect, it } from "vitest";
import {
  diameterLabel,
  inferLengthStyle,
  inferPurpose,
  metricButInch,
  proposeCutterName,
  radiusLabel,
  rtaName,
  type NamingInput,
} from "@/lib/naming";

const em = (o: Partial<NamingInput>): NamingInput => ({
  fusionType: "bull nose end mill",
  unit: "INCH",
  diameterMm: 6.35,
  flutes: 5,
  cornerRadiusMm: 0.381,
  tipAngleDeg: null,
  taperAngleDeg: null,
  fluteLengthMm: 19.05,
  description: "",
  ...o,
});

describe("diameterLabel", () => {
  it.each([
    [6.35, "INCH", '1/4"'],
    [1.5875, "INCH", '1/16"'],
    [1.6002, "INCH", '1/16"'], // Fusion's 0.063" for a 1/16 end mill
    [2.921, "INCH", '.115"'],
    [50.8, "INCH", '2"'],
    [28.575, "INCH", '1-1/8"'],
    [6, "MM", "6MM"],
    [5.8, "MM", "5.8MM"],
  ] as const)("%s mm (%s) → %s", (mm, unit, label) => {
    expect(diameterLabel(mm, unit)).toBe(label);
  });
});

describe("radiusLabel", () => {
  it("writes inch radii without the leading zero and metric ones in mm", () => {
    expect(radiusLabel(0.381, "INCH")).toBe("R.015");
    expect(radiusLabel(0.762, "INCH")).toBe("R.03");
    expect(radiusLabel(0.3, "MM")).toBe("R0.3");
  });
});

describe("inferLengthStyle", () => {
  it.each([
    ["1/4 Non-Ferrous Reach", "REACH"],
    ['1/4" Reach Long Ferrous', "REACH"],
    ['3/8" 6FL CR Extra Long', "LONG"],
    ["1/8 Non-Ferrous Rougher Short", "STUB"],
    ['1/4" 5FL CR Stub', "STUB"],
    ["3/8 Ferrous Rougher", "STANDARD"],
  ] as const)("%s → %s", (desc, style) => {
    expect(inferLengthStyle(desc)).toBe(style);
  });
});

describe("proposeCutterName", () => {
  it("says SH only for a flat end mill that's really sharp", () => {
    const flat = (description: string) => proposeCutterName(em({ fusionType: "flat end mill", cornerRadiusMm: null, description })).name;
    expect(flat("1/4 Ferrous Finisher")).toBe('1/4" 5FL SH');
    // Fusion can't show a corner chamfer, so nobody knows it's sharp.
    expect(flat("1/4 Finisher CC")).toBe('1/4" 5FL');
    expect(proposeCutterName(em({ fusionType: "flat end mill", cornerRadiusMm: 0.2032 })).name).toBe('1/4" 5FL R.008');
  });
  it("builds diameter · flutes · length · end for end mills", () => {
    expect(proposeCutterName(em({ description: '1/4" 5FL CR Stub' })).name).toBe('1/4" 5FL Stub R.015');
    expect(proposeCutterName(em({ fusionType: "flat end mill", cornerRadiusMm: null, description: "1/4 Ferrous Finisher Long" })).name).toBe(
      '1/4" 5FL Long SH',
    );
    expect(proposeCutterName(em({ fusionType: "ball end mill", flutes: 2, description: "1/4 Non-Ferrous Ball" })).name).toBe(
      '1/4" 2FL Ball',
    );
  });

  it("flags an old name whose size disagrees with the geometry", () => {
    const p = proposeCutterName(em({ diameterMm: 12.7, description: '3/8" 3FL Long 0.12CR' }));
    expect(p.name).toBe('1/2" 5FL Long R.015');
    expect(p.doubts).toContain('old name says 3/8" but Ø is 1/2"');
  });

  it("names reach tools by length below shank, asking for it when Fusion doesn't have it", () => {
    const unknown = proposeCutterName(em({ description: "1/4 Non-Ferrous Reach" }));
    expect(unknown.name).toBe('1/4" 5FL LBS ? R.015');
    expect(unknown.doubts[0]).toMatch(/LBS/);
    const known = proposeCutterName(em({ description: "1/4 Non-Ferrous Reach", lbsMm: 19.05 }));
    expect(known).toEqual({ name: '1/4" 5FL LBS .75 R.015', lengthStyle: "REACH", doubts: [] });
    expect(proposeCutterName(em({ unit: "MM", diameterMm: 6, cornerRadiusMm: 0.3, description: "6MM 5FL Reach", lbsMm: 20 })).name).toBe(
      "6MM 5FL LBS 20 R0.3",
    );
  });

  it("names a face mill on an arbor by its length below the flange, like a reach end mill", () => {
    const ripper = em({ fusionType: "face mill", diameterMm: 50.8, flutes: 4, cornerRadiusMm: 0.8, description: '2" Wave Mill Short Arbor', lbsMm: 76.2 });
    expect(proposeCutterName(ripper)).toEqual({ name: '2" 4FL LBS 3 R.031', lengthStyle: "REACH", doubts: [] });
    expect(proposeCutterName({ ...ripper, lbsMm: null }).name).toBe('2" 4FL Face Mill');
  });

  it("names a corner-chamfer end mill (built in Fusion as a chamfer mill) like an end mill with C.004", () => {
    const p = proposeCutterName(
      em({ fusionType: "chamfer mill", diameterMm: 1.5875, flutes: 4, cornerRadiusMm: null, taperAngleDeg: 45, cornerChamferMm: 0.1016, description: "1/16 Ferrous Rougher" }),
    );
    expect(p).toEqual({ name: '1/16" 4FL C.004', lengthStyle: "STANDARD", doubts: [] });
    // Without the maker's chamfer size it stays a chamfer mill.
    expect(proposeCutterName(em({ fusionType: "chamfer mill", diameterMm: 6.35, flutes: 4, taperAngleDeg: 45, description: '1/4" Chamfer' })).name).toBe(
      '1/4" 90° 4FL Chamfer',
    );
  });

  it("names single-point thread mills without a pitch", () => {
    expect(proposeCutterName(em({ fusionType: "thread mill", diameterMm: 11.43, flutes: 4, description: "9/16-18 Threadmill" }))).toEqual({
      name: '.450" 4FL Thread Mill',
      lengthStyle: null,
      doubts: [],
    });
  });

  it("names taps by thread, limit and style, without a size warning", () => {
    const p = proposeCutterName(em({ fusionType: "tap right hand", description: "3/8-16 GH5 Form Tap" }));
    expect(p).toEqual({ name: "3/8-16 GH5 Form Tap", lengthStyle: null, doubts: [] });
  });

  it("names drills by size and depth, and says when the depth is estimated", () => {
    // Usable length only from the maker, never estimated, in the drill's unit.
    expect(proposeCutterName(em({ fusionType: "drill", unit: "MM", diameterMm: 5.8, fluteLengthMm: 35, description: "5.8MM 5XD TSC" })).name).toBe(
      "5.8MM 5XD TSC Drill",
    );
    expect(
      proposeCutterName(em({ fusionType: "drill", diameterMm: 3.175, usableLengthMm: 13.9954, xD: 3, tsc: false, description: '1/8" 3XD' })).name,
    ).toBe('1/8" 3XD LU .551 Drill');
    // Fusion's flute length is the usable length (~1.3 × the rating): 35 mm on a 5 mm drill is 5XD.
    const est = proposeCutterName(em({ fusionType: "drill", unit: "MM", diameterMm: 5, fluteLengthMm: 35, description: "M6x1 Cut Tap Drill" }));
    expect(est.name).toBe("5MM 5XD Drill");
    expect(est.doubts).toContain("xD estimated from flute length; add the maker's rating");
    // The maker's rating and coolant-through win over the estimate.
    const stated = proposeCutterName(em({ fusionType: "drill", unit: "MM", diameterMm: 1.6, fluteLengthMm: 5, xD: 3, tsc: false, usableLengthMm: 5, description: "M2x0.4 Cut Tap Drill" }));
    expect(stated).toEqual({ name: "1.6MM 3XD LU 5 Drill", lengthStyle: null, doubts: [] });
  });
});

describe("inch drills", () => {
  it("names a number drill by the maker's size and shows LU in inches, without a thread-size false alarm", () => {
    const p = proposeCutterName(
      em({ fusionType: "drill", unit: "INCH", diameterMm: 3.4544, usableLengthMm: 23.0124, xD: 5, tsc: true, sizeLabel: "#29", makerChecked: true, description: "8-32 Cut Tap Drill" }),
    );
    expect(p).toEqual({ name: "#29 5XD LU .906 TSC Drill", lengthStyle: null, doubts: [] });
  });

  it("names a fractional inch drill in fractions", () => {
    const p = proposeCutterName(em({ fusionType: "drill", unit: "INCH", diameterMm: 7.9375, usableLengthMm: 43, xD: 5, tsc: true, makerChecked: true, description: "3/8-16 Cut Tap Drill" }));
    expect(p.name).toBe('5/16" 5XD LU 1.693 TSC Drill');
    expect(p.doubts).toEqual([]);
  });
});

describe("metricButInch", () => {
  it("spots a fractional-inch size kept in mm, and leaves round metric sizes alone", () => {
    expect(metricButInch({ unit: "MM", diameterMm: 7.9375 })).toBe('5/16"');
    expect(metricButInch({ unit: "MM", diameterMm: 6.75 })).toBeNull();
    expect(metricButInch({ unit: "INCH", diameterMm: 7.9375 })).toBeNull();
  });
});

describe("RTA names (cutter + purpose)", () => {
  it.each([
    ["Non-Ferrous/Non-Ferrous Roughers", "1/16 Non-Ferrous Rougher", "NF Rough"],
    ["Non-Ferrous/Non-Ferrous Finishers", "1/16 Non-Ferrous Finisher", "NF Finish"],
    ["Ferrous/Ferrous Facing", '1/2" Ferrous Facing', "F Face"],
    ["Ferrous/Ferrous Reach", '1/4" Reach Long Ferrous', "F"],
    ["Drills", "M6x1 Cut Tap Drill", "M6x1"],
    ["Engraving", "1.5MM Engraving Ball Mill", "Engraving"],
    ["Drills", "1/4-20 Cut Tap Drill", "1/4-20"],
    ["Drills", "5.8MM 5XD TSC", null],
    ["Face Mills", '2" Wave Mill Short Arbor', null],
  ] as const)("%s / %s → %s", (library, description, purpose) => {
    expect(inferPurpose(library, description)).toBe(purpose);
  });

  it("appends the purpose to the cutter name", () => {
    expect(rtaName('1/16" 3FL', "NF Rough")).toBe('1/16" 3FL NF Rough');
    expect(rtaName("5MM 8XD Drill", "M6x1")).toBe("5MM 8XD Drill M6x1");
    expect(rtaName('2" 4FL Face Mill', null)).toBe('2" 4FL Face Mill');
  });
});
