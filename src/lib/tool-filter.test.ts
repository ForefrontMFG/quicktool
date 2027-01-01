import { describe, expect, it } from "vitest";
import type { CutterGeometry } from "@/lib/geometry";
import type { LengthUnit } from "@/lib/units";
import { choicesFor, cutterFacets, facetsOf, filterTools, fromQuery, hiddenRetired, NO_FILTER, toggle, toolType, toQuery, type Filter } from "./tool-filter";

const tool = (n: number, name: string, geometry: CutterGeometry, over: { unit?: LengthUnit; materials?: string[]; holder?: string; status?: "PREBUILT" | "RETIRED"; out?: number; look?: boolean } = {}) => ({
  n,
  facets: facetsOf({ name, geometry, unit: over.unit ?? "INCH", materials: over.materials ?? [], holder: over.holder ?? "ER16", status: over.status ?? "PREBUILT" }),
  sizes: { dia: geometry.diameterMm ?? null, out: over.out ?? 25.4, flute: geometry.fluteLengthMm ?? null },
  numbers: [String(n)],
  search: `${name} t${n}`.toLowerCase(),
  retired: over.status === "RETIRED",
  needsLook: over.look ?? false,
});
const rows = [
  tool(39, '1/4" 3FL', { fusionType: "flat end mill", diameterMm: 6.35, flutes: 3, fluteLengthMm: 19.05 }, { materials: ["Non-Ferrous"] }),
  tool(53, '1/4" 5FL R.015', { fusionType: "bull nose end mill", diameterMm: 6.35, flutes: 5, cornerRadiusMm: 0.381 }, { materials: ["Ferrous", "Stainless"], holder: "ER20", out: 30 }),
  tool(55, '1/2" 5FL R.03', { fusionType: "bull nose end mill", diameterMm: 12.7, flutes: 5, cornerRadiusMm: 0.762 }, { materials: ["Ferrous"], look: true }),
  tool(21, "5.8MM 5XD TSC Drill", { fusionType: "drill", diameterMm: 5.8, flutes: 2, tipAngleDeg: 140 }, { unit: "MM" }),
  tool(135, "1/4-20 Form Tap", { fusionType: "tap right hand", diameterMm: 6.35, flutes: 4 }),
  tool(80, '1/4" 142° Spot', { fusionType: "spot drill", diameterMm: 6.35, flutes: 2, tipAngleDeg: 142 }, { status: "RETIRED" }),
];
const found = (f: Partial<Filter>) => filterTools(rows, { ...NO_FILTER, ...f }).map((r) => r.n);
const offered = (f: Partial<Filter>, key: Parameters<typeof choicesFor>[2]) => choicesFor(rows, { ...NO_FILTER, ...f }, key).map((c) => `${c.label} ${c.count}`);

describe("toolType", () => {
  it.each([
    ["chamfer mill", '1/4" 90° 4FL Chamfer', "Chamfer mill"],
    ["chamfer mill", '1/16" 4FL C.004', "Flat end mill"],
    ["dovetail mill", '.115" 90° 4FL Back Chamfer', "Back chamfer mill"],
    ["dovetail mill", '3/8" 60° 3FL Dovetail', "Dovetail mill"],
    ["drill", "25MM 3XD Insert Drill", "Insert drill"],
    ["drill", "11MM 3XD Flat Bottom Drill", "Flat bottom drill"],
    ["tap right hand", "M6x1 Cut SF Tap", "Cut tap"],
    ["face mill", "Chip Fan", "Other"],
    ["probe", "OMP-40", "Other"],
    [undefined, "", "Other"],
  ])("%s %s is a %s", (fusion, name, type) => expect(toolType(fusion, name)).toBe(type));
});

describe("facetsOf", () => {
  it("says a corner radius only for end mills, and Sharp only for a real flat one", () => {
    const corner = (name: string, g: CutterGeometry) => facetsOf({ name, geometry: g, unit: "INCH", materials: [], holder: "", status: "PREBUILT" }).corner?.[0].label;
    expect(corner("", { fusionType: "bull nose end mill", cornerRadiusMm: 0.381 })).toBe('.015"');
    expect(corner("", { fusionType: "flat end mill" })).toBe("Sharp");
    expect(corner('1/16" 4FL C.004', { fusionType: "chamfer mill" })).toBeUndefined();
    expect(corner("", { fusionType: "ball end mill", cornerRadiusMm: 3.175 })).toBeUndefined();
  });
});

describe("filterTools", () => {
  it("takes any of the values in one group, and all of the groups", () => {
    expect(found({ picked: { flutes: ["3", "5"] } })).toEqual([39, 53, 55]);
    expect(found({ picked: { flutes: ["3", "5"], diameter: ['1/4"'] } })).toEqual([39, 53]);
    expect(found({ picked: { material: ["Stainless"] } })).toEqual([53]);
    expect(found({ picked: { flutes: [] } })).toHaveLength(5);
  });
  it("leaves retired tools out until they're asked for", () => {
    expect(found({})).not.toContain(80);
    expect(found({ picked: { kept: ["RETIRED"] } })).toEqual([80]);
    expect(hiddenRetired(rows, { ...NO_FILTER, q: "spot" })).toBe(1);
    expect(hiddenRetired(rows, { ...NO_FILTER, q: "tap" })).toBe(0);
  });
  it("takes sizes between two, the ends included, in inches or mm", () => {
    expect(found({ ranges: { dia: { from: "1/4", to: '1/2"' } } })).toEqual([39, 53, 55, 135]);
    expect(found({ ranges: { dia: { from: "", to: "6mm" } } })).toEqual([21]);
    expect(found({ ranges: { out: { from: "26mm", to: "" } } })).toEqual([53]);
    expect(found({ ranges: { flute: { from: ".5", to: "" } } })).toEqual([39]);
  });
  it("doesn't filter on a size that isn't finished", () => {
    expect(found({ ranges: { dia: { from: "1/", to: "" } } })).toHaveLength(5);
  });
  it("finds by number, by T number and by words in any order", () => {
    expect(found({ q: "53" })).toEqual([53]);
    expect(found({ q: "RTA #53" })).toEqual([53]);
    expect(found({ q: "t5" })).toEqual([]);
    expect(found({ q: "t55" })).toEqual([55]);
    expect(found({ q: "tap 1/4" })).toEqual([135]);
  });
  it("shows only what needs a look", () => expect(found({ look: true })).toEqual([55]));
});

describe("choicesFor", () => {
  it("counts what each tick would give with the other groups as they are", () => {
    expect(offered({ picked: { diameter: ['1/4"'] } }, "flutes")).toEqual(["3 1", "4 1", "5 1"]);
    expect(offered({ picked: { diameter: ['1/4"'] } }, "diameter")).toEqual(["5.8 mm 1", '1/4" 3', '1/2" 1']);
    expect(offered({}, "material")).toEqual(["Non-Ferrous 1", "Ferrous 2", "Stainless 1"]);
    expect(offered({}, "kept")).toEqual(["Prebuilt 5", "Retired 1"]);
  });
  it("keeps a ticked value that nothing has any more", () => {
    expect(offered({ picked: { flutes: ["3"], material: ["Ferrous"] } }, "flutes")).toEqual(["3 0", "5 2"]);
  });
  it("offers threads and angles once the tools left have them", () => {
    expect(offered({}, "thread")).toEqual([]);
    expect(offered({ picked: { type: ["Form tap"] } }, "thread")).toEqual(["1/4-20 1"]);
    expect(offered({ picked: { type: ["Drill"] } }, "angle")).toEqual(["140° 1"]);
  });
});

it("goes into the address and back", () => {
  const f: Filter = { q: "ball nf", picked: { type: ["Ball end mill"], diameter: ['1/4"', '3/8"'] }, ranges: { out: { from: "20mm", to: "" } }, look: true };
  expect(fromQuery(new URLSearchParams(toQuery(f)))).toEqual(f);
  expect(toQuery(toggle({ ...NO_FILTER, picked: { type: ["Drill"] } }, "type", "Drill"))).toBe("");
});

describe("the Cutters tab", () => {
  const cutter = (ct: number, name: string, geometry: CutterGeometry, over: Partial<Parameters<typeof cutterFacets>[0]> & { lbs?: number; bin?: number } = {}) => ({
    ct,
    facets: cutterFacets({ name, geometry, unit: "INCH", materials: [], insert: false, lbsMm: over.lbs, maker: "Acmetal", lengthStyle: "STANDARD", onRta: true, status: "ACTIVE", ...over }),
    sizes: { dia: geometry.diameterMm ?? null, lbs: over.lbs ?? null },
    numbers: [String(ct), String(over.bin ?? ct)],
    search: name.toLowerCase(),
    retired: over.status === "RETIRED",
    needsLook: false,
  });
  const endMill = { fusionType: "flat end mill", diameterMm: 6.35, flutes: 3 };
  const cutters = [
    cutter(5, '1/4" 3FL', endMill, { materials: ["Non-Ferrous"] }),
    cutter(159, '1/4" 3FL LBS 1.4', endMill, { lengthStyle: "REACH", lbs: 35.56, onRta: false }),
    cutter(156, '1/4" 90° 4FL Chamfer', { fusionType: "chamfer mill", diameterMm: 6.35, taperAngleDeg: 45 }, { maker: "Toolmar", lengthStyle: null, bin: 49 }),
    cutter(120, "IN-04", {}, { insert: true, maker: "Insertco", lengthStyle: null }),
    cutter(54, '1/4" 142° Spot', { fusionType: "spot drill", diameterMm: 6.35 }, { status: "RETIRED", lengthStyle: null }),
  ];
  const cts = (f: Partial<Filter>) => filterTools(cutters, { ...NO_FILTER, ...f }).map((c) => c.ct);
  const labels = (key: Parameters<typeof choicesFor>[2]) => choicesFor(cutters, NO_FILTER, key).map((c) => `${c.label} ${c.count}`);

  it("filters on vendor, length, LBS and whether an RTA has it", () => {
    expect(cts({ picked: { maker: ["toolmar"] } })).toEqual([156]);
    expect(cts({ picked: { length: ["REACH"] } })).toEqual([159]);
    expect(cts({ picked: { rtas: ["no"] } })).toEqual([159]);
    expect(cts({ ranges: { lbs: { from: '1.4"', to: '1.5"' } } })).toEqual([159]);
    expect(cts({ picked: { material: ["Non-Ferrous"] } })).toEqual([5]);
  });
  it("lists inserts as a type of their own", () => {
    expect(labels("type")).toEqual(["Flat end mill 2", "Chamfer mill 1", "Insert 1"]);
    expect(labels("length")).toEqual(["Standard 1", "Reach (LBS) 1"]);
  });
  it("lists LBS as it's in the name, and filters on it", () => {
    expect(labels("lbs")).toEqual(['1.4" 1']);
    expect(cts({ picked: { lbs: ['1.4"'] } })).toEqual([159]);
    const lbs = (lbsMm: number, unit: LengthUnit) => facetsOf({ name: "", geometry: endMill, unit, materials: [], lbsMm, holder: "", status: "PREBUILT" }).lbs?.[0].label;
    expect(lbs(28.5699, "INCH")).toBe('1.125"');
    expect(lbs(17.78, "INCH")).toBe('.7"');
    expect(lbs(32, "MM")).toBe("32 mm");
  });
  it("finds a cutter by its CT # or its bin", () => {
    expect(cts({ q: "CT 156" })).toEqual([156]);
    expect(cts({ q: "bin 49" })).toEqual([156]);
  });
  it("leaves retired cutters out until they're asked for", () => {
    expect(cts({})).not.toContain(54);
    expect(cts({ picked: { kept: ["RETIRED"] } })).toEqual([54]);
  });
  it("keeps its filters in the address", () => {
    const f: Filter = { q: "", picked: { length: ["REACH"], maker: ["acmetal"], rtas: ["no"] }, ranges: { lbs: { from: "1", to: "2" } }, look: false };
    expect(fromQuery(new URLSearchParams(`kind=CUTTER&${toQuery(f)}`))).toEqual(f);
  });
  it("offers none of its own groups on the RTA list", () => {
    for (const key of ["maker", "length", "rtas"] as const) expect(choicesFor(rows, NO_FILTER, key)).toEqual([]);
  });
});
