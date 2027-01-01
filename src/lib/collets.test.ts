import { describe, expect, it } from "vitest";
import { colletLabel, colletSeries, colletsFor, matchCollet, shankSize, type ColletInput } from "@/lib/collets";
import { extensionLabel } from "@/lib/extensions";
import { parseSize } from "@/lib/sizes";

const IN = 25.4;
const tool = (over: Partial<ColletInput> = {}): ColletInput => ({
  holder: "ER16 100MM GL",
  extensions: [],
  cutter: { fusionType: "flat end mill", shankMm: 6.35, diameterMm: 6.35 },
  cutterUnit: "INCH",
  type: null,
  sizeMm: null,
  ...over,
});
const labels = (t: ColletInput) => colletsFor(t).map(colletLabel);

describe("colletSeries", () => {
  it.each([
    ["ER16 100MM GL", "ER16"],
    ['ER20 4.5" Tapered', "ER20"],
    ['ER-32 4"', "ER32"],
    ['SK16 2"', "SK16"],
    ["SK40 25MM EM Holder 63MM GL", null],
    ['1/4" Shrink 80MM GL', null],
    ['Face Mill Arbor 2"', null],
  ])("%s → %s", (holder, series) => expect(colletSeries(holder)).toBe(series));
});

describe("colletsFor", () => {
  it("takes a 1/4\" tool in an ER16 holder to a 1/4\" ER16 collet", () => {
    expect(labels(tool())).toEqual(['1/4" ER16 collet']);
    expect(labels(tool({ type: "SEALED" }))).toEqual(['1/4" ER16 sealed collet']);
  });

  it("has none in a holder that takes none", () => expect(colletsFor(tool({ holder: "3/8 EM 44MM GL" }))).toEqual([]));

  it("goes by the shank, in the shank's own unit", () => {
    expect(labels(tool({ cutter: { fusionType: "drill", shankMm: 6, diameterMm: 3.4544 } }))).toEqual(["6MM ER16 collet"]);
    expect(labels(tool({ cutterUnit: "MM", cutter: { fusionType: "drill", shankMm: 3.175, diameterMm: 1.8 } }))).toEqual(['1/8" ER16 collet']);
  });

  it("knows Fusion's thin shaft on a reach tool is its neck, not its shank", () => {
    expect(labels(tool({ holder: 'ER25 4" GL', cutter: { fusionType: "bull nose end mill", shankMm: 8.7376, diameterMm: 9.525 } }))).toEqual(['3/8" ER25 collet']);
  });

  it("doesn't guess when neither the shaft nor the cutter is a collet size", () => {
    expect(labels(tool({ cutter: { fusionType: "dovetail mill", shankMm: 1.7272, diameterMm: 0.115 * IN } }))).toEqual(["ER16 collet"]);
  });

  it("keeps a tap's odd shank", () => {
    const tap = { fusionType: "tap right hand", shankMm: 0.141 * IN, diameterMm: 0.086 * IN };
    expect(labels(tool({ cutter: tap, type: "TAP" }))).toEqual(['ER16 tap collet for a 9/64" shank']);
    // .138" is close to 3.5 mm, but a tap in inches has an inch shank.
    expect(shankSize({ ...tap, shankMm: 3.5052 }, "INCH")).toMatchObject({ unit: "INCH", odd: true });
  });

  it("takes a size set by hand over the shank", () => expect(labels(tool({ sizeMm: 4.7625 }))).toEqual(['3/16" ER16 collet']));

  it("grips an extension with the holder's collet, and the cutter with the extension's", () => {
    const ext = { shankMm: 19.05, shankUnit: "INCH" as const, series: "ER11" };
    expect(labels(tool({ holder: 'ER32 4"', extensions: [ext], type: "SEALED" }))).toEqual(['3/4" ER32 collet', '1/4" ER11 sealed collet']);
    expect(labels(tool({ holder: 'ER32 4"', extensions: [{ ...ext, series: null }] }))).toEqual(['3/4" ER32 collet']);
    expect(labels(tool({ holder: '3/4" EM Holder', extensions: [ext] }))).toEqual(['1/4" ER11 collet']);
  });
});

describe("matchCollet", () => {
  const use = (type: ColletInput["type"] = null) => colletsFor(tool({ type }))[0];
  const standard = { id: "s", series: "ER16", sizeMm: 6.35, colletType: "STANDARD" as const };
  const sealed = { ...standard, id: "x", colletType: "SEALED" as const };
  it("finds the one on the shelf with the same series, size and type", () => {
    expect(matchCollet(use("SEALED"), [standard, sealed])).toBe(sealed);
    expect(matchCollet(use("TAP"), [standard, sealed])).toBeNull();
    expect(matchCollet(use(), [standard])).toBe(standard);
    expect(matchCollet(use(), [standard, sealed])).toBeNull();
    expect(matchCollet(use(), [{ ...standard, series: "ER20" }, { ...standard, sizeMm: 6 }])).toBeNull();
  });
});

describe("parseSize", () => {
  it.each([
    ['1/4"', 6.35, "INCH"],
    ["1/4", 6.35, "INCH"],
    ['1-1/8"', 28.575, "INCH"],
    ["1 1/8 in", 28.575, "INCH"],
    [".25", 6.35, "INCH"],
    ['0.5"', 12.7, "INCH"],
    ["6mm", 6, "MM"],
    ["6 MM", 6, "MM"],
    ["6", 6, "MM"],
  ])("reads %s", (text, mm, unit) => expect(parseSize(text)).toEqual({ mm, unit }));
  it.each(["", "abc", "1/0", "0", "-3", "1/4/2", "6cm", "99999999999", "400\""])("refuses %j", (text) => expect(parseSize(text)).toBeNull());
});

describe("extensionLabel", () => {
  it("says how far the extension sticks out, or nothing without one", () => {
    expect(extensionLabel([])).toBeNull();
    expect(extensionLabel([{ stickoutMm: 60 }])).toBe("EXT 60 mm");
    expect(extensionLabel([{ stickoutMm: 100 }])).toBe("EXT 100 mm");
    expect(extensionLabel([{ stickoutMm: 60.5 }])).toBe("EXT 60.5 mm");
    expect(extensionLabel([{ stickoutMm: 60 }, { stickoutMm: 25.4 }])).toBe("EXT 85.4 mm");
  });
});
