import { describe, expect, it } from "vitest";
import { normalizeSnapshot } from "@/lib/fusion/snapshot";
import { planImport, slotRange, summarize } from "@/lib/import/plan";
import { EMPTY_LIBRARY, NO_NAMING_SPECS, type ExistingLibrary, type ImportPlan, type OldListTool } from "@/lib/import/types";
import { DEFAULT_HOLDER, rawHolder, rawSnapshot, rawTool } from "@/test/fusion-fixtures";

const CONFIG = { numberKeepers: {}, programMeasuresUpToMm: 10, vendorAliases: {}, toolCorrections: {}, retirements: {}, excludedTools: {}, vendorInfoConfirmed: [], guidAliases: {} };

function plan(
  holders: Record<string, unknown>[],
  tools: Record<string, unknown>[],
  opts: {
    resolutions?: Record<string, string>;
    oldList?: OldListTool[];
    existing?: ExistingLibrary;
    numberKeepers?: Record<number, string>;
  } = {},
): ImportPlan {
  // The Holders library always has the default holder, as Standard Tools does.
  const library = holders.some((h) => h.guid === DEFAULT_HOLDER.guid) ? holders : [DEFAULT_HOLDER, ...holders];
  return planImport({
    snapshot: normalizeSnapshot(rawSnapshot(library, tools)),
    namingSpecs: NO_NAMING_SPECS,
    oldList: opts.oldList ?? [],
    resolutions: opts.resolutions ?? {},
    existing: opts.existing ?? EMPTY_LIBRARY,
    config: { ...CONFIG, numberKeepers: opts.numberKeepers ?? {} },
  });
}

function ct(fusionGuid: string, cuttingToolNumber: number): OldListTool {
  return { fusionGuid, cuttingToolNumber, manufacturer: null, partNumber: null, supplier: null, unitCost: null, leadTimeDays: null };
}

const reviewKinds = (p: ImportPlan) => p.review.map((i) => i.kind);
const rta = (p: ImportPlan, guid: string) => p.rtas.find((r) => r.fusionGuid === guid)!;

describe("planImport: empty and single tool", () => {
  it("plans nothing from an empty snapshot", () => {
    const p = plan([], []);
    expect(p.rtas).toEqual([]);
    expect(p.cutters).toEqual([]);
    expect(p.review).toEqual([]);
  });

  it("makes one ready RTA from one tool whose holder is in the Holders library", () => {
    const h = rawHolder({ guid: "H1", productId: "ER16-100" });
    const p = plan([h], [rawTool({ guid: "T", number: 45, bodyLength: 30, productId: "EM6", holder: h })]);
    expect(p.rtas).toEqual([
      expect.objectContaining({
        fusionGuid: "T",
        rtaNumber: 45,
        holderKey: "holder:H1",
        cutterKey: "cutter:acmetal|em6",
        stickoutMm: 30,
        nominalGaugeLengthMm: 131.6,
        fusionGaugeLengthMm: 131.6,
        stockingStatus: "PREBUILT",
        slotToolNumber: 45,
        touchOff: "AUTO",
        status: "ready",
        name: "6MM 3FL SH",
        fusionName: "6MM 3FL EM",
      }),
    ]);
    expect(p.review).toEqual([]);
  });
});

describe("holders", () => {
  it("matches a tool's holder copy by description when the guid differs and the geometry agrees", () => {
    const lib = rawHolder({ guid: "LIB" });
    const copy = { ...lib, guid: "COPY" };
    const p = plan([lib], [rawTool({ guid: "T", holder: copy })]);
    expect(rta(p, "T").holderKey).toBe("holder:LIB");
    expect(p.review.filter((i) => i.kind.startsWith("holder"))).toEqual([]);
  });

  it("holds back tools whose holder copy has a different gauge length, one item per copy", () => {
    const lib = rawHolder({ guid: "LIB", gaugeLength: 101.6 });
    const copy = { ...lib, guid: "COPY", gaugeLength: 100 };
    const tools = ["A", "B"].map((g, i) => rawTool({ guid: g, number: 30 + i, bodyLength: 20 + i, holder: copy }));
    const p = plan([lib], tools);
    const item = p.review.find((i) => i.kind === "holder-variant")!;
    expect(item).toMatchObject({ blocking: true, resolution: null, suggested: "library" });
    expect(item.tools.map((t) => t.guid)).toEqual(["A", "B"]);
    expect(p.rtas.map((r) => r.status)).toEqual(["blocked", "blocked"]);
  });

  it("uses the library holder once decided, keeping Fusion's length on the build", () => {
    const lib = rawHolder({ guid: "LIB", gaugeLength: 101.6 });
    const copy = { ...lib, guid: "COPY", gaugeLength: 100 };
    const key = "holder-variant:LIB:100.000";
    const p = plan([lib], [rawTool({ guid: "A", bodyLength: 20, holder: copy })], { resolutions: { [key]: "library" } });
    expect(rta(p, "A")).toMatchObject({
      status: "ready",
      holderKey: "holder:LIB",
      nominalGaugeLengthMm: 121.6,
      fusionGaugeLengthMm: 120,
    });
    // The library holder itself is untouched.
    expect(p.holders.find((x) => x.key === "holder:LIB")).toMatchObject({ gaugeLengthMm: 101.6 });
  });

  it("adds Fusion's copy as its own holder item when asked, without touching the library one", () => {
    const lib = rawHolder({ guid: "LIB", gaugeLength: 101.6 });
    const copy = { ...lib, guid: "COPY", gaugeLength: 100 };
    const p = plan([lib], [rawTool({ guid: "A", bodyLength: 20, holder: copy })], {
      resolutions: { "holder-variant:LIB:100.000": "separate" },
    });
    expect(rta(p, "A")).toMatchObject({ status: "ready", holderKey: "holder:copy:LIB@100.000", nominalGaugeLengthMm: 120 });
    expect(p.holders.map((h) => [h.key, h.gaugeLengthMm])).toEqual([
      ["holder:H-DEFAULT", 101.6],
      ["holder:LIB", 101.6],
      ["holder:copy:LIB@100.000", 100],
    ]);
  });

  it("offers to create a holder that isn't in the library", () => {
    const stray = rawHolder({ guid: "X", description: '1/4" SF TSC 80MM', gaugeLength: 80.518 });
    const p = plan([], [rawTool({ guid: "A", holder: stray })]);
    expect(reviewKinds(p)).toContain("holder-missing");
    expect(rta(p, "A").status).toBe("blocked");

    const decided = plan([], [rawTool({ guid: "A", holder: stray })], {
      resolutions: { 'holder-missing:1/4" sf tsc 80mm@80.518': "create" },
    });
    expect(rta(decided, "A")).toMatchObject({ status: "ready", holderKey: 'holder:copy:1/4" sf tsc 80mm@80.518' });
  });

  it("offers a library holder with the same outline when a copy's name points at a different one", () => {
    const fourInch = rawHolder({ guid: "4IN", description: 'ER16 4" GL', gaugeLength: 101.6 });
    const segments100 = [
      { height: 81, "lower-diameter": 28, "upper-diameter": 28 },
      { height: 19, "lower-diameter": 63.5, "upper-diameter": 63.5 },
    ];
    const hundred = rawHolder({ guid: "100", description: "ER16 100MM GL", gaugeLength: 100, segments: segments100 });
    const copy = { ...fourInch, guid: "COPY", gaugeLength: 100, segments: segments100 };
    const p = plan([fourInch, hundred], [rawTool({ guid: "A", bodyLength: 20, holder: copy })]);
    const item = p.review.find((i) => i.kind === "holder-variant")!;
    expect(item.options.map((o) => o.id)).toEqual(["library", "use:100", "separate", "skip"]);
    expect(item.suggested).toBe("use:100");

    const decided = plan([fourInch, hundred], [rawTool({ guid: "A", bodyLength: 20, holder: copy })], {
      resolutions: { [item.key]: "use:100" },
    });
    expect(rta(decided, "A")).toMatchObject({ status: "ready", holderKey: "holder:100", nominalGaugeLengthMm: 120 });
  });

  it("offers the same-shaped library holder for a copy that isn't in the library (inch-rounded copy)", () => {
    const shrink = rawHolder({
      guid: "SHRINK",
      description: '1/4" Shrink 80MM GL',
      vendor: "Shars",
      gaugeLength: 80,
      segments: [
        { height: 37.5, "lower-diameter": 21.5, "upper-diameter": 27 },
        { height: 23.5, "lower-diameter": 27, "upper-diameter": 27 },
        { height: 19, "lower-diameter": 63.5, "upper-diameter": 63.5 },
      ],
    });
    const tsc = rawHolder({
      guid: "TSC",
      description: '1/4" SF TSC 80MM',
      vendor: "Shars",
      unit: "inches",
      gaugeLength: 3.17,
      segments: [
        { height: 1.5, "lower-diameter": 0.843, "upper-diameter": 1.07 },
        { height: 0.92, "lower-diameter": 1.07, "upper-diameter": 1.07 },
        { height: 0.75, "lower-diameter": 2.5, "upper-diameter": 2.5 },
      ],
    });
    const tools = [rawTool({ guid: "A", number: 64, holder: tsc })];
    const p = plan([shrink], tools);
    const item = p.review.find((i) => i.kind === "holder-missing")!;
    expect(item.options.map((o) => o.id)).toEqual(["use:SHRINK", "create", "skip"]);
    expect(item.options[0].label).toContain("Fusion's copy is +0.518 mm");

    const decided = plan([shrink], tools, { resolutions: { [item.key]: "use:SHRINK" } });
    expect(rta(decided, "A")).toMatchObject({ status: "ready", holderKey: "holder:SHRINK", fusionGaugeLengthMm: 105.518 });
    expect(decided.holders.map((h) => h.key)).not.toContain(expect.stringContaining("copy"));
  });

  it("offers no match for a holder of a different shape", () => {
    const other = rawHolder({ guid: "BIG", description: "ER32 4\"", gaugeLength: 100 });
    const stray = rawHolder({ guid: "X", description: "Odd", gaugeLength: 60 });
    const p = plan([other], [rawTool({ guid: "A", holder: stray })]);
    expect(p.review.find((i) => i.kind === "holder-missing")?.options.map((o) => o.id)).toEqual(["create", "skip"]);
  });

  it("only warns when a copy's outline differs but its gauge length matches", () => {
    const lib = rawHolder({ guid: "LIB" });
    const copy = { ...lib, guid: "COPY", segments: [{ height: 101.6, "lower-diameter": 30, "upper-diameter": 30 }] };
    const p = plan([lib], [rawTool({ guid: "A", holder: copy })]);
    expect(p.review.find((i) => i.kind === "holder-profile")).toMatchObject({ blocking: false });
    expect(rta(p, "A").status).toBe("ready");
  });
});

describe("cutters", () => {
  it("merges the same manufacturer + part number into one item, one RTA per tool", () => {
    const tools = [
      rawTool({ guid: "A", number: 30, productId: "76605530", bodyLength: 20 }),
      rawTool({ guid: "B", number: 31, productId: "76605530", bodyLength: 40, vendor: "acmetal " }),
    ];
    const p = plan([], tools);
    expect(p.cutters.map((c) => [c.key, c.sourceGuids])).toEqual([["cutter:acmetal|76605530", ["A", "B"]]]);
    expect(p.rtas.map((r) => r.cutterKey)).toEqual(["cutter:acmetal|76605530", "cutter:acmetal|76605530"]);
  });

  it("keeps N tools with different part numbers as N items", () => {
    const tools = [1, 2, 3, 4].map((n) => rawTool({ guid: `T${n}`, number: 20 + n, productId: `PN${n}` }));
    expect(plan([], tools).cutters).toHaveLength(4);
  });

  it("won't merge a shared part number across different geometry without a decision", () => {
    const tools = [
      rawTool({ guid: "A", number: 101, type: "drill", diameter: 2.7, productId: "10-0863" }),
      rawTool({ guid: "B", number: 102, type: "drill", diameter: 3.454, productId: "10-0863" }),
    ];
    const open = plan([], tools);
    expect(open.review.find((i) => i.kind === "cutter-conflict")).toMatchObject({ blocking: true, suggested: "split" });
    expect(open.rtas.map((r) => r.status)).toEqual(["blocked", "blocked"]);

    const split = plan([], tools, { resolutions: { "cutter-conflict:cutter:acmetal|10-0863": "split" } });
    expect(split.cutters.map((c) => [c.key, c.partNumber])).toEqual([
      ["cutter:acmetal|10-0863", "10-0863"],
      ["cutter:tool:B", null],
    ]);
    expect(split.rtas.map((r) => r.status)).toEqual(["ready", "ready"]);
  });

  it("sends look-alike cutters with no part number to review instead of guessing", () => {
    const tools = [
      rawTool({ guid: "A", number: 198, type: "face mill", diameter: 50.8 }),
      rawTool({ guid: "B", number: 199, type: "face mill", diameter: 50.8, bodyLength: 60 }),
    ];
    const p = plan([], tools);
    const item = p.review.find((i) => i.kind === "cutter-lookalike")!;
    expect(item.blocking).toBe(true);
    const merged = plan([], tools, { resolutions: { [item.key]: "merge" } });
    expect(merged.cutters).toHaveLength(1);
    const separate = plan([], tools, { resolutions: { [item.key]: "separate" } });
    expect(separate.cutters).toHaveLength(2);
  });

  it("keeps the old tool list's CT # and gives new cutters the next number above all old ones", () => {
    const tools = [
      rawTool({ guid: "A", number: 21, productId: "P1" }),
      rawTool({ guid: "B", number: 22, productId: "P2" }),
      rawTool({ guid: "C", number: 23, productId: "P3" }),
    ];
    const p = plan([], tools, { oldList: [ct("A", 7), ct("C", 3), ct("NOT-IN-SNAPSHOT", 146)] });
    expect(p.cutters.map((c) => [c.sourceGuids[0], c.cuttingToolNumber])).toEqual([
      ["A", 7],
      ["B", 147],
      ["C", 3],
    ]);
  });

  it("keeps the lowest CT # when merged tools had several, and says so", () => {
    const tools = [
      rawTool({ guid: "A", number: 22, productId: "10-0080", bodyLength: 9 }),
      rawTool({ guid: "B", number: 36, productId: "10-0080", bodyLength: 10 }),
    ];
    const p = plan([], tools, { oldList: [ct("A", 15), ct("B", 1)] });
    expect(p.cutters[0].cuttingToolNumber).toBe(1);
    expect(p.review.find((i) => i.kind === "ct-merged")?.detail[0]).toContain("Keeping #1");
  });

  it("keeps the probe's and the chip fan's own names (they aren't cutters)", () => {
    const p = planImport({
      snapshot: normalizeSnapshot({
        libraries: [
          { url: "cloud://Standard Tools/Holders", tools: [DEFAULT_HOLDER] },
          { url: "cloud://Standard Tools/Probe", tools: [rawTool({ guid: "P", type: "probe", number: 1, description: "OMP-40" })] },
          { url: "cloud://Standard Tools/Chip Fan", tools: [rawTool({ guid: "F", type: "face mill", number: 202, diameter: 200, description: "Chip Fan" })] },
        ],
      }),
      namingSpecs: NO_NAMING_SPECS,
      oldList: [],
      resolutions: {},
      existing: EMPTY_LIBRARY,
      config: CONFIG,
    });
    expect(p.rtas.map((r) => r.name)).toEqual(["OMP-40", "Chip Fan"]);
  });

  it("gives a probe no CT #", () => {
    const p = plan([], [rawTool({ guid: "P", type: "probe", number: 1 })]);
    expect(p.cutters[0]).toMatchObject({ kind: "OTHER", cuttingToolNumber: null });
  });

  it("corrects a known vendor misspelling so the part merges with its maker's others", () => {
    const tools = [
      rawTool({ guid: "A", number: 21, vendor: "Acmteal", productId: "76605312" }),
      rawTool({ guid: "B", number: 22, vendor: "Acmetal", productId: "76605312", bodyLength: 40 }),
    ];
    const p = planImport({
      snapshot: normalizeSnapshot(rawSnapshot([DEFAULT_HOLDER], tools)),
      namingSpecs: NO_NAMING_SPECS,
      oldList: [],
      resolutions: {},
      existing: EMPTY_LIBRARY,
      config: { ...CONFIG, vendorAliases: { Acmteal: "Acmetal" } },
    });
    expect(p.cutters.map((c) => [c.manufacturer, c.sourceGuids])).toEqual([["Acmetal", ["A", "B"]]]);
    expect(reviewKinds(p)).not.toContain("vendor-spelling");
  });

  it("applies a part-number correction, so a mislabelled tool becomes its own cutter with its old CT #", () => {
    const tools = [
      rawTool({ guid: "LONG", number: 57, vendor: "Haas", productId: "10-3139", bodyLength: 50 }),
      rawTool({ guid: "SHORT", number: 60, vendor: "Haas", productId: "10-3139", bodyLength: 40 }),
    ];
    const run = (corrections: Record<string, string>) =>
      planImport({
        snapshot: normalizeSnapshot(rawSnapshot([DEFAULT_HOLDER], tools)),
        namingSpecs: NO_NAMING_SPECS,
        oldList: [ct("LONG", 36), ct("SHORT", 39)],
        resolutions: {},
        existing: EMPTY_LIBRARY,
        config: { ...CONFIG, toolCorrections: Object.fromEntries(Object.entries(corrections).map(([g, pn]) => [g, { productId: pn }])) },
      });
    expect(run({}).cutters.map((c) => [c.partNumber, c.cuttingToolNumber])).toEqual([["10-3139", 36]]);
    expect(run({ SHORT: "10-3138" }).cutters.map((c) => [c.partNumber, c.cuttingToolNumber])).toEqual([
      ["10-3139", 36],
      ["10-3138", 39],
    ]);
  });

  it("warns about tools without a part number, and vendor typos", () => {
    const tools = [
      rawTool({ guid: "A", number: 21, vendor: "Acmetal", productId: "1" }),
      rawTool({ guid: "B", number: 22, vendor: "Acmetal", productId: "2" }),
      rawTool({ guid: "C", number: 23, vendor: "Acmteal", productId: "3" }),
      rawTool({ guid: "D", number: 24, vendor: "Haas" }),
    ];
    const p = plan([], tools);
    expect(p.review.find((i) => i.kind === "vendor-spelling")?.title).toBe('Vendor "Acmteal" looks like "Acmetal"');
    expect(p.review.find((i) => i.kind === "missing-part-number")?.tools.map((t) => t.guid)).toEqual(["D"]);
    expect(p.review.every((i) => !i.blocking)).toBe(true);
  });
});

describe("RTA numbers and stocking status", () => {
  it.each([
    [1, "probe"],
    [2, "flex"],
    [20, "flex"],
    [21, "resident"],
    [200, "resident"],
    [201, "beyond"],
  ] as const)("T%s is in the %s range", (n, range) => {
    expect(slotRange(n)).toBe(range);
  });

  it("makes T2–20 build-on-demand and T21–200 prebuilt residents", () => {
    const p = plan([], [
      rawTool({ guid: "F", number: 4, productId: "a" }),
      rawTool({ guid: "R", number: 21, productId: "b" }),
      rawTool({ guid: "X", number: 1283, productId: "c" }),
    ]);
    expect(p.rtas.map((r) => [r.fusionGuid, r.stockingStatus, r.slotToolNumber])).toEqual([
      ["F", "BUILD_ON_DEMAND", null],
      ["R", "PREBUILT", 21],
      ["X", "PREBUILT", null],
    ]);
  });

  it("lets the configured tool keep a shared T# and proposes the next free number for the other", () => {
    const tools = [
      rawTool({ guid: "RIPPER", number: 198, description: 'Ripper', productId: "r", type: "face mill", diameter: 50.8 }),
      rawTool({ guid: "FAN", number: 198, description: "Chip Fan", productId: "f", type: "face mill", diameter: 200 }),
      rawTool({ guid: "TOP", number: 200, productId: "t" }),
    ];
    const p = plan([], tools, { numberKeepers: { 198: "RIPPER" } });
    expect(rta(p, "RIPPER")).toMatchObject({ rtaNumber: 198, status: "ready", slotToolNumber: 198 });
    expect(rta(p, "FAN")).toMatchObject({ rtaNumber: 201, status: "blocked", slotToolNumber: null, touchOff: "MANUAL" });
    expect(p.review.find((i) => i.kind === "rta-number")?.options[0].label).toBe("Give it RTA #201");

    const accepted = plan([], tools, { numberKeepers: { 198: "RIPPER" }, resolutions: { "rta-number:FAN": "accept" } });
    expect(rta(accepted, "FAN")).toMatchObject({ rtaNumber: 201, status: "ready", stockingStatus: "PREBUILT" });
    const skipped = plan([], tools, { numberKeepers: { 198: "RIPPER" }, resolutions: { "rta-number:FAN": "skip" } });
    expect(rta(skipped, "FAN").status).toBe("skipped");
  });

  it("lets a probe keep T1; the other T1 tool is renumbered and built on demand", () => {
    const p = plan([], [
      rawTool({ guid: "PROBE", number: 1, type: "probe", description: "OMP-40" }),
      rawTool({ guid: "PCB", number: 1, type: "drill", description: "1MM Board Drill", diameter: 1, productId: "x" }),
    ]);
    expect(rta(p, "PROBE")).toMatchObject({ rtaNumber: 1, slotToolNumber: 1, stockingStatus: "PREBUILT" });
    expect(rta(p, "PCB")).toMatchObject({ rtaNumber: 2, status: "blocked", stockingStatus: "BUILD_ON_DEMAND" });
  });

  it("holds every tool of a clash when no rule says who keeps the number", () => {
    const p = plan([], [rawTool({ guid: "A", number: 50, productId: "a" }), rawTool({ guid: "B", number: 50, productId: "b" })]);
    expect(p.rtas.map((r) => [r.rtaNumber, r.status])).toEqual([
      [51, "blocked"],
      [52, "blocked"],
    ]);
  });

  it("holds two Fusion tools with the same parts and stickout until you choose", () => {
    const tools = [
      rawTool({ guid: "A", number: 22, productId: "10-0080", bodyLength: 9.525, description: "1/16 NF Rougher" }),
      rawTool({ guid: "B", number: 36, productId: "10-0080", bodyLength: 9.525, description: "1/16 NF Finisher" }),
    ];
    const p = plan([], tools);
    const item = p.review.find((i) => i.kind === "rta-duplicate")!;
    expect(item.options.map((o) => o.id)).toEqual(["both", "keep:A", "keep:B"]);
    expect(p.rtas.map((r) => r.status)).toEqual(["blocked", "blocked"]);

    const kept = plan([], tools, { resolutions: { [item.key]: "keep:B" } });
    expect(kept.rtas.map((r) => [r.fusionGuid, r.status, r.variant])).toEqual([
      ["A", "skipped", null],
      ["B", "ready", null],
    ]);

    // A rougher and a finisher on one cutter: two RTAs, told apart by variant.
    const both = plan([], tools, { resolutions: { [item.key]: "both" } });
    expect(both.rtas.map((r) => [r.fusionGuid, r.status, r.variant, r.cutterKey])).toEqual([
      ["A", "ready", "1/16 NF Rougher", "cutter:acmetal|10-0080"],
      ["B", "ready", "1/16 NF Finisher", "cutter:acmetal|10-0080"],
    ]);
  });
});

describe("standard names", () => {
  it("names the cutter for what it is and the RTA cutter + purpose, with LBS from the specs and doubts as one warning", () => {
    const tools = [
      rawTool({ guid: "R", number: 56, type: "bull nose end mill", unit: "inches", diameter: 0.25, flutes: 5, vendor: "Haas", productId: "10-3137", description: '1/4" Reach Long Ferrous' }),
      rawTool({ guid: "D", number: 113, type: "drill", diameter: 5, flutes: 2, vendor: "Haas", productId: "10-1415", description: "M6x1 Cut Tap Drill" }),
    ];
    (tools[0].geometry as Record<string, number>).RE = 0.01;
    const p = planImport({
      snapshot: normalizeSnapshot({
        libraries: [
          { url: "cloud://Standard Tools/Holders", tools: [DEFAULT_HOLDER] },
          { url: "cloud://Standard Tools/Ferrous/Ferrous Reach", tools: [tools[0]] },
          { url: "cloud://Standard Tools/Drills", tools: [tools[1]] },
        ],
      }),
      namingSpecs: { cutters: { "haas|10-3137": { lbsIn: 2 } }, rtas: {} },
      oldList: [],
      resolutions: {},
      existing: EMPTY_LIBRARY,
      config: CONFIG,
    });
    expect(p.cutters.map((c) => [c.description, c.fusionName, c.lengthStyle, c.lbsMm])).toEqual([
      ['1/4" 5FL LBS 2 R.01', '1/4" Reach Long Ferrous', "REACH", 50.8],
      ["5MM 3XD Drill", "M6x1 Cut Tap Drill", null, null],
    ]);
    expect(p.rtas.map((r) => [r.name, r.purpose])).toEqual([
      ['1/4" 5FL LBS 2 R.01 F', "F"],
      ["5MM 3XD Drill M6x1", "M6x1"],
    ]);
    const warn = p.review.find((i) => i.kind === "names-to-check")!;
    expect(warn.blocking).toBe(false);
    expect(warn.detail[1]).toBe("T113 M6x1 Cut Tap Drill → 5MM 3XD Drill: xD estimated from flute length; add the maker's rating");
  });
});

describe("excluding a tool", () => {
  it("leaves a never-built Fusion entry out entirely, says so, and stops it clashing on its part #", () => {
    const tools = [
      rawTool({ guid: "REAL", number: 176, type: "dovetail mill", flutes: 4, vendor: "Haas", productId: "10-3426" }),
      rawTool({ guid: "GHOST", number: 162, type: "dovetail mill", flutes: 5, vendor: "Haas", productId: "10-3426", bodyLength: 19 }),
    ];
    const run = (excludedTools: Record<string, string>) =>
      planImport({
        snapshot: normalizeSnapshot(rawSnapshot([DEFAULT_HOLDER], tools)),
        namingSpecs: NO_NAMING_SPECS,
        oldList: [],
        resolutions: {},
        existing: EMPTY_LIBRARY,
        config: { ...CONFIG, excludedTools },
      });
    expect(reviewKinds(run({}))).toContain("cutter-conflict");
    const p = run({ GHOST: "Never built" });
    expect(p.rtas.map((r) => [r.fusionGuid, r.status])).toEqual([["REAL", "ready"]]);
    expect(reviewKinds(p)).not.toContain("cutter-conflict");
    expect(p.review.find((i) => i.kind === "excluded")).toMatchObject({ blocking: false, detail: ["T162 6MM 3FL EM: Never built"] });
  });
});

describe("retiring a tool on import", () => {
  it("imports the replaced tool as RETIRED, pointing at its replacement, with no slot; its cutter retires too", () => {
    const tools = [
      rawTool({ guid: "OLD", number: 78, type: "spot drill", productId: "10-2222", description: '1/4" 142 Spot' }),
      rawTool({ guid: "NEW", number: 169, type: "spot drill", description: "1/4 142* Spot HSS", bodyLength: 40 }),
    ];
    const p = planImport({
      snapshot: normalizeSnapshot(rawSnapshot([DEFAULT_HOLDER], tools)),
      namingSpecs: NO_NAMING_SPECS,
      oldList: [ct("OLD", 52), ct("NEW", 7)],
      resolutions: {},
      existing: EMPTY_LIBRARY,
      config: {
        ...CONFIG,
        toolCorrections: { NEW: { toolMaterial: "carbide" } },
        retirements: { OLD: { replacedBy: "NEW" } },
      },
    });
    expect(rta(p, "OLD")).toMatchObject({ rtaNumber: 78, stockingStatus: "RETIRED", slotToolNumber: null, supersededByGuid: "NEW", status: "ready" });
    expect(rta(p, "NEW")).toMatchObject({ rtaNumber: 169, stockingStatus: "PREBUILT", slotToolNumber: 169 });
    expect(p.cutters.map((c) => [c.cuttingToolNumber, c.status, c.supersededByKey, c.geometry.toolMaterial])).toEqual([
      [52, "RETIRED", "cutter:tool:NEW", "carbide"],
      [7, "ACTIVE", null, "carbide"],
    ]);
  });
});

describe("re-running against an existing library", () => {
  const h = rawHolder({ guid: "H", productId: "ER16-100" });
  const tool = rawTool({ guid: "A", number: 45, productId: "PN", bodyLength: 30, holder: h });

  function existing(stickoutMm: number): ExistingLibrary {
    return {
      itemKeys: new Set(["holder:H-DEFAULT", "holder:H", "cutter:acmetal|pn"]),
      ctByItemKey: new Map([["cutter:acmetal|pn", 12]]),
      usedCts: new Set([12]),
      usedRtaNumbers: new Set([45]),
      rtasByGuid: new Map([["A", { rtaNumber: 45, holderKey: "holder:H", cutterKey: "cutter:acmetal|pn", stickoutMm, manufacturer: "Acmetal", retired: false, residentToolNumber: 45, fusionToolNumber: 45 }]]),
      replacedGuids: new Set(),
    };
  }

  it("creates nothing the second time", () => {
    const p = plan([h], [tool], { existing: existing(30) });
    expect(summarize(p)).toEqual({
      rtas: { ready: 0, exists: 1, blocked: 0, skipped: 0 },
      holdersToCreate: 0,
      cuttersToCreate: 0,
      toLink: 0,
      openBlocking: 0,
      openWarnings: 0,
    });
    expect(p.cutters[0].cuttingToolNumber).toBe(12);
  });

  describe("a new tool whose T# is another RTA's home", () => {
    const added = rawTool({ guid: "N", number: 71, productId: "PN2", bodyLength: 30, holder: h });
    const library = { ...existing(30), homes: new Map([[71, { rtaNumber: 45, name: "Ball" }]]) };
    const run = (resolutions = {}) => plan([h], [tool, added], { existing: library, resolutions });

    it("waits until somebody decides, and holds up nothing else", () => {
      const p = run();
      expect(rta(p, "N").status).toBe("blocked");
      expect(p.review.find((i) => i.kind === "slot-taken")).toMatchObject({ blocking: true, title: expect.stringContaining("#45 Ball") });
    });
    it("comes in without a T# of its own, or not at all", () => {
      expect(rta(run({ "slot-taken:N:71": "no-slot" }), "N")).toMatchObject({ status: "ready", rtaNumber: 71, slotToolNumber: null });
      expect(rta(run({ "slot-taken:N:71": "skip" }), "N").status).toBe("skipped");
    });
    it("is only asked about a T# that's taken", () => {
      expect(rta(plan([h], [tool, added], { existing: existing(30) }), "N")).toMatchObject({ status: "ready", slotToolNumber: 71 });
    });
  });

  it("reports a Fusion-side change without changing the library", () => {
    const p = plan([h], [tool], { existing: existing(25) });
    expect(rta(p, "A").status).toBe("exists");
    expect(p.review.find((i) => i.kind === "fusion-changed")).toMatchObject({ blocking: false });
  });

  it("puts a copy of a body without a part # on that body, whatever its T#", () => {
    const body = rawTool({ guid: "B", number: 198, productId: "", bodyLength: 30, holder: h });
    const key = "cutter:tool:B";
    for (const number of [120, 200]) {
      const copy = rawTool({ guid: "COPY", number, productId: "", bodyLength: 40, holder: h });
      const p = plan([h], [body, copy], { existing: { ...existing(30), itemKeys: new Set(["holder:H", key]), ctByItemKey: new Map(), usedCts: new Set([125]) } });
      expect(p.cutters.map((c) => [c.key, c.exists, c.cuttingToolNumber])).toEqual([[key, true, null]]);
      expect(p.rtas.map((r) => r.cutterKey)).toEqual([key, key]);
    }
  });

  it("knows a body by the part # typed in the app, once Fusion has it too", () => {
    const now = rawTool({ guid: "B", number: 198, productId: "FM-2", bodyLength: 30, holder: h });
    const copy = rawTool({ guid: "COPY", number: 120, productId: "FM-2", bodyLength: 40, holder: h });
    const key = "cutter:tool:B";
    const p = plan([h], [now, copy], {
      existing: { ...existing(30), itemKeys: new Set(["holder:H", key]), keyByPart: new Map([["cutter:acmetal|fm-2", key]]), ctByItemKey: new Map(), usedCts: new Set([125]) },
    });
    expect(p.cutters.map((c) => [c.key, c.exists])).toEqual([[key, true]]);
  });

  it("gives a body no CT #, and no number it had to anyone else", () => {
    // CT 12's inserts were split off; the body has none, and the next cutter gets 13.
    const other = rawTool({ guid: "NEW", number: 46, productId: "OTHER" });
    const p = plan([h], [tool, other], { existing: { ...existing(30), ctByItemKey: new Map(), usedCts: new Set([12]) } });
    expect(p.cutters.map((c) => [c.partNumber, c.cuttingToolNumber])).toEqual([["PN", null], ["OTHER", 13]]);
  });

  it("doesn't hand an existing RTA's number to a new Fusion tool", () => {
    const other = rawTool({ guid: "NEW", number: 45, productId: "OTHER" });
    const p = plan([h], [tool, other], { existing: existing(30) });
    expect(rta(p, "NEW")).toMatchObject({ rtaNumber: 46, status: "blocked" });
  });
});

describe("a cutter changed in Fusion (Replace cutter)", () => {
  const h = rawHolder({ guid: "H", productId: "ER16-100" });
  const old = { guid: "A", number: 45, vendor: "NTC", productId: "PN", bodyLength: 30, holder: h };
  type Had = ExistingLibrary["rtasByGuid"] extends Map<string, infer R> ? R : never;
  const had: Had = { rtaNumber: 45, holderKey: "holder:H", cutterKey: "cutter:ntc|pn", stickoutMm: 30, manufacturer: "NTC", retired: false, residentToolNumber: 45, fusionToolNumber: 45 };

  function existing(over: Partial<Had> = {}, replacedGuids: string[] = []): ExistingLibrary {
    return {
      itemKeys: new Set(["holder:H-DEFAULT", "holder:H", "cutter:ntc|pn"]),
      ctByItemKey: new Map([["cutter:ntc|pn", 12]]),
      usedCts: new Set([12]),
      usedRtaNumbers: new Set([45]),
      rtasByGuid: new Map([["A", { ...had, ...over }]]),
      replacedGuids: new Set(replacedGuids),
    };
  }
  const run = (tool: object, over: Partial<Had> = {}) => plan([h], [rawTool({ ...old, ...tool })], { existing: existing(over) });

  it("finds none when nothing changed, or only the stickout did", () => {
    expect(run({}).replacements).toEqual([]);
    expect(run({ bodyLength: 35 }).replacements).toEqual([]);
  });

  it("offers the new cutter for the RTA it's in, and imports nothing by itself", () => {
    const p = run({ vendor: "Acmetal", productId: "F1" });
    expect(p.replacements).toEqual([expect.objectContaining({ rtaNumber: 45, oldGuid: "A", problem: null, cutter: expect.objectContaining({ key: "cutter:acmetal|f1", manufacturer: "Acmetal", partNumber: "F1" }) })]);
    expect(rta(p, "A")).toMatchObject({ rtaNumber: 45, status: "exists" });
    expect(reviewKinds(p)).not.toContain("fusion-changed");
  });

  it("offers it too when the tool was deleted and added again on the same T#", () => {
    const p = plan([h], [rawTool({ ...old, guid: "B", vendor: "Acmetal", productId: "F1" })], { existing: existing() });
    expect(p.replacements).toEqual([expect.objectContaining({ rtaNumber: 45, oldGuid: "A", problem: null })]);
    expect(rta(p, "B").status).toBe("blocked");
    expect(p.review.filter((i) => i.blocking && i.resolution === null)).toEqual([]);
  });

  it("offers nothing for a second tool on that T# while the old one is still in Fusion", () => {
    const p = plan([h], [rawTool(old), rawTool({ ...old, guid: "B", vendor: "Acmetal", productId: "F1" })], { existing: existing() });
    expect(p.replacements).toEqual([]);
  });

  it("offers nothing for a kept job tool that was given that T#: it was never in Standard Tools", () => {
    const p = plan([h], [rawTool({ ...old, guid: "B", vendor: "Acmetal", productId: "F1" })], { existing: { ...existing({ rtaNumber: 201, fusionToolNumber: null }), usedRtaNumbers: new Set([201]), homes: new Map([[45, { rtaNumber: 201, name: "Job drill" }]]) } });
    expect(p.replacements).toEqual([]);
    expect(p.review.find((i) => i.kind === "slot-taken")).toMatchObject({ title: expect.stringContaining("#201 Job drill") });
  });

  it("offers nothing for a retired RTA", () => {
    expect(run({ vendor: "Acmetal", productId: "F1" }, { retired: true, residentToolNumber: null }).replacements).toEqual([]);
  });

  it("says what stands in the way", () => {
    const problem = (tool: object, over: Partial<Had> = {}) => run(tool, over).replacements.map((r) => r.problem);
    expect(problem({ vendor: "Acmetal", productId: "F1", number: 99 })).toEqual([expect.stringContaining("Fusion calls it T99 now, but it lives in T45.")]);
    expect(problem({ vendor: "Acmetal", productId: "F1", bodyLength: 0 })).toEqual([expect.stringContaining("no body length")]);
    expect(problem({ vendor: "Acmetal", productId: "" })).toEqual([expect.stringContaining("no part number in Fusion")]);
    expect(problem({ vendor: "Acmetal", productId: "F1", holder: null })[0]).not.toBeNull();
  });

  it("only warns about another maker when neither has a part number", () => {
    const p = run({ vendor: "Acmetal", productId: "" }, { cutterKey: "cutter:tool:A" });
    expect(p.replacements).toEqual([]);
    expect(p.review.find((i) => i.kind === "cutter-changed")).toMatchObject({ blocking: false, title: "1 tool has another maker in Fusion but no part number" });
  });

  it("doesn't carry the old cutter's CT #, supplier or price over", () => {
    const listed = [{ ...ct("A", 12), manufacturer: "NTC", partNumber: "PN", supplier: "NTC", unitCost: 40 }];
    const during = plan([h], [rawTool({ ...old, vendor: "Acmetal", productId: "F1" })], { existing: existing(), oldList: listed });
    const after = plan([h], [rawTool({ ...old, vendor: "Acmetal", productId: "F1" })], { existing: existing({ cutterKey: "cutter:acmetal|f1" }, ["A"]), oldList: listed });
    const unchanged = plan([h], [rawTool(old)], { existing: existing(), oldList: listed });
    expect(unchanged.cutters[0]).toMatchObject({ supplierName: "NTC", unitCost: 40, cuttingToolNumber: 12 });
    for (const p of [during, after]) {
      const cutter = p.cutters.find((c) => c.key === "cutter:acmetal|f1")!;
      expect(cutter).toMatchObject({ supplierName: null, unitCost: null });
      expect(cutter.cuttingToolNumber).not.toBe(12);
    }
  });

  it("makes no card for a tool whose nameless cutter only lost its partner", () => {
    // A and B shared one cutter without a part #, keyed by B's guid; B got a part #.
    expect(run({ vendor: "NTC", productId: "" }, { cutterKey: "cutter:tool:B" }).replacements).toEqual([]);
  });

  it("brings a holder the library doesn't have along", () => {
    const p = plan([h, rawHolder({ guid: "H2", productId: "NEW-HOLDER", description: "New holder" })], [rawTool({ ...old, vendor: "Acmetal", productId: "F1", holder: rawHolder({ guid: "H2", productId: "NEW-HOLDER", description: "New holder" }) })], { existing: existing() });
    expect(p.replacements).toEqual([expect.objectContaining({ problem: null, holder: expect.objectContaining({ key: "holder:H2", exists: false }) })]);
  });

  it("keeps what the assembly is for when the tool was added again", () => {
    const p = planImport({
      snapshot: normalizeSnapshot(rawSnapshot([DEFAULT_HOLDER, h], [rawTool({ ...old, guid: "B", vendor: "Acmetal", productId: "F1" })])),
      namingSpecs: { ...NO_NAMING_SPECS, rtas: { A: { purpose: "NF Rough" } } } as typeof NO_NAMING_SPECS,
      oldList: [],
      resolutions: {},
      existing: existing(),
      config: CONFIG,
    });
    expect(p.replacements[0].rta.purpose).toBe("NF Rough");
  });

  it("drops a correction once Fusion has another cutter than the one it was about", () => {
    const flutes = (productId: string) =>
      planImport({
        snapshot: normalizeSnapshot(rawSnapshot([DEFAULT_HOLDER, h], [rawTool({ ...old, productId, flutes: 3 })])),
        namingSpecs: NO_NAMING_SPECS,
        oldList: [],
        resolutions: {},
        existing: EMPTY_LIBRARY,
        config: { ...CONFIG, toolCorrections: { A: { forPart: "PN", flutes: 4 } } },
      }).cutters[0].geometry.flutes;
    expect([flutes("PN"), flutes("F1")]).toEqual([4, 3]);
  });
});

describe("determinism", () => {
  it("gives the same plan for the same input", () => {
    const h = rawHolder({ guid: "H" });
    const tools = [
      rawTool({ guid: "A", number: 198, holder: h }),
      rawTool({ guid: "B", number: 198, holder: h, bodyLength: 40 }),
      rawTool({ guid: "C", number: 22, holder: h, productId: "x" }),
    ];
    expect(plan([h], tools)).toEqual(plan([h], tools));
  });
});

describe("made in the app first", () => {
  const h = rawHolder({ guid: "H1", productId: "ER16-H1" });
  const waiting = { id: "r205", isBody: false, rtaNumber: 205, name: "New end mill", holderKey: "holder:H1", cutterKey: "cutter:acmetal|em6", stickoutMm: 30, residentToolNumber: 99 };
  const library = (over: Partial<ExistingLibrary> = {}): ExistingLibrary => ({
    ...EMPTY_LIBRARY,
    itemKeys: new Set(["holder:H1", "holder:H-DEFAULT", "cutter:acmetal|em6"]),
    usedRtaNumbers: new Set([205]),
    homes: new Map([[99, { rtaNumber: 205, name: "New end mill" }]]),
    waiting: [waiting],
    appCutters: new Map([["cutter:acmetal|em6", { description: "6MM 3FL", diameterMm: 6, flutes: 3, cornerRadiusMm: null }]]),
    ...over,
  });
  const tool = (over: object = {}) => rawTool({ guid: "NEW", number: 99, productId: "EM6", bodyLength: 30, diameter: 6, flutes: 3, holder: h, ...over });

  it("is the same RTA once Fusion has it: nothing to create or decide", () => {
    const p = plan([h], [tool()], { existing: library() });
    expect(p.links.rtas).toEqual([{ id: "r205", rtaNumber: 205, name: "New end mill", fusionGuid: "NEW", fusionToolNumber: 99, fusionName: "6MM 3FL EM" }]);
    expect(p.links.cutters.map((c) => c.key)).toEqual(["cutter:acmetal|em6"]);
    expect(rta(p, "NEW")).toMatchObject({ status: "exists", rtaNumber: 205 });
    expect(p.review).toEqual([]);
    expect(summarize(p)).toMatchObject({ toLink: 2, rtas: { ready: 0, exists: 1 }, cuttersToCreate: 0 });
  });

  it("is found by its parts when Fusion gave it another number", () => {
    const p = plan([h], [tool({ number: 205 })], { existing: library() });
    expect(p.links.rtas.map((l) => [l.rtaNumber, l.fusionToolNumber])).toEqual([[205, 205]]);
    expect(p.review).toEqual([]);
  });

  it("isn't another tool's: one with another cutter stays a new tool", () => {
    const p = plan([h], [tool({ number: 60, productId: "EM8" })], { existing: library() });
    expect(p.links.rtas).toEqual([]);
    expect(rta(p, "NEW")).toMatchObject({ status: "ready", rtaNumber: 60 });
  });

  const ask = (p: ReturnType<typeof plan>) => p.review.filter((i) => i.kind === "made-in-app");
  const withChoice = (tools: object[], existing: ExistingLibrary, id: string) => {
    const key = ask(plan([h], tools as never, { existing }))[0].key;
    return plan([h], tools as never, { existing, resolutions: { [key]: id } });
  };

  it("asks when the number and cutter are its own but the stickout isn't", () => {
    const open = plan([h], [tool({ bodyLength: 33 })], { existing: library() });
    expect(ask(open)[0].detail[0]).toBe("Compared with RTA #205, Fusion has a stickout of 33.000 mm instead of 30.000 mm.");
    expect(open.links.rtas).toEqual([]);
    expect(rta(open, "NEW").status).toBe("blocked");
    const same = withChoice([tool({ bodyLength: 33 })], library(), "same:205");
    expect(same.links.rtas.map((l) => l.rtaNumber)).toEqual([205]);
    expect(rta(same, "NEW").status).toBe("exists");
    // The answer was about 33 mm.
    const moved = plan([h], [tool({ bodyLength: 90 })], { existing: library(), resolutions: { [ask(open)[0].key]: "same:205" } });
    expect(moved.links.rtas).toEqual([]);
    expect(rta(moved, "NEW").status).toBe("blocked");
  });

  it("never links a tool that another decision is open about, or leaves out", () => {
    // Copied in Fusion to make a bigger one, with the part number left on it.
    const tools = [tool(), tool({ guid: "COPY", number: 40, diameter: 12 })];
    const open = plan([h], tools, { existing: library() });
    const item = open.review.find((i) => i.kind === "cutter-conflict")!;
    expect(open.links).toEqual({ holders: [], cutters: [], rtas: [] });
    const out = plan([h], tools, { existing: library(), resolutions: { [item.key]: "skip" } });
    expect(out.links).toEqual({ holders: [], cutters: [], rtas: [] });
    // Kept apart, the part number stays on T40: then the diameter isn't the app's.
    const split = plan([h], tools, { existing: library(), resolutions: { [item.key]: "split" } });
    expect(split.links).toEqual({ holders: [], cutters: [], rtas: [] });
    expect(split.review.some((i) => i.kind === "app-sizes" && i.blocking && i.resolution === null)).toBe(true);
  });

  it("asks before it takes another diameter", () => {
    const tools = [tool({ diameter: 12 })];
    const open = plan([h], tools, { existing: library() });
    const item = open.review.find((i) => i.kind === "app-sizes")!;
    expect([item.blocking, item.title]).toEqual([true, "6MM 3FL: Ø 6.000 mm, 3 flutes in the app, Ø 12.000 mm, 3 flutes in Fusion"]);
    expect([open.links.cutters, open.links.rtas]).toEqual([[], []]);
    const yes = plan([h], tools, { existing: library(), resolutions: { [item.key]: "fusion" } });
    expect([yes.links.cutters.length, yes.links.rtas.length]).toEqual([1, 1]);
    const no = plan([h], tools, { existing: library(), resolutions: { [item.key]: "skip" } });
    expect([no.links.cutters.length, no.links.rtas.length, rta(no, "NEW").status]).toEqual([0, 0, "skipped"]);
  });

  it("asks which one it is when two RTAs have the same parts, like a body with two kinds of inserts", () => {
    const two = library({ waiting: [{ ...waiting, isBody: true }, { ...waiting, isBody: true, id: "r206", rtaNumber: 206, name: "Other inserts", residentToolNumber: 98 }] });
    const open = plan([h], [tool({ number: 60 })], { existing: two });
    expect(open.links.rtas).toEqual([]);
    expect(ask(open)[0].options.map((o) => o.id)).toEqual(["same:205", "same:206", "new", "skip"]);
    expect(withChoice([tool({ number: 60 })], two, "same:206").links.rtas.map((l) => l.rtaNumber)).toEqual([206]);
    expect(rta(withChoice([tool({ number: 60 })], two, "new"), "NEW")).toMatchObject({ status: "ready", rtaNumber: 60 });
    // With its number there's no question.
    expect(plan([h], [tool({ number: 98 })], { existing: two }).links.rtas.map((l) => l.rtaNumber)).toEqual([206]);
  });

  it("always asks for a body without its number: Fusion can't say which inserts it has", () => {
    const body = library({ waiting: [{ ...waiting, isBody: true }] });
    const open = plan([h], [tool({ number: 60 })], { existing: body });
    expect([open.links.rtas, ask(open).length]).toEqual([[], 1]);
    expect(plan([h], [tool()], { existing: body }).links.rtas).toHaveLength(1);
  });

  it("lets the tool with its number come first: one with just the same parts is asked about", () => {
    const p = plan([h], [tool({ guid: "A", number: 40 }), tool({ guid: "B", number: 99, bodyLength: 33 })], { existing: library() });
    expect(p.links.rtas).toEqual([]);
    expect(ask(p).flatMap((i) => i.tools.map((t) => t.guid)).sort()).toEqual(["A", "B"]);
    // The same parts twice isn't possible, so that isn't offered.
    expect(ask(p).map((i) => [i.tools[0].guid, i.options.map((o) => o.id)])).toEqual(expect.arrayContaining([["A", ["same:205", "skip"]], ["B", ["same:205", "new", "skip"]]]));
    // One question at a time about T99.
    expect(p.review.some((i) => i.kind === "slot-taken")).toBe(false);
  });

  it("asks about each of two tools that are alike when neither has its number, and links one", () => {
    const tools = [tool({ guid: "A", number: 40 }), tool({ guid: "B", number: 41 })];
    const dup = plan([h], tools, { existing: library() }).review.find((i) => i.kind === "rta-duplicate")!;
    const open = plan([h], tools, { existing: library(), resolutions: { [dup.key]: "both" } });
    expect(ask(open)).toHaveLength(2);
    const both = Object.fromEntries(ask(open).map((i) => [i.key, "same:205"]));
    const p = plan([h], tools, { existing: library(), resolutions: { [dup.key]: "both", ...both } });
    expect(p.links.rtas).toHaveLength(1);
    expect([rta(p, "A").status, rta(p, "B").status].sort()).toEqual(["blocked", "exists"]);
    const only = plan([h], tools, { existing: library(), resolutions: { [dup.key]: "keep:A" } });
    expect(only.links.rtas.map((l) => l.fusionGuid)).toEqual(["A"]);
  });

  it("asks when only the number is its own, and doesn't offer it as the same: another cutter is another RTA", () => {
    const shelf = library({ waiting: [{ ...waiting, residentToolNumber: null }], homes: new Map() });
    const open = plan([h], [tool({ number: 205, productId: "EM-6" })], { existing: shelf });
    expect(ask(open)[0].options.map((o) => o.id)).toEqual(["new", "skip"]);
    expect(ask(open)[0].detail[0]).toBe("Compared with RTA #205, Fusion has another cutter (Acmetal EM-6).");
    expect(open.review.some((i) => i.kind === "rta-number")).toBe(false);
    const added = withChoice([tool({ number: 205, productId: "EM-6" })], shelf, "new");
    expect(added.review.find((i) => i.kind === "rta-number")!.title).toBe("T205 6MM 3FL EM: T205 is also the number of RTA #205 in the app");
  });

  it("asks when it's on the number of one that's gone from Fusion: it may be that one's replacement", () => {
    const old = { rtaNumber: 50, holderKey: "holder:H1", cutterKey: "cutter:old|1", stickoutMm: 30, manufacturer: "Old", retired: false, residentToolNumber: 50, fusionToolNumber: 50 };
    const p = plan([h], [tool({ number: 50 })], { existing: library({ rtasByGuid: new Map([["GONE", old]]) }) });
    expect(p.links.rtas).toEqual([]);
    expect(ask(p)[0].options.map((o) => o.id)).toEqual(["same:205", "skip"]);
    expect(ask(p)[0].detail[1]).toMatch(/number of RTA #50, which isn't in Fusion any more/);
  });

  it("goes to the tool with its number when two in Fusion are alike, and only to one", () => {
    const tools = [tool({ guid: "A", number: 40 }), tool({ guid: "B", number: 99 })];
    const dup = plan([h], tools, { existing: library() }).review.find((i) => i.kind === "rta-duplicate")!;
    const p = plan([h], tools, { existing: library(), resolutions: { [dup.key]: "both" } });
    expect(p.links.rtas.map((l) => l.fusionGuid)).toEqual(["B"]);
    expect(rta(p, "A").status).not.toBe("exists");
  });

  it("links a holder of the same name, and the RTA in it", () => {
    const own = { key: "app-holder:1", manufacturer: "Haas", partNumber: null, description: 'er16  4" gl', gaugeLengthMm: 101.6 };
    const existing = library({ itemKeys: new Set(["holder:H-DEFAULT", "app-holder:1", "cutter:acmetal|em6"]), appHolders: [own], waiting: [{ ...waiting, holderKey: "app-holder:1" }] });
    const other = { ...DEFAULT_HOLDER, description: "Default" };
    const p = plan([other, h], [tool()], { existing });
    expect(p.links.holders.map((l) => [l.from, l.holder.key])).toEqual([["app-holder:1", "holder:H1"]]);
    expect(p.links.rtas.map((l) => l.rtaNumber)).toEqual([205]);
    expect(summarize(p)).toMatchObject({ holdersToCreate: 0, toLink: 3 });
  });

  it("goes by the part number before the name, and never makes a holder that breaks the import", () => {
    const own = { key: "app-holder:1", manufacturer: "Haas", partNumber: "P1", description: "My holder", gaugeLengthMm: 101.6 };
    const named = rawHolder({ guid: "H2", description: "My holder", productId: "P2" });
    const part = rawHolder({ guid: "H3", description: "Its name in Fusion", productId: "p1" });
    const p = plan([{ ...DEFAULT_HOLDER }, named, part], [], { existing: library({ itemKeys: new Set(["holder:H-DEFAULT", "app-holder:1"]), appHolders: [own] }) });
    expect(p.links.holders.map((l) => l.holder.key)).toEqual(["holder:H3"]);
    expect(summarize(p).holdersToCreate).toBe(1);
  });

  it("warns when another size typed in the app isn't Fusion's", () => {
    const own = { key: "app-holder:1", manufacturer: "Haas", partNumber: null, description: 'ER16 4" GL', gaugeLengthMm: 90 };
    const existing = library({ appHolders: [own], itemKeys: new Set(["holder:H-DEFAULT", "app-holder:1", "cutter:acmetal|em6"]), appCutters: new Map([["cutter:acmetal|em6", { description: "6MM 3FL", diameterMm: 6, flutes: 4, cornerRadiusMm: 0.5 }]]) });
    const p = plan([{ ...DEFAULT_HOLDER, description: "Default" }, h], [tool()], { existing });
    expect(p.review.filter((i) => i.kind === "app-sizes").map((i) => [i.title, i.blocking])).toEqual([
      ['ER16 4" GL: 90.000 mm long in the app, 101.600 mm in Fusion', false],
      ["6MM 3FL: Ø 6.000 mm, 4 flutes, R 0.500 mm in the app, Ø 6.000 mm, 3 flutes in Fusion", false],
    ]);
    expect(p.links.cutters).toHaveLength(1);
  });
});
