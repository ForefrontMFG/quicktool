import { describe, expect, it } from "vitest";
import { ROOM_LEFT } from "@/lib/changer-size";
import { describeTool, matchTool, planChangeover } from "@/lib/changeover/plan";
import { IN_AND_MEASURED, IN_BY_HAND, IN_TOUCH_OFF } from "@/lib/changeover/program-measures";
import type { DocumentTool, LibraryRta, MachineConfig, SlotState } from "@/lib/changeover/types";

// The example job: 2 custom tools, 4 prebuilt residents, 2 prebuilt RTAs above 200.

const MACHINE: MachineConfig = { pocketCount: 30, flexFirst: 2, flexLast: 20, programMeasuresUpToMm: 10, lengthMatchTolMm: 0.05 };

function docTool(o: Partial<DocumentTool> & { guid: string }): DocumentTool {
  return {
    library: "doc",
    description: o.guid,
    vendor: "Haas",
    productId: null,
    unit: "INCH",
    toolNumber: 1,
    stickoutMm: 25.4,
    assemblyGaugeLengthMm: 127,
    holder: null,
    geometry: {
      fusionType: "flat end mill",
      diameterMm: 6.35,
      flutes: 5,
      fluteLengthMm: 19.05,
      shoulderLengthMm: null,
      oalMm: 63.5,
      shankMm: 6.35,
      cornerRadiusMm: null,
      tipAngleDeg: null,
      taperAngleDeg: null,
      toolMaterial: "carbide",
      grade: null,
    },
    setups: ["OP1"],
    operations: 1,
    ...o,
  };
}

function rta(o: Partial<LibraryRta> & { id: string; rtaNumber: number }): LibraryRta {
  return {
    name: `RTA ${o.rtaNumber}`,
    stockingStatus: "PREBUILT",
    residentToolNumber: o.rtaNumber >= 21 && o.rtaNumber <= 200 ? o.rtaNumber : null,
    fusionGuid: `g${o.rtaNumber}`,
    formerFusionGuid: null,
    manufacturer: "Haas",
    partNumber: null,
    cutterDiameterMm: 6.35,
    stickoutMm: 25.4,
    holderDescription: 'ER16 4" GL',
    touchOff: "AUTO",
    supersededByRtaNumber: null,
    build: { id: `b${o.rtaNumber}`, buildSeq: 1, trusted: true, needsTouchOff: false, lengthMm: 127.1, lengthWearMm: 0.01, diameterWearMm: -0.03 },
    ...o,
  };
}

function slot(t: number, o: Partial<SlotState> = {}): SlotState {
  return {
    toolNumber: t,
    kind: t === 1 ? "PROBE" : t <= 20 ? "FLEX" : "RESIDENT",
    occupant: null,
    heldByOpenPlan: false,
    assignedAt: null,
    control: { lengthMm: 0, lengthWearMm: 0, diameterWearMm: 0, pocket: null },
    ...o,
  };
}

function machineSlots(over: Record<number, Partial<SlotState>>): SlotState[] {
  return Array.from({ length: 200 }, (_, i) => slot(i + 1, over[i + 1]));
}

describe("the holder a program has", () => {
  const seg = (heightMm: number, d = 50) => ({ heightMm, lowerDiameterMm: d, upperDiameterMm: d });
  const holder = (description: string, gaugeLengthMm: number, profile = [seg(gaugeLengthMm - 19.05, 28), seg(19.05, 63.5)]) =>
    ({ guid: "x", description, vendor: "", productId: null, unit: "MM" as const, gaugeLengthMm, profile });
  const lib = [rta({ id: "r53", rtaNumber: 53, partNumber: "PN", holderDescription: "ER16 100MM GL", holderShape: holder("", 100) })];
  const match = (h: DocumentTool["holder"], over: Partial<DocumentTool> = {}) => matchTool(docTool({ guid: "g53", productId: "PN", holder: h, ...over }), lib);

  it.each([
    ["the same one", holder("ER16 100MM GL", 100)],
    ["the same outline under another name", holder('ER16 4" GL', 100)],
    ["the same name, drawn in more detail", holder("er16 100mm gl", 100, [seg(40, 28), seg(40.95, 28), seg(19.05, 63.5)])],
    ["a copy that's a hair longer", holder("Shrink", 100.5)],
    ["none", null],
  ])("is fine when it's %s", (_what, h) => expect(match(h)).toMatchObject({ rta: { id: "r53" }, outOfDate: null }));

  it.each([
    ["longer", holder('ER16 4" GL', 101.6)],
    ["longer, with the same name", holder("ER16 100MM GL", 101.6)],
    ["fatter at the same length", holder("ER32", 100, [seg(80.95, 50), seg(19.05, 63.5)])],
  ])("makes the program's tool out of date when it's %s", (_what, h) => {
    const m = match(h);
    expect(m.rta?.id).toBe("r53");
    expect(m.outOfDate).toContain("Not the same holder");
    // Matched on the part # instead of the guid: the same.
    expect(match(h, { guid: "copy" }).outOfDate).toContain("Not the same holder");
  });
});

describe("matchTool", () => {
  const lib = [rta({ id: "r53", rtaNumber: 53, partNumber: "10-0626" })];

  it("matches on Fusion guid when diameter and stickout agree", () => {
    expect(matchTool(docTool({ guid: "g53" }), lib).rta?.id).toBe("r53");
  });

  it("flags a copy whose stickout no longer matches the library as out of date, still that RTA", () => {
    const m = matchTool(docTool({ guid: "g53", stickoutMm: 30 }), lib);
    expect(m.rta?.id).toBe("r53");
    expect(m.outOfDate).toBe(
      "Not the same as the library's RTA #53 (same Fusion tool): stickout 30.00 mm here, 25.40 mm in the library. Update it from the library in Fusion, then run Check again.",
    );
  });

  it("flags an old copy found by part #, and says which RTAs when several share the cutter", () => {
    const m = matchTool(docTool({ guid: "old-copy", productId: "10-0626", stickoutMm: 26 }), lib);
    expect(m.rta?.id).toBe("r53");
    expect(m.outOfDate).toMatch(/RTA #53 \(same part #\): stickout 26.00 mm here, 25.40 mm/);
    const two = [...lib, rta({ id: "r36", rtaNumber: 36, partNumber: "10-0626", stickoutMm: 40 })];
    const both = matchTool(docTool({ guid: "old-copy", productId: "10-0626", stickoutMm: 30 }), two);
    expect(both.rta).toBeNull();
    expect(both.outOfDate).toMatch(/Same part # as RTAs #53 \(25.40 mm\), #36 \(40.00 mm\)/);
  });

  it("doesn't take a guid match whose part # disagrees (a copy that kept another tool's guid)", () => {
    const libs = [rta({ id: "r168", rtaNumber: 168, partNumber: "77567314", manufacturer: "Acmetal" }), rta({ id: "r39", rtaNumber: 39, fusionGuid: "g39", partNumber: "77578312", manufacturer: "Acmetal" })];
    const m = matchTool(docTool({ guid: "g168", vendor: "Acmetal", productId: "77578312" }), libs);
    expect(m.rta?.id).toBe("r39");
    expect(m.outOfDate).toBeNull();
  });

  it("falls back to manufacturer + part # with the same stickout", () => {
    const m = matchTool(docTool({ guid: "other", productId: "10-0626" }), lib);
    expect(m.rta?.id).toBe("r53");
  });

  it("names the replacement for a retired RTA", () => {
    const m = matchTool(docTool({ guid: "g78" }), [rta({ id: "r78", rtaNumber: 78, stockingStatus: "RETIRED", supersededByRtaNumber: 169 })]);
    expect(m.rta).toBeNull();
    expect(m.notes[0]).toBe("Retired: RTA #78 was replaced by RTA #169. Switch the document's tool.");
  });
});

describe("a cutter that was replaced", () => {
  // T65 went from NTC to Acmetal in place: RTA #204 has the Fusion guid now, old programs carry it with the NTC.
  const old = rta({ id: "r65", rtaNumber: 65, stockingStatus: "RETIRED", residentToolNumber: null, fusionGuid: null, formerFusionGuid: "g65", manufacturer: "NTC", partNumber: "912500-X", supersededByRtaNumber: 204, build: null });
  const now = rta({ id: "r204", rtaNumber: 204, name: '1/4" 5FL F Finish', residentToolNumber: 65, fusionGuid: "g65", manufacturer: "Acmetal", partNumber: "F1", build: null });
  const lib = [old, now];
  const ntc = { guid: "g65", vendor: "NTC", productId: "912500-X", toolNumber: 65 };
  const REPLACED = /^This cutter was replaced: RTA #65 \(NTC 912500-X\) is now RTA #204 1\/4" 5FL F Finish \(Acmetal F1\), in T65\./;

  it("is never taken for the new one in an old program, which is told what replaced it", () => {
    const m = matchTool(docTool(ntc), lib);
    expect(m.rta).toBeNull();
    expect(m.outOfDate).toMatch(REPLACED);
  });

  it("puts the old program's tool in a flex slot as a job tool, not in T65", () => {
    const { lines } = planChangeover([docTool(ntc)], lib, machineSlots({}), MACHINE);
    expect(lines[0]).toMatchObject({ rtaId: null, action: "JOB_BUILD", toolNumber: 2 });
    expect(lines[0].outOfDate).toMatch(REPLACED);
  });

  it("matches the new one in a new program", () => {
    const m = matchTool(docTool({ ...ntc, vendor: "Acmetal", productId: "F1" }), lib);
    expect([m.rta?.id, m.outOfDate]).toEqual(["r204", null]);
  });

  it("says build it first while the new one hasn't been assembled, whatever length T65 has", () => {
    const { lines } = planChangeover([docTool({ ...ntc, vendor: "Acmetal", productId: "F1" })], lib, machineSlots({ 65: { control: { lengthMm: 120, lengthWearMm: 0, diameterWearMm: 0, pocket: 4 } } }), MACHINE);
    expect(lines[0]).toMatchObject({ rtaId: "r204", toolNumber: 65, action: "BUILD_TOUCH_OFF", needsBuild: true });
  });

  it("still says so when the old copy has no part #", () => {
    expect(matchTool(docTool({ ...ntc, productId: null }), lib).outOfDate).toMatch(REPLACED);
    const noPart = [{ ...old, partNumber: null }, now];
    const m = matchTool(docTool({ ...ntc, productId: null }), noPart);
    expect(m.rta).toBeNull();
    expect(m.outOfDate).toMatch(/RTA #65 \(NTC no part #\) is now RTA #204/);
  });

  it("still says so at another stickout, and for a copy with another guid", () => {
    expect(matchTool(docTool({ ...ntc, stickoutMm: 40 }), lib).outOfDate).toMatch(REPLACED);
    expect(matchTool(docTool({ ...ntc, guid: "a-copy" }), lib).outOfDate).toMatch(REPLACED);
  });

  it("isn't taken for another RTA still on the old cutter at another stickout", () => {
    const sharing = [...lib, rta({ id: "r30", rtaNumber: 30, manufacturer: "NTC", partNumber: "912500-X", stickoutMm: 60 })];
    const m = matchTool(docTool(ntc), sharing);
    expect(m.rta).toBeNull();
    expect(m.outOfDate).toMatch(REPLACED);
  });

  it("isn't taken for one at another stickout when the copy has another guid either", () => {
    // RTA #30 is on the same cutter, 6 mm shorter than the program's tool.
    const r30 = rta({ id: "r30", rtaNumber: 30, manufacturer: "NTC", partNumber: "912500-X", stickoutMm: 19.4 });
    const m = matchTool(docTool({ ...ntc, guid: "a-copy" }), [...lib, r30]);
    expect([m.rta, m.outOfDate]).toEqual([null, expect.stringMatching(REPLACED)]);
    // At neither's stickout it could be either, so it's left to the person.
    const neither = matchTool(docTool({ ...ntc, guid: "a-copy", stickoutMm: 22 }), [...lib, r30]);
    expect(neither.rta).toBeNull();
    expect(neither.outOfDate).toMatch(/#30 \(19\.40 mm\), #65 \(25\.40 mm, retired: now RTA #204 with another cutter\)/);
    // The one still in use is still itself.
    expect(matchTool(docTool({ ...ntc, guid: "a-copy", stickoutMm: 19.4 }), [...lib, r30]).rta?.id).toBe("r30");
  });

  it("matches a job tool that was kept from an old program", () => {
    const kept = rta({ id: "r210", rtaNumber: 210, fusionGuid: null, manufacturer: "NTC", partNumber: "912500-X", stickoutMm: 30 });
    expect(matchTool(docTool({ ...ntc, stickoutMm: 30 }), [...lib, kept]).rta?.id).toBe("r210");
    expect(matchTool(docTool(ntc), [...lib, kept]).rta).toBeNull();
  });

  it("doesn't turn a replaced finisher into its rougher on the same cutter and stickout", () => {
    const rougher = rta({ id: "r22", rtaNumber: 22, manufacturer: "NTC", partNumber: "912500-X" });
    const m = matchTool(docTool(ntc), [...lib, rougher]);
    expect([m.rta, m.outOfDate]).toEqual([null, expect.stringMatching(REPLACED)]);
    expect(matchTool(docTool({ ...ntc, guid: "g22", toolNumber: 22 }), [...lib, rougher]).rta?.id).toBe("r22");
  });

  it("goes by the maker too when both makers use the same part #", () => {
    const samePart = [old, { ...now, partNumber: "912500-X" }];
    expect(matchTool(docTool(ntc), samePart).rta).toBeNull();
    expect(matchTool(docTool({ ...ntc, vendor: "Acmetal" }), samePart).rta?.id).toBe("r204");
  });

  it("says to zero the old cutter's wear before the new one is built", () => {
    const { lines } = planChangeover([docTool({ ...ntc, vendor: "Acmetal", productId: "F1" })], lib, machineSlots({ 65: { control: { lengthMm: 120, lengthWearMm: 0, diameterWearMm: -0.15, pocket: 4 } } }), MACHINE);
    expect(lines[0].notes).toEqual(["Not built: build it first.", expect.stringContaining("diameter -0.150 mm): zero it")]);
  });

  it("names the latest one when it was replaced more than once, whichever cutter the program has", () => {
    const twice = [
      old,
      { ...now, stockingStatus: "RETIRED" as const, residentToolNumber: null, fusionGuid: null, formerFusionGuid: "g65", supersededByRtaNumber: 260 },
      rta({ id: "r260", rtaNumber: 260, residentToolNumber: 65, fusionGuid: "g65", manufacturer: "Halden", partNumber: "H9" }),
    ];
    expect(matchTool(docTool(ntc), twice).outOfDate).toMatch(/RTA #65 \(NTC 912500-X\) is now RTA #260 .*\(Halden H9\), in T65/);
    expect(matchTool(docTool({ ...ntc, vendor: "Acmetal", productId: "F1" }), twice).outOfDate).toMatch(/RTA #204 \(Acmetal F1\) is now RTA #260/);
    expect(matchTool(docTool({ ...ntc, vendor: "Halden", productId: "H9" }), twice).rta?.id).toBe("r260");
  });

  it("leaves a copy edited into some other cutter alone", () => {
    const m = matchTool(docTool({ ...ntc, productId: "ANOTHER", toolNumber: 5 }), lib);
    expect([m.rta, m.outOfDate]).toEqual([null, null]);
    const noPart = [{ ...old, partNumber: null }, now];
    expect(matchTool(docTool({ ...ntc, productId: "ANOTHER", toolNumber: 5 }), noPart).outOfDate).toBeNull();
  });

  it("survives retired RTAs that point at each other", () => {
    const loop = [old, { ...now, stockingStatus: "RETIRED" as const, residentToolNumber: null, supersededByRtaNumber: 65 }];
    expect(matchTool(docTool(ntc), loop).rta).toBeNull();
  });
});

describe("a cutter changed in Fusion but not replaced in the app yet", () => {
  const acmetal = docTool({ guid: "g65", vendor: "Acmetal", productId: "F1", toolNumber: 65 });

  it("says to press Replace, and doesn't use the old one", () => {
    const { lines } = planChangeover([acmetal], [rta({ id: "r65", rtaNumber: 65, manufacturer: "NTC", partNumber: "912500-X" })], machineSlots({}), MACHINE);
    expect(lines[0].rtaId).toBeNull();
    expect(lines[0].outOfDate).toMatch(/^T65 is Acmetal F1 here, but RTA #65 in the app has NTC 912500-X\. .*press Replace.*old program/);
  });

  it("doesn't use the old one either when the library has no part # for it", () => {
    const { lines } = planChangeover([acmetal], [rta({ id: "r65", rtaNumber: 65, manufacturer: "NTC", partNumber: null })], machineSlots({}), MACHINE);
    expect(lines[0].rtaId).toBeNull();
    expect(lines[0].outOfDate).toMatch(/RTA #65 in the app has NTC no part #/);
  });
});

describe("two document tools that are one RTA", () => {
  it("share its one slot and action (an old copy renumbered T10 and a new copy at T201)", () => {
    const lib = [rta({ id: "r201", rtaNumber: 201, build: null })];
    const { lines } = planChangeover(
      [docTool({ guid: "g201", toolNumber: 10 }), docTool({ guid: "g201", toolNumber: 201 })],
      lib,
      machineSlots({}),
      MACHINE,
    );
    expect(lines.map((l) => [l.tool.toolNumber, l.toolNumber, l.action])).toEqual([
      [10, lines[0].toolNumber, "BUILD_TOUCH_OFF"],
      [201, lines[0].toolNumber, "BUILD_TOUCH_OFF"],
    ]);
    expect(lines[1].notes).toContain("Same assembly as document T10: RTA #201 serves both.");
  });

});

describe("a replacement RTA in the old one's resident slot", () => {
  const lib = [
    rta({ id: "r121", rtaNumber: 121, stockingStatus: "RETIRED", residentToolNumber: null, fusionGuid: null, build: null }),
    rta({ id: "r203", rtaNumber: 203, residentToolNumber: 121, fusionGuid: "g-ball" }),
  ];

  it("keeps it at T121, never a flex slot", () => {
    const { lines } = planChangeover([docTool({ guid: "g-ball", toolNumber: 121 })], lib, machineSlots({}), MACHINE);
    expect(lines[0]).toMatchObject({ rtaId: "r203", rtaNumber: 203, toolNumber: 121 });
  });

  it("names it when a document carries an unknown T121", () => {
    const { lines } = planChangeover([docTool({ guid: "other", toolNumber: 121, productId: "X-1" })], lib, machineSlots({}), MACHINE);
    expect(lines[0].outOfDate).toMatch(/T121 is RTA #203/);
  });
});

describe("out-of-date tool numbers", () => {
  it("flags an unknown tool that carries a resident RTA's number, and plans it as a job tool", () => {
    const lib = [rta({ id: "r28", rtaNumber: 28, name: '3/8" 3FL LBS 2.1 NF' })];
    const { lines } = planChangeover([docTool({ guid: "old-ntc", toolNumber: 28, productId: "912500015-XCB" })], lib, machineSlots({}), MACHINE);
    expect(lines[0]).toMatchObject({ action: "JOB_BUILD", rtaId: null });
    expect(lines[0].outOfDate).toMatch(/^The document calls it T28, but T28 is RTA #28 3\/8" 3FL LBS 2.1 NF/);
  });

  it("doesn't flag a job tool numbered in the flex range", () => {
    const { lines } = planChangeover([docTool({ guid: "job", toolNumber: 7 })], [rta({ id: "r7", rtaNumber: 7 })], machineSlots({}), MACHINE);
    expect(lines[0].outOfDate).toBeNull();
  });
});

describe("planChangeover: 2 custom, 4 residents, 2 prebuilt above 200", () => {
  const library = [
    rta({ id: "r53", rtaNumber: 53 }),
    rta({ id: "r64", rtaNumber: 64 }),
    rta({ id: "r121", rtaNumber: 121 }),
    rta({ id: "r52", rtaNumber: 52, build: null }), // taken apart
    rta({ id: "r210", rtaNumber: 210 }), // trusted length → G10
    rta({ id: "r215", rtaNumber: 215, build: { id: "b215", buildSeq: 2, trusted: false, needsTouchOff: false, lengthMm: 140, lengthWearMm: 0, diameterWearMm: 0 } }),
  ];
  const slots = machineSlots({
    53: { occupant: { buildId: "b53", rtaId: "r53", jobTemp: false }, control: { lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0, pocket: 5 } },
    64: { occupant: { buildId: "b64", rtaId: "r64", jobTemp: false }, control: { lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0, pocket: null } },
    121: { occupant: { buildId: "b121", rtaId: "r121", jobTemp: false }, control: { lengthMm: 0, lengthWearMm: 0, diameterWearMm: 0, pocket: null } },
    2: { control: { lengthMm: 183.152, lengthWearMm: 0, diameterWearMm: 0, pocket: 28 } }, // old job tool in the carousel
    3: { control: { lengthMm: 164.219, lengthWearMm: 0, diameterWearMm: 0, pocket: 3 } },
    4: { control: { lengthMm: 80.8, lengthWearMm: 0, diameterWearMm: 0, pocket: null } }, // stale offset, not loaded
  });
  const tools = [
    docTool({ guid: "g53" }),
    docTool({ guid: "g64" }),
    docTool({ guid: "g121" }),
    docTool({ guid: "g52" }),
    docTool({ guid: "g210" }),
    docTool({ guid: "g215" }),
    docTool({ guid: "custom-a", description: "5/32 3FL EM" }),
    docTool({ guid: "custom-b", description: "1/2 6FL EM", geometry: { ...docTool({ guid: "x" }).geometry, diameterMm: 12.7 } }),
  ];
  const plan = planChangeover(tools, library, slots, MACHINE);
  const byGuid = (g: string) => plan.lines.find((l) => l.tool.guid === g)!;

  it("keeps residents in their own slots: ready, load pocket, touch off, build", () => {
    expect([byGuid("g53").toolNumber, byGuid("g53").action]).toEqual([53, "READY"]);
    expect([byGuid("g64").toolNumber, byGuid("g64").action]).toEqual([64, "LOAD_POCKET"]);
    expect([byGuid("g121").toolNumber, byGuid("g121").action]).toEqual([121, "BUILD_TOUCH_OFF"]);
    expect(byGuid("g121").notes).toContain("No offset on the control yet.");
    expect([byGuid("g52").toolNumber, byGuid("g52").action, byGuid("g52").needsBuild]).toEqual([52, "BUILD_TOUCH_OFF", true]);
  });

  it("gives guests and job tools flex slots, empty ones first", () => {
    expect([byGuid("g210").toolNumber, byGuid("g215").toolNumber, byGuid("custom-a").toolNumber, byGuid("custom-b").toolNumber]).toEqual([
      5, 6, 7, 8,
    ]);
  });

  it("measures a guest again in its new slot, trusted or not: the offset there is another tool's", () => {
    for (const g of ["g210", "g215"]) {
      expect(byGuid(g).action).toBe("BUILD_TOUCH_OFF");
      expect(byGuid(g).notes[0]).toBe("The length on the control isn't this tool's.");
    }
  });

  it("makes job builds of the custom tools, manual touch-off over 10 mm", () => {
    expect([byGuid("custom-a").action, byGuid("custom-a").manualTouchOff]).toEqual(["JOB_BUILD", false]);
    expect([byGuid("custom-b").action, byGuid("custom-b").manualTouchOff]).toEqual(["JOB_BUILD", true]);
    expect(plan.errors).toEqual([]);
  });

});

describe("flex slots", () => {
  const tools = Array.from({ length: 20 }, (_, i) => docTool({ guid: `c${i}` }));

  it("stops with a clear message when a job needs more than 19 flex slots", () => {
    const plan = planChangeover(tools, [], machineSlots({}), MACHINE);
    expect(plan.errors[0]).toMatch(/needs 20 flex slots but there are only 19/);
  });

  it("evicts the guest unused longest, never a job tool, and reuses a guest's own slot", () => {
    const busy: Record<number, Partial<SlotState>> = {};
    for (let t = 2; t <= 20; t++) busy[t] = { occupant: { buildId: `jb${t}`, rtaId: `j${t}`, jobTemp: true } };
    busy[9] = { occupant: { buildId: "b300", rtaId: "r300", jobTemp: false }, assignedAt: new Date("2026-10-01") };
    busy[12] = { occupant: { buildId: "b301", rtaId: "r301", jobTemp: false }, assignedAt: new Date("2026-09-01") };
    busy[15] = { occupant: { buildId: "b302", rtaId: "r302", jobTemp: false }, assignedAt: new Date("2026-08-01"), control: { lengthMm: 127.1, lengthWearMm: 0.01, diameterWearMm: -0.03, pocket: 7 } };
    const lib = [rta({ id: "r302", rtaNumber: 302 })];
    const plan = planChangeover([docTool({ guid: "g302" }), docTool({ guid: "new" })], lib, machineSlots(busy), MACHINE);
    // RTA 302 is already in T15 and in the carousel: ready, no eviction.
    expect(plan.lines[0]).toMatchObject({ toolNumber: 15, action: "READY" });
    // The new job tool takes T12, the guest unused longest (not T15, which this job needs).
    expect(plan.lines[1]).toMatchObject({ toolNumber: 12, evicts: { toolNumber: 12, rtaId: "r301" } });
  });

  it("warns about wear the last tool left in a flex slot that's about to be measured", () => {
    const left = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [i + 2, { control: { lengthMm: 0, lengthWearMm: 0, diameterWearMm: -0.05, pocket: null } }]));
    const lib = [
      rta({ id: "r300", rtaNumber: 300 }),
      rta({ id: "r301", rtaNumber: 301, build: { id: "b301", buildSeq: 1, trusted: false, needsTouchOff: true, lengthMm: 120, lengthWearMm: 0, diameterWearMm: 0 } }),
    ];
    const [job, known, guest] = planChangeover([docTool({ guid: "new", productId: "" }), docTool({ guid: "g300" }), docTool({ guid: "g301" })], lib, machineSlots(left), MACHINE).lines;
    const note = "The control still has wear from before (length 0.000, diameter -0.050 mm): zero it.";
    expect([job.action, known.action, guest.action]).toEqual(["JOB_BUILD", "BUILD_TOUCH_OFF", "BUILD_TOUCH_OFF"]);
    expect(job.notes).toContain(note);
    expect(guest.notes).toContain(note);
    expect(known.notes).toContain(note);
  });

  it("suggests taking tools out when the carousel is full, old job tools first", () => {
    const full: Record<number, Partial<SlotState>> = {};
    for (let t = 21; t <= 51; t++) full[t] = { occupant: { buildId: `b${t}`, rtaId: `r${t}`, jobTemp: false }, control: { lengthMm: 120, lengthWearMm: 0, diameterWearMm: 0, pocket: t - 20 } };
    full[51] = { control: { lengthMm: 120, lengthWearMm: 0, diameterWearMm: 0, pocket: "SPINDLE" } };
    const plan = planChangeover([docTool({ guid: "a" }), docTool({ guid: "b" })], [], machineSlots(full), MACHINE);
    expect(plan.removals).toEqual([
      { toolNumber: 51, reason: "An old job tool, not in the library." },
      { toolNumber: 21, reason: "Not used by this job." },
    ]);
  });

  describe("large tools", () => {
    // T21 to T48 in pockets 1 to 28, so two pockets and the spindle are free.
    const inIt = (t: number, pocket: number): [number, Partial<SlotState>] => [t, { occupant: { buildId: `b${t}`, rtaId: `r${t}`, jobTemp: false }, control: { lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0, pocket } }];
    const slots = (n: number) => machineSlots(Object.fromEntries(Array.from({ length: n }, (_, i) => inIt(i + 21, i + 1))));
    const lib = (over: Record<number, Partial<LibraryRta>>) => Array.from({ length: 80 }, (_, i) => rta({ ...over[i + 21], id: `r${i + 21}`, rtaNumber: i + 21 }));
    const removed = (tools: string[], n: number, over: Record<number, Partial<LibraryRta>>) => planChangeover(tools.map((guid) => docTool({ guid })), lib(over), slots(n), MACHINE);
    const LARGE = { changerSize: "LARGE" as const };

    it("needs its own pocket and one on each side", () => {
      expect(removed(["g90"], 28, {}).removals).toEqual([]);
      // With 28 in, two pockets and the spindle are free: that isn't three pockets in a row.
      expect(removed(["g90"], 27, { 90: LARGE }).removals).toEqual([]);
      expect(removed(["g90"], 28, { 90: LARGE }).removals.map((r) => r.toolNumber)).toEqual([21]);
      expect(removed(["g90"], 30, { 90: LARGE }).removals.map((r) => r.toolNumber)).toEqual([21, 22, 23]);
      expect(removed(["g90"], 30, { 90: { changerSize: "HEAVY" } }).removals).toEqual([]);
    });

    it("keeps the pockets beside one that's staying in", () => {
      expect(removed(["g25", "g90"], 27, { 25: LARGE }).removals).toEqual([]);
      // T25 is in pocket 5: T24 and T26 are the ones in its way.
      expect(removed(["g25", "g90"], 28, { 25: LARGE }).removals.map((r) => r.toolNumber)).toEqual([24]);
      expect(removed(["g25", "g90"], 29, { 25: LARGE }).removals.map((r) => r.toolNumber)).toEqual([24, 26]);
      // In the job twice, it's still one tool.
      expect(removed(["g25", "g25", "g90"], 28, { 25: LARGE }).removals.map((r) => r.toolNumber)).toEqual([24]);
    });

    it("gives three places back when a large one goes, and says to clear its mark", () => {
      expect(removed(["g90", "g91", "g92"], 29, { 21: LARGE }).removals).toEqual([{ toolNumber: 21, reason: "Not used by this job. Clear the Large mark on its pocket." }]);
      expect(removed(["g90", "g91"], 30, { 21: { changerSize: "HEAVY" } }).removals).toEqual([{ toolNumber: 21, reason: "Not used by this job. Clear the Heavy mark on its pocket." }]);
    });

    it("takes out a crowded one this job doesn't use before anything else", () => {
      expect(removed(["g90"], 30, { 40: LARGE }).removals.map((r) => r.toolNumber)).toEqual([40]);
    });

    it("goes by the cutter for a job tool the library doesn't have, and notes that room is left", () => {
      const wide = (mm: number) => { const t = docTool({ guid: "new" }); return { ...t, geometry: { ...t.geometry, diameterMm: mm } }; };
      const run = (mm: number) => planChangeover([wide(mm)], lib({}), slots(28), MACHINE);
      expect([run(76).removals.map((r) => r.toolNumber), run(76).lines[0].notes.filter((n) => n === ROOM_LEFT)]).toEqual([[21], [ROOM_LEFT]]);
      expect([run(63).removals, run(63).lines[0].notes.filter((n) => n === ROOM_LEFT)]).toEqual([[], []]);
    });

    it("goes by what's in the pocket when a changeover gave its number away", () => {
      // 28 in, T21 is physically a large one: three places come back when it goes.
      const run = (largeIn: boolean) => planChangeover([docTool({ guid: "g90" })], lib({}), slots(28).map((s) => (s.toolNumber === 21 ? { ...s, largeIn } : s)), MACHINE).removals;
      expect(run(true).map((r) => r.toolNumber)).toEqual([21]);
      expect(run(false)).toEqual([]);
    });

    it("says so on the large ones when they can't all fit", () => {
      const all = Array.from({ length: 11 }, (_, i) => i + 60);
      const { lines } = removed(all.map((n) => `g${n}`), 0, Object.fromEntries(all.map((n) => [n, LARGE])));
      expect(lines.every((l) => l.notes.some((n) => n.includes("may not be room")))).toBe(true);
      const ten = removed(all.slice(1).map((n) => `g${n}`), 0, Object.fromEntries(all.map((n) => [n, LARGE])));
      expect(ten.lines.some((l) => l.notes.some((n) => n.includes("may not be room")))).toBe(false);
    });
  });
});

describe("describeTool", () => {
  it("names a job tool left unnamed in Fusion by size and type", () => {
    const t = docTool({ guid: "j1", description: "" });
    expect(describeTool({ ...t, geometry: { ...t.geometry, diameterMm: 1.905, flutes: 3 } })).toBe('.075" 3FL flat end mill');
    expect(describeTool({ ...t, unit: "MM", geometry: { ...t.geometry, fusionType: "drill", diameterMm: 2, flutes: 2 } })).toBe("2MM drill");
    expect(describeTool(docTool({ guid: "j2", description: "1/4 3FL job tool" }))).toBe("1/4 3FL job tool");
  });
});

describe("a build in its slot whose length the control may not have", () => {
  const ctl = (lengthMm: number, pocket: SlotState["control"] extends infer C ? (C extends { pocket: infer P } ? P : never) : never = 5) => ({
    lengthMm,
    lengthWearMm: 0,
    diameterWearMm: 0,
    pocket,
  });
  /** The wear `build()` below carries, as the control would hold it. */
  const worn = (c: ReturnType<typeof ctl>) => ({ ...c, lengthWearMm: 0.02, diameterWearMm: -0.01 });
  const build = (o: Partial<NonNullable<LibraryRta["build"]>> = {}) => ({
    id: "b1",
    buildSeq: 2,
    trusted: true,
    needsTouchOff: false,
    lengthMm: 127.1,
    lengthWearMm: 0.02,
    diameterWearMm: -0.01,
    ...o,
  });
  const plan = (rtaNumber: number, b: LibraryRta["build"], control: SlotState["control"], extra: Partial<SlotState> = {}, id = "g") =>
    planChangeover(
      [docTool({ guid: `g${rtaNumber}` })],
      [rta({ id: id + rtaNumber, rtaNumber, build: b, residentToolNumber: rtaNumber === 1 || rtaNumber > 20 ? rtaNumber : null })],
      machineSlots({ [rtaNumber]: { occupant: { buildId: b?.id ?? "x", rtaId: id + rtaNumber, jobTemp: false }, control, ...extra } }),
      MACHINE,
    ).lines[0];

  it("sends a rebuilt resident with the old length on the control to touch-off, not READY", () => {
    const l = plan(53, build({ needsTouchOff: true }), ctl(140.3), { wentInSinceBuilt: true });
    expect([l.action, l.toolNumber]).toEqual(["BUILD_TOUCH_OFF", 53]);
    expect(l.notes).toEqual(["The length on the control may not be this build's.", IN_AND_MEASURED]);
    expect(l.manualTouchOff).toBe(false);
  });

  it("doesn't say it's in the machine when the one in there went in before this one was built: that one has to come out", () => {
    const l = plan(53, build({ needsTouchOff: true }), ctl(140.3));
    expect(l.notes).toEqual(["The length on the control may not be this build's.", "The T53 in the machine went in before this one was built: swap it if it's the old one."]);
    // On the shelf there's nothing to swap.
    expect(plan(53, build({ needsTouchOff: true }), ctl(140.3, null)).notes).toHaveLength(1);
    // Touched off since it was built, it's in: only its length on the control is gone.
    expect(plan(53, build(), ctl(0)).notes).toEqual(["No offset on the control yet.", IN_AND_MEASURED]);
  });

  it("asks for a touch-off by hand when the reader has the tool in the machine as checked: the program won't measure it", () => {
    const l = plan(53, build({ needsTouchOff: true }), ctl(140.3), { checked: true, wentInSinceBuilt: true });
    expect([l.manualTouchOff, l.notes]).toEqual([true, ["Needs a touch-off: the length on the control may not be this build's.", IN_TOUCH_OFF]]);
    // On the shelf too, if it's still marked.
    expect(plan(53, build({ needsTouchOff: true }), ctl(140.3, null), { checked: true }).manualTouchOff).toBe(true);
    // Ready is ready: its length is its own.
    expect(plan(53, build(), ctl(127.1), { checked: true })).toMatchObject({ action: "READY", manualTouchOff: false, notes: [] });
  });

  describe("a tool the program doesn't measure", () => {
    const big = (control: SlotState["control"], extra: Partial<SlotState> = {}, b = build()) =>
      planChangeover(
        [docTool({ guid: "g179", geometry: { ...docTool({ guid: "x" }).geometry, fusionType: "slot mill", diameterMm: 40 } })],
        [rta({ id: "g179", rtaNumber: 179, cutterDiameterMm: 40, build: b })],
        machineSlots({ 179: { occupant: { buildId: "b", rtaId: "g179", jobTemp: false }, control, ...extra } }),
        MACHINE,
      ).lines[0];
    const occupied = (b: LibraryRta["build"]) => ({ occupant: { buildId: b!.id, rtaId: "g179", jobTemp: false } });

    it("is by hand whatever the RTA says, and keeps its touch-off notes", () => {
      const b = build();
      expect(big(ctl(0, null), occupied(b), b)).toMatchObject({ action: "BUILD_TOUCH_OFF", manualTouchOff: true, notes: ["No offset on the control: touch it off."] });
      expect(big(ctl(127.1, null), occupied(b), b)).toMatchObject({ action: "LOAD_POCKET", manualTouchOff: true });
    });

    it("is ready in the machine only while the reader doesn't say it was released since", () => {
      const b = build();
      for (const checked of [true, null, undefined]) expect(big(ctl(127.1), { ...occupied(b), checked }, b)).toMatchObject({ action: "READY", notes: [] });
      expect(big(ctl(127.1), { ...occupied(b), checked: false }, b)).toMatchObject({ action: "READY", notes: [IN_BY_HAND] });
      // One it measures is just ready.
      expect(plan(53, build(), ctl(127.1), { checked: false }).notes).toEqual([]);
    });
  });

  it("does so even when the old length is the same as the stored one, and for an untrusted build", () => {
    expect(plan(53, build({ needsTouchOff: true }), ctl(127.1)).action).toBe("BUILD_TOUCH_OFF");
    expect(plan(53, build({ needsTouchOff: true, trusted: false }), ctl(127.1)).action).toBe("BUILD_TOUCH_OFF");
  });

  it("touches off a rebuilt guest in a flex slot too", () => {
    expect(plan(7, build({ needsTouchOff: true }), ctl(140.3)).action).toBe("BUILD_TOUCH_OFF");
  });

  it("keeps an imported, untrusted resident that has a length on the control READY", () => {
    const l = plan(53, build({ trusted: false, lengthMm: 138.9998 }), ctl(140.3));
    expect(l.action).toBe("READY");
    expect(plan(53, build({ trusted: false, lengthMm: 138.9998 }), ctl(140.3, null)).action).toBe("LOAD_POCKET");
  });

  it("touches off a guest left by a cancelled plan with another tool's length", () => {
    const l = plan(7, build(), ctl(183.152));
    expect(l).toMatchObject({ action: "BUILD_TOUCH_OFF", toolNumber: 7 });
    expect(l.notes).toEqual(["The control's length isn't this build's stored length."]);
  });

  it("touches off a guest whose offset is zeroed or missing: no length on the control means nothing to compare, in a flex slot too", () => {
    for (const control of [ctl(0), ctl(0, null), null]) {
      const l = plan(7, build(), control);
      expect([l.action, l.notes]).toEqual(["BUILD_TOUCH_OFF", ["No offset on the control yet."]]);
    }
  });

  it("touches off for the smallest difference past tolerance", () => {
    expect(plan(7, build(), ctl(0.001)).action).toBe("BUILD_TOUCH_OFF");
    expect(plan(7, build(), ctl(127.1 - 0.0501)).action).toBe("BUILD_TOUCH_OFF");
  });

  it("is READY or LOAD_POCKET when the control is within tolerance, and not at the edge past it", () => {
    expect(plan(7, build(), worn(ctl(127.1 + 0.05))).action).toBe("READY");
    expect(plan(7, build(), worn(ctl(127.1 - 0.04, null))).action).toBe("LOAD_POCKET");
    expect(plan(7, build(), worn(ctl(127.1 + 0.06))).action).toBe("BUILD_TOUCH_OFF");
  });

  describe("wear on the control", () => {
    it("doesn't stop a tool with its own length from being READY: wear is often tuned at the control", () => {
      expect(plan(7, build(), { ...ctl(127.1), lengthWearMm: 0.0204, diameterWearMm: -0.0096 }).action).toBe("READY");
      expect(plan(7, build(), { ...ctl(127.1), lengthWearMm: 0.05, diameterWearMm: -0.01 }).action).toBe("READY");
    });

    it("leaves residents and untrusted builds alone", () => {
      expect(plan(53, build(), ctl(127.1)).action).toBe("READY");
      expect(plan(7, build({ trusted: false }), ctl(127.1)).action).toBe("READY");
    });

    it("tells a rebuilt tool to zero wear the control still has, with the real values", () => {
      const l = plan(53, build({ needsTouchOff: true }), { ...ctl(140.3), lengthWearMm: -0.2, diameterWearMm: 0 }, { wentInSinceBuilt: true });
      expect(l.notes).toEqual([
        "The length on the control may not be this build's.",
        IN_AND_MEASURED,
        "The control still has wear from before (length -0.200, diameter 0.000 mm): zero it.",
      ]);
      expect(plan(53, build({ needsTouchOff: true }), { ...ctl(140.3), diameterWearMm: 0.034 }).notes[2]).toContain("length 0.000, diameter 0.034 mm");
    });

    it("adds no wear note when the control's wear is zero", () => {
      expect(plan(53, build({ needsTouchOff: true }), ctl(140.3)).notes.join()).not.toContain("wear");
    });
  });

  it("touches off a resident whose control length isn't the stored one", () => {
    const l = plan(53, build(), ctl(140.3));
    expect(l.action).toBe("BUILD_TOUCH_OFF");
    expect(l.notes).toEqual(["The control's length isn't this build's stored length.", IN_AND_MEASURED]);
  });

  it("keeps the no-offset note for a resident with nothing on the control", () => {
    const l = plan(53, build(), ctl(0, null));
    expect([l.action, l.notes]).toEqual(["BUILD_TOUCH_OFF", ["No offset on the control yet."]]);
  });
});

describe("the probe isn't managed", () => {
  const probeTool = (toolNumber = 1, guid = "gP") =>
    docTool({ guid, toolNumber, description: "OMP-40", geometry: { ...docTool({ guid: "x" }).geometry, fusionType: "probe" } });
  const probe = rta({
    id: "rP",
    rtaNumber: 1,
    fusionGuid: "gP",
    residentToolNumber: 1,
    build: { id: "bP", buildSeq: 1, trusted: true, needsTouchOff: true, lengthMm: 146.6, lengthWearMm: 0, diameterWearMm: 0 },
  });
  const t1 = (lengthMm: number, pocket: number | null) =>
    machineSlots({ 1: { occupant: { buildId: "bP", rtaId: "rP", jobTemp: false }, control: { lengthMm, lengthWearMm: 0, diameterWearMm: 0, pocket } } });

  it("gets no line, whatever the control or the library says about it", () => {
    for (const slots of [t1(138.277, 21), t1(0, 21), t1(0, null)]) {
      const r = planChangeover([probeTool(), docTool({ guid: "new", toolNumber: 3 })], [probe], slots, MACHINE);
      expect(r.lines.map((l) => [l.tool.guid, l.toolNumber])).toEqual([["new", 2]]);
      expect(r.removals).toEqual([]);
      expect(r.errors).toEqual([]);
    }
  });

  it("is ignored the same way when the library doesn't know it", () => {
    expect(planChangeover([probeTool(1, "other")], [], t1(138.277, 21), MACHINE)).toEqual({ lines: [], removals: [], errors: [] });
  });

  it("isn't taken out to make room when the carousel is full", () => {
    const full = machineSlots(
      Object.fromEntries([1, ...Array.from({ length: 30 }, (_, i) => i + 21)].map((t, i) => [t, { control: { lengthMm: 100, lengthWearMm: 0, diameterWearMm: 0, pocket: i === 30 ? ("SPINDLE" as const) : i + 1 } }])),
    );
    const r = planChangeover([docTool({ guid: "new", toolNumber: 3 })], [probe], full, MACHINE);
    expect(r.removals).toHaveLength(1);
    expect(r.removals[0].toolNumber).not.toBe(1);
  });

  it("stops the plan when the document has it on another number: the machine would probe with that tool", () => {
    const r = planChangeover([probeTool(16)], [probe], t1(138.277, 21), MACHINE);
    expect(r.lines).toEqual([]);
    expect(r.errors).toEqual(["The probe is T16 in the document, but it's T1 in the machine. Change it back in Fusion and run Check again."]);
  });

  it("never lends its assembly to a cutter with the same Fusion guid", () => {
    const r = planChangeover([docTool({ guid: "gP", toolNumber: 1 })], [probe], t1(138.277, 21), MACHINE);
    expect(r.lines[0]).toMatchObject({ rtaId: null, toolNumber: 2, action: "JOB_BUILD" });
  });
});

describe("two document tools on one RTA", () => {
  const cut = (guid: string, diameterMm: number, fusionType = "slot mill") => docTool({ guid, geometry: { ...docTool({ guid: "x" }).geometry, fusionType, diameterMm } });
  const lib = (diameterMm: number, needsTouchOff = false) => [
    rta({ id: "r53", rtaNumber: 53, residentToolNumber: 53, fusionGuid: "a", cutterDiameterMm: diameterMm, manufacturer: "Haas", partNumber: "P1", build: { id: "b53", buildSeq: 1, trusted: true, needsTouchOff, lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0 } }),
  ];
  const slot = (o: Partial<SlotState>) =>
    machineSlots({ 53: { occupant: { buildId: "b53", rtaId: "r53", jobTemp: false }, control: { lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0, pocket: 5 }, ...o } });

  it("say the same thing", () => {
    const big = planChangeover([cut("a", 40), cut("a", 40)], lib(40), slot({ checked: false }), MACHINE).lines;
    expect(big.map((l) => [l.rtaId, l.action, l.notes.includes(IN_BY_HAND)])).toEqual([["r53", "READY", true], ["r53", "READY", true]]);
    const small = planChangeover([cut("a", 6), cut("a", 6)], lib(6, true), slot({ wentInSinceBuilt: true }), MACHINE).lines;
    expect(small.map((l) => [l.manualTouchOff, l.notes.includes(IN_AND_MEASURED)])).toEqual([[false, true], [false, true]]);
    // By hand only because it's marked as checked: that goes for both.
    const marked = planChangeover([cut("a", 6), cut("a", 6)], lib(6, true), slot({ wentInSinceBuilt: true, checked: true }), MACHINE).lines;
    expect(marked.map((l) => [l.manualTouchOff, l.notes.includes(IN_TOUCH_OFF)])).toEqual([[true, true], [true, true]]);
  });

  it("are both touched off by hand when the program can't measure one of them", () => {
    for (const tools of [[cut("a", 12, "ball end mill"), cut("a", 12)], [cut("a", 12), cut("a", 12, "ball end mill")]]) {
      const lines = planChangeover(tools, lib(12), slot({ checked: false }), MACHINE).lines;
      expect(lines.map((l) => [l.rtaId, l.manualTouchOff, l.notes.includes(IN_BY_HAND)])).toEqual([["r53", true, true], ["r53", true, true]]);
    }
  });
});

describe("a guest that goes to a new flex slot", () => {
  const lib = (b: Partial<NonNullable<LibraryRta["build"]>>) => [
    rta({ id: "r210", rtaNumber: 210, build: { id: "b210", buildSeq: 1, trusted: true, needsTouchOff: false, lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0, ...b } }),
  ];
  const planFor = (b: Partial<NonNullable<LibraryRta["build"]>>) => planChangeover([docTool({ guid: "g210" })], lib(b), machineSlots({}), MACHINE).lines[0];

  it("is measured there, even with a trusted length", () => {
    expect(planFor({}).action).toBe("BUILD_TOUCH_OFF");
  });

  it("touches off a guest that needs its touch-off, even with a trusted length, going to a new slot", () => {
    const l = planFor({ needsTouchOff: true });
    expect([l.action, l.toolNumber]).toEqual(["BUILD_TOUCH_OFF", 2]);
    expect(l.notes).toEqual(["The length on the control isn't this tool's."]);
  });

  it("still touches off an untrusted guest or one with no length", () => {
    expect(planFor({ trusted: false }).action).toBe("BUILD_TOUCH_OFF");
    expect(planFor({ lengthMm: null }).action).toBe("BUILD_TOUCH_OFF");
  });
});

describe("the take-out list", () => {
  const MACH: MachineConfig = { ...MACHINE, pocketCount: 3 };
  const ctl = (pocket: SlotState["control"] extends infer C ? (C extends { pocket: infer P } ? P : never) : never, lengthMm = 127.1) => ({
    lengthMm,
    lengthWearMm: 0,
    diameterWearMm: 0,
    pocket,
  });
  const occupied = (t: number, pocket: number, rtaId: string) => ({ occupant: { buildId: `b${t}`, rtaId, jobTemp: false }, control: ctl(pocket) });
  const guestRta = (n: number, b: Partial<NonNullable<LibraryRta["build"]>> = {}) =>
    rta({ id: `r${n}`, rtaNumber: n, build: { id: `b${n}`, buildSeq: 1, trusted: true, needsTouchOff: false, lengthMm: 127.1, lengthWearMm: 0, diameterWearMm: 0, ...b } });

  it("doesn't list this job's own tool as reused, or count it as incoming, whatever its action", () => {
    // 4 pockets (3 + the spindle). T53 is this job's tool, in the carousel but flagged for a touch-off; T64 and T65 hold other tools; T66 empty.
    const slots = machineSlots({
      53: occupied(53, 1, "r53"),
      64: { control: ctl(2) },
      65: { control: ctl(3) },
    });
    const own = planChangeover([docTool({ guid: "g53" })], [guestRta(53, { needsTouchOff: true })], slots, MACH);
    expect(own.lines[0]).toMatchObject({ toolNumber: 53, action: "BUILD_TOUCH_OFF" });
    expect(own.removals).toEqual([]);
  });

  it("lists a guest whose length isn't its own in its flex slot as reused: only a READY line (or a resident's own slot) is the job's own", () => {
    const slots = machineSlots({
      7: { occupant: { buildId: "b210", rtaId: "r210", jobTemp: false }, control: ctl(1, 183.152) },
      64: { control: ctl(2) },
      65: { control: ctl(3) },
    });
    const l = planChangeover([docTool({ guid: "g210" })], [guestRta(210)], slots, MACH);
    expect(l.lines[0]).toMatchObject({ toolNumber: 7, action: "BUILD_TOUCH_OFF" });
    expect(l.removals).toEqual([{ toolNumber: 7, reason: "Its slot is reused by this job." }]);
  });

  it("doesn't list a READY guest in its own flex slot, or count it as incoming", () => {
    const slots = machineSlots({
      7: { occupant: { buildId: "b210", rtaId: "r210", jobTemp: false }, control: ctl(1) },
      64: { control: ctl(2) },
      65: { control: ctl(3) },
    });
    const l = planChangeover([docTool({ guid: "g210" })], [guestRta(210)], slots, MACH);
    expect(l.lines[0]).toMatchObject({ toolNumber: 7, action: "READY" });
    expect(l.removals).toEqual([]);
  });

  it("lists a guest that needs a touch-off in its own flex slot as reused", () => {
    const slots = machineSlots({ 7: { occupant: { buildId: "b210", rtaId: "r210", jobTemp: false }, control: ctl(1) } });
    const l = planChangeover([docTool({ guid: "g210" })], [guestRta(210, { needsTouchOff: true })], slots, MACH);
    expect(l.lines[0]).toMatchObject({ toolNumber: 7, action: "BUILD_TOUCH_OFF" });
    expect(l.removals).toEqual([{ toolNumber: 7, reason: "Its slot is reused by this job." }]);
  });

  it("still lists an old tool left in the only free slot the job takes as reused", () => {
    const busy: Record<number, Partial<SlotState>> = { 2: { control: ctl(1, 183.152) } };
    for (let t = 3; t <= 20; t++) busy[t] = { occupant: { buildId: `jb${t}`, rtaId: `j${t}`, jobTemp: true } };
    const { removals } = planChangeover([docTool({ guid: "job-a" })], [], machineSlots(busy), MACH);
    expect(removals).toEqual([{ toolNumber: 2, reason: "Its slot is reused by this job." }]);
  });

  it("does list a guest evicted from a slot the job takes over, as before", () => {
    const busy: Record<number, Partial<SlotState>> = {};
    for (let t = 2; t <= 20; t++) busy[t] = { occupant: { buildId: `jb${t}`, rtaId: `j${t}`, jobTemp: true } };
    busy[12] = { occupant: { buildId: "b301", rtaId: "r301", jobTemp: false }, assignedAt: new Date("2026-09-01"), control: ctl(1) };
    const { removals } = planChangeover([docTool({ guid: "new" })], [], machineSlots(busy), MACH);
    expect(removals).toEqual([{ toolNumber: 12, reason: "Its slot is reused by this job." }]);
  });

  it("counts a tool that isn't yet in the carousel as incoming, so a full carousel still asks for a take-out", () => {
    const slots = machineSlots({ 53: { occupant: { buildId: "b53", rtaId: "r53", jobTemp: false }, control: ctl(null) }, 64: { control: ctl(1) }, 65: { control: ctl(2) }, 66: { control: ctl(3) }, 67: { control: ctl("SPINDLE") } });
    const { removals } = planChangeover([docTool({ guid: "g53" })], [guestRta(53)], slots, MACH);
    expect(removals).toHaveLength(1);
    expect(removals[0].reason).toBe("An old job tool, not in the library.");
  });
});

describe("a body with inserts", () => {
  const body = { partNumber: "EX-0001", bodyId: "c118", stickoutMm: 44.45, cutterDiameterMm: 50.8 };
  const aluminum = rta({ id: "r197", rtaNumber: 197, ...body });
  const stainless = rta({ id: "r190", rtaNumber: 190, ...body, build: null });
  const octo = (guid: string, over: object = {}) => docTool({ guid, productId: "EX-0001", stickoutMm: 44.45, geometry: { ...docTool({ guid }).geometry, diameterMm: 50.8 }, ...over });

  it("is matched by the library's own tool, and never on its part #: the other inserts have the same one", () => {
    expect(matchTool(octo("g197"), [aluminum]).rta?.id).toBe("r197");
    expect(matchTool(octo("g190"), [aluminum, stainless]).rta?.id).toBe("r190");
    for (const lib of [[aluminum], [aluminum, stainless], [aluminum, { ...stainless, stockingStatus: "RETIRED" as const }]]) {
      const m = matchTool(octo("another"), lib);
      expect(m.rta).toBeNull();
      expect(m.outOfDate).toContain("which inserts");
    }
    expect(matchTool(octo("another", { stickoutMm: 60 }), [aluminum]).rta).toBeNull();
    // A solid cutter still is.
    expect(matchTool(octo("another"), [{ ...aluminum, bodyId: null }]).rta?.id).toBe("r197");
  });

  it("says when a job needs it twice, or when it's in another built tool", () => {
    const both = planChangeover([octo("g197"), octo("g190")], [aluminum, stainless], machineSlots({}), MACHINE);
    for (const l of both.lines) expect(l.notes.join()).toContain("It takes two bodies");
    const one = planChangeover([octo("g190")], [aluminum, stainless], machineSlots({}), MACHINE);
    expect(one.lines[0].notes.join()).toContain("RTA #197 is built on the same body");
    const built = planChangeover([octo("g197")], [aluminum, stainless], machineSlots({}), MACHINE);
    expect(built.lines[0].notes.join()).not.toContain("same body");
  });
});

describe("a job checked again after its changeover was cancelled", () => {
  const json = (stickout: number, description = "7/32 Drill") => ({ type: "drill", unit: "inches", description, geometry: { DC: 0.28125, LB: stickout } });
  const drill = (o: Partial<DocumentTool> = {}) => docTool({ guid: "drill", toolNumber: 2, source: json(3), ...o });
  const had = (o: object = {}) => ({ fusionGuid: "drill", toolJson: json(3), startedAt: new Date("2026-12-19T19:05:00Z"), inMachine: true, lengthMm: null, lengthChanged: false, ...o });
  const inPocket = (pocket: number | null, lengthMm = 183.152, diameterWearMm = 0) => ({ lengthMm, lengthWearMm: 0, diameterWearMm, pocket });
  const run = (tools: DocumentTool[], over: Record<number, Partial<SlotState>>, machine = MACHINE) => planChangeover(tools, [], machineSlots(over), machine);

  it("keeps a loaded job tool's number, and doesn't build it again or take it out", () => {
    const r = run([drill()], { 2: { control: inPocket(6), jobTool: had() } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, action: "JOB_BUILD", needsBuild: false, doneLengthMm: null });
    expect(r.lines[0].notes).toEqual(["Already in as T2 for this job.", IN_AND_MEASURED]);
    // Marked as checked, the program takes the length as it is.
    const marked = run([drill()], { 2: { control: inPocket(6), jobTool: had(), checked: true } }).lines[0];
    expect([marked.manualTouchOff, marked.notes]).toEqual([true, ["Already in as T2 for this job. Touch it off: the app can't tell that it has been since it went in.", IN_TOUCH_OFF]]);
    // Maybe not this tool any more: someone has to look, so it isn't "in".
    for (const maybe of [{ released: true }, { lengthChanged: true }]) {
      expect(run([drill()], { 2: { control: inPocket(6), jobTool: had(maybe) } }).lines[0].notes).toEqual([expect.stringContaining("make sure it's this tool.")]);
    }
    expect(r.removals).toEqual([]);
  });

  it("says to make sure it's this tool when its length changed after the cancel", () => {
    const r = run([drill()], { 2: { control: inPocket(6, 150), jobTool: had({ lengthChanged: true }) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: false, doneLengthMm: null });
    expect(r.lines[0].notes[0]).toContain("make sure it's this tool");
  });

  it("without that history it's an unknown tool: another number, as before", () => {
    const r = run([drill()], { 2: { control: inPocket(6) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 3, needsBuild: true });
  });

  it("keeps the number of one the person says is in, as touched off", () => {
    const r = run([drill()], { 2: { control: inPocket(6, 178.2), jobTool: had({ lengthMm: 178.2, confirmed: true }) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: false, doneLengthMm: 178.2 });
    expect(r.lines[0].notes).toEqual(["Already in and touched off as T2 for this job: 178.20 mm.", "You confirmed it's in the machine."]);
    expect(r.removals).toEqual([]);
    const unread = run([drill()], { 2: { control: inPocket(6, 178.2), jobTool: had({ confirmed: true }) } });
    expect(unread.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: false, doneLengthMm: null });
    expect(unread.lines[0].notes).toEqual([expect.stringContaining("isn't being read"), IN_AND_MEASURED]); // no new record of their word
  });

  it("gives the number to the copy they ticked when the document has two the same", () => {
    const r = run([drill({ toolNumber: 9 }), drill({ toolNumber: 2 })], { 2: { control: inPocket(6, 178.2), jobTool: had({ lengthMm: 178.2, confirmed: true }) } });
    expect(r.lines.map((l) => [l.tool.toolNumber, l.toolNumber === 2, l.needsBuild])).toEqual(expect.arrayContaining([[2, true, false], [9, false, true]]));
  });

  it("builds it again, without their word on it, when it was changed in Fusion since", () => {
    const r = run([drill({ source: json(3.5) })], { 2: { control: inPocket(6, 178.2), jobTool: had({ lengthMm: 178.2, confirmed: true }) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: true });
    expect(r.lines[0].notes).not.toContain("You confirmed it's in the machine.");
  });

  it("has nothing left to do for one that was touched off", () => {
    const r = run([drill()], { 2: { control: inPocket(6, 178.2), jobTool: had({ lengthMm: 178.2 }) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: false, doneLengthMm: 178.2 });
    expect(r.lines[0].notes).toEqual(["Already in and touched off as T2 for this job: 178.20 mm."]);
  });

  it("still says so when there's wear on it: a touch-off leaves the last tool's diameter wear", () => {
    const r = run([drill()], { 2: { control: inPocket(6, 178.2, -0.15), jobTool: had({ lengthMm: 178.2 }) } });
    expect(r.lines[0].notes[1]).toBe("The control has wear for it (length 0.000, diameter -0.150 mm): zero it unless you set it for this job.");
  });

  it("finds it where it is now when its number changed along the way", () => {
    const earlier = { startedAt: new Date("2026-12-19T19:05:00Z") };
    const later = { startedAt: new Date("2026-12-19T19:22:00Z") };
    const t = (two: object, three: object) =>
      run([drill({ toolNumber: 3 })], { 2: { control: inPocket(null), jobTool: had(two) }, 3: { control: inPocket(6), jobTool: had(three) } }).lines[0].toolNumber;
    expect(t({ ...earlier, inMachine: false }, later)).toBe(3);
    expect(t({ ...earlier, inMachine: true }, { ...later, inMachine: false })).toBe(2);
    expect(t({ ...earlier, inMachine: false }, { ...later, inMachine: false })).toBe(3);
  });

  it("keeps the number but builds it again when it was changed in Fusion", () => {
    const r = run([drill({ source: json(3.5) })], { 2: { control: inPocket(6), jobTool: had({ lengthMm: 178.2 }) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: true, doneLengthMm: null });
    expect(r.lines[0].notes[0]).toContain("take T2 out and build it again");
    expect(r.removals).toEqual([{ toolNumber: 2, reason: "Its slot is reused by this job." }]);
  });

  it("keeps the number and takes the old tool out when it was never loaded", () => {
    const r = run([drill()], { 2: { control: inPocket(6, 183.152, -0.05), jobTool: had({ inMachine: false }) } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 2, needsBuild: true });
    expect(r.lines[0].notes).toEqual(["T2's old tool is in the carousel: take it out.", expect.stringContaining("zero it")]);
    expect(r.removals).toHaveLength(1);
  });

  it("gives a new job tool another number, whatever the order in the document", () => {
    const added = docTool({ guid: "new", toolNumber: 2, source: json(1, "New") });
    for (const tools of [[added, drill()], [drill(), added]]) {
      const r = run(tools, { 2: { control: inPocket(null, 0), jobTool: had({ inMachine: false }) } });
      expect(r.lines.map((l) => [l.tool.guid, l.toolNumber]).sort()).toEqual([["drill", 2], ["new", 3]]);
    }
  });

  it("tells two copies of one library tool apart", () => {
    const long = drill({ toolNumber: 5, source: json(4) });
    const r = run([long, drill()], { 2: { control: inPocket(6), jobTool: had() }, 5: { control: inPocket(7), jobTool: had({ toolJson: json(4) }) } });
    expect(r.lines.map((l) => [l.toolNumber, l.needsBuild])).toEqual([[5, false], [2, false]]);
  });

  it("never takes a number another open plan holds", () => {
    const r = run([drill()], { 2: { control: inPocket(6), jobTool: had(), heldByOpenPlan: true } });
    expect(r.lines[0]).toMatchObject({ toolNumber: 3, needsBuild: true });
  });

  it("takes out the job tool the program doesn't use any more when pockets run short", () => {
    const r = run([docTool({ guid: "other", source: json(1) })], { 2: { control: inPocket(6), jobTool: had() } }, { ...MACHINE, pocketCount: 0 });
    expect(r.lines[0].toolNumber).toBe(3);
    expect(r.removals.map((x) => x.toolNumber)).toEqual([2]);
  });
});
