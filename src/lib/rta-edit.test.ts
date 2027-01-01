import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { tx, loadPlan } = vi.hoisted(() => ({
  loadPlan: vi.fn(),
  tx: {
    componentItem: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), aggregate: vi.fn(), count: vi.fn() },
    binAssignment: { findFirst: vi.fn(), create: vi.fn() },
    bodySeat: { findMany: vi.fn() },
    rtaInsert: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
    rtaExtension: { createMany: vi.fn(), deleteMany: vi.fn() },
    rtaDefinition: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    rtaBuild: { create: vi.fn(), update: vi.fn() },
    toolSlot: { findFirst: vi.fn(), update: vi.fn() },
    slotEvent: { create: vi.fn() },
    toolRack: { findFirst: vi.fn(), create: vi.fn() },
    changeoverLine: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    changeoverPlan: { updateMany: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ db: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));
vi.mock("@/lib/import/load", () => ({ loadPlan }));

import { editRta, fusionSays, type RtaEdit } from "@/lib/rta-edit";

const dec = (n: number) => ({ toNumber: () => n });
const SEEN = "2026-12-15T10:00:00.000Z";
const GAUGE: Record<string, number> = { h1: 60, h2: 90 };

// One RTA: T45, built, in its slot, 50 mm out of a 60 mm holder.
let rta: Record<string, unknown>;
const setRta = (over: object = {}) => {
  rta = {
    id: "r45",
    rtaNumber: 45,
    updatedAt: new Date(SEEN),
    stockingStatus: "PREBUILT",
    residentToolNumber: 45,
    holderId: "h1",
    colletId: null,
    cutterId: "c1",
    cutter: { kind: "CUTTER" },
    stickoutMm: dec(50),
    nominalGaugeLengthMm: dec(110),
    lbsMm: null,
    variant: null,
    touchOff: "AUTO",
    extensions: [],
    inserts: [],
    cuttingData: [],
    builds: [{ id: "b1", buildSeq: 1, status: "BUILT", slots: [{ id: "s45", toolNumber: 45 }] }],
    ...over,
  };
};
const edit = (over: Partial<RtaEdit> = {}): RtaEdit => ({
  seen: SEEN,
  name: "Drill",
  materials: [],
  holderId: "h1",
  stickoutMm: 50,
  extensions: [],
  touchOff: "AUTO",
  kept: { how: "slot", toolNumber: 45 },
  home: null,
  ...over,
});

/** What the RTA's own row was given. */
const saved = () => Object.assign({}, ...tx.rtaDefinition.update.mock.calls.map(([a]) => a.data));
const slotWrites = () => tx.toolSlot.update.mock.calls.map(([a]) => [a.where.id, a.data.rtaBuildId]);
const events = () => tx.slotEvent.create.mock.calls.map(([a]) => [a.data.type, a.data.slotId]);
let openPlan: object | null;
let takenBy: object | null;
let slots: Record<number, { id: string; rtaBuildId: string | null; rtaBuild: object | null }>;

beforeEach(() => {
  vi.resetAllMocks();
  setRta();
  openPlan = null;
  takenBy = null;
  slots = { 45: { id: "s45", rtaBuildId: "b1", rtaBuild: { rtaDefinitionId: "r45" } }, 46: { id: "s46", rtaBuildId: null, rtaBuild: null } };
  tx.rtaDefinition.findUnique.mockImplementation(async (a) => ("id" in a.where ? (a.where.id === "r45" ? rta : null) : null));
  tx.rtaDefinition.findUniqueOrThrow.mockImplementation(async () => rta);
  tx.rtaDefinition.update.mockImplementation(async (a) => {
    rta = { ...rta, ...a.data };
    for (const k of ["stickoutMm", "nominalGaugeLengthMm"]) if (typeof rta[k] === "number") rta[k] = dec(rta[k] as number);
    return rta;
  });
  tx.rtaDefinition.findFirst.mockImplementation(async (a) => ("residentToolNumber" in a.where ? takenBy : null));
  tx.componentItem.findUnique.mockImplementation(async (a) =>
    GAUGE[a.where.id] ? { kind: "HOLDER", status: "ACTIVE", geometry: { gaugeLengthMm: GAUGE[a.where.id], segments: [] } } : { kind: "INSERT", status: "ACTIVE" },
  );
  tx.componentItem.count.mockImplementation(async (a) => a.where.id.in.length);
  tx.rtaInsert.findMany.mockResolvedValue([]);
  tx.changeoverLine.findFirst.mockImplementation(async (a) => ("OR" in a.where ? openPlan : null));
  tx.changeoverLine.findMany.mockResolvedValue([]);
  tx.toolSlot.findFirst.mockImplementation(async (a) => {
    if (a.where.kind === "FLEX" || a.where.id) {
      const build = a.where.kind === "FLEX" ? "b1" : null;
      return Object.entries(slots).map(([t, x]) => ({ ...x, t: Number(t) })).find((x) => x.t <= 20 && x.rtaBuildId === build && (!a.where.id || x.id === a.where.id)) ?? null;
    }
    const s = slots[a.where.toolNumber];
    return s && ("rtaBuildId" in a.where ? s.rtaBuildId === a.where.rtaBuildId : true) ? s : null;
  });
  tx.toolSlot.update.mockImplementation(async (a) => {
    const s = Object.values(slots).find((x) => x.id === a.where.id)!;
    s.rtaBuildId = a.data.rtaBuildId;
  });
  // What the taken-apart build looks like to the next "mark built".
  tx.rtaBuild.update.mockImplementation(async (a) => {
    if (a.data.status) rta = { ...rta, builds: [{ ...(rta.builds as object[])[0], status: a.data.status }] };
  });
  tx.rtaBuild.create.mockResolvedValue({ id: "b2" });
});

it("keeps a material ticked while it has feeds and speeds for it", async () => {
  setRta({ cuttingData: [{ material: "Stainless", removedAt: null }, { material: "Non-Ferrous", removedAt: new Date(SEEN) }, { material: null, removedAt: null }] });
  expect(await editRta("r45", edit({ materials: ["Ferrous"] }))).toMatchObject({ ok: false, error: expect.stringContaining("feeds and speeds for Stainless.") });
  expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
  expect(await editRta("r45", edit({ materials: ["Stainless"] }))).toEqual({ ok: true });
});

it("marks it large or heavy, clears that, and leaves it alone for a page that doesn't know about it", async () => {
  await editRta("r45", edit({ changerSize: "LARGE" }));
  expect(saved()).toMatchObject({ changerSize: "LARGE" });
  expect(tx.rtaBuild.update).not.toHaveBeenCalled();
  tx.rtaDefinition.update.mockClear();
  await editRta("r45", edit({ changerSize: null }));
  expect(saved()).toMatchObject({ changerSize: null });
  tx.rtaDefinition.update.mockClear();
  await editRta("r45", edit());
  expect(saved()).not.toHaveProperty("changerSize");
});

it("saves the words without touching the length, the build or the slot", async () => {
  expect(await editRta("r45", edit({ name: "Drill, stainless", materials: ["Stainless", "Ferrous"], touchOff: "MANUAL", collet: { type: "SEALED", sizeMm: 6.35 } }))).toEqual({ ok: true });
  expect(saved()).toMatchObject({ name: "Drill, stainless", materials: ["Ferrous", "Stainless"], touchOff: "MANUAL", colletType: "SEALED", colletSizeMm: 6.35, residentToolNumber: 45, stockingStatus: "PREBUILT" });
  expect(saved()).not.toHaveProperty("nominalGaugeLengthMm");
  expect(tx.rtaBuild.update).not.toHaveBeenCalled();
  expect(tx.toolSlot.update).not.toHaveBeenCalled();
});

describe("another length", () => {
  it.each([
    ["stickout", { stickoutMm: 55.5 }, 115.5],
    ["holder", { holderId: "h2" }, 140],
    ["holder and stickout", { holderId: "h2", stickoutMm: 40 }, 130],
  ])("with another %s the tool is a new build that waits for a touch-off in its own T#", async (_what, over, gauge) => {
    expect(await editRta("r45", edit(over))).toEqual({ ok: true });
    expect(saved()).toMatchObject({ nominalGaugeLengthMm: gauge });
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: expect.objectContaining({ status: "TORN_DOWN" }) });
    expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({ buildSeq: 2, lengthTrusted: false, needsTouchOff: true, measureSource: "NOMINAL" });
    expect(tx.rtaBuild.create.mock.calls[0][0].data.measuredLengthMm.toNumber()).toBe(gauge);
    expect(slotWrites()).toEqual([["s45", null], ["s45", "b2"]]);
  });

  it("only changes the recipe when it isn't built", async () => {
    setRta({ builds: [] });
    expect(await editRta("r45", edit({ stickoutMm: 55 }))).toEqual({ ok: true });
    expect(saved()).toMatchObject({ stickoutMm: 55, nominalGaugeLengthMm: 115 });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("isn't one when the stickout only differs by rounding", async () => {
    expect(await editRta("r45", edit({ stickoutMm: 50.0003 }))).toEqual({ ok: true });
    expect(saved()).not.toHaveProperty("stickoutMm");
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("is refused when another RTA is that tool already", async () => {
    tx.rtaDefinition.findFirst.mockImplementation(async (a) => ("holderId" in a.where ? { rtaNumber: 12, name: "Twin", stockingStatus: "PREBUILT" } : null));
    expect(await editRta("r45", edit({ stickoutMm: 55 }))).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("#12 Twin") });
    expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
  });

  it("has no nominal length with a holder that has no gauge length", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ kind: "HOLDER", status: "ACTIVE", geometry: null });
    await editRta("r45", edit({ holderId: "h9" }));
    expect(saved()).toMatchObject({ holderId: "h9", nominalGaugeLengthMm: null });
  });
});

describe("another T number", () => {
  it("moves the build, which waits for a touch-off there", async () => {
    expect(await editRta("r45", edit({ kept: { how: "slot", toolNumber: 46 } }))).toEqual({ ok: true });
    expect(saved()).toMatchObject({ residentToolNumber: 46 });
    expect(events()).toEqual([["RELEASE", "s45"], ["ASSIGN", "s46"]]);
    expect(slotWrites()).toEqual([["s45", null], ["s46", "b1"]]);
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { needsTouchOff: true } });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("with another stickout puts the new build in the new slot", async () => {
    await editRta("r45", edit({ stickoutMm: 55, kept: { how: "slot", toolNumber: 46 } }));
    expect(slotWrites()).toEqual([["s45", null], ["s46", "b2"]]);
  });

  it.each([
    ["another RTA lives there", () => (takenBy = { rtaNumber: 46, name: "Tap" }), 46, "#46 Tap"],
    ["another tool is in it", () => (slots[46] = { id: "s46", rtaBuildId: "bx", rtaBuild: { rtaDefinitionId: "rx" } }), 46, "another tool"],
    ["the machine has no such slot", () => {}, 47, "T21 to T200"],
  ])("is refused when %s", async (_why, given, toolNumber, message) => {
    given();
    expect(await editRta("r45", edit({ kept: { how: "slot", toolNumber } }))).toMatchObject({ ok: false, status: 409, error: expect.stringContaining(message) });
    expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
  });

  it.each([
    ["shelf" as const, "PREBUILT"],
    ["on-demand" as const, "BUILD_ON_DEMAND"],
  ])("is given up for %s: the build keeps its length and leaves the slot", async (how, stockingStatus) => {
    expect(await editRta("r45", edit({ kept: { how } }))).toEqual({ ok: true });
    expect(saved()).toMatchObject({ stockingStatus, residentToolNumber: null });
    expect(slotWrites()).toEqual([["s45", null]]);
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
  });

  it("takes a guest out of its flex slot", async () => {
    setRta({ stockingStatus: "BUILD_ON_DEMAND", residentToolNumber: null, builds: [{ id: "b1", buildSeq: 1, status: "BUILT", slots: [{ id: "s10", toolNumber: 10 }] }] });
    slots = { 10: { id: "s10", rtaBuildId: "b1", rtaBuild: { rtaDefinitionId: "r45" } }, 46: slots[46] };
    expect(await editRta("r45", edit({ kept: { how: "slot", toolNumber: 46 } }))).toEqual({ ok: true });
    expect(slotWrites()).toEqual([["s10", null], ["s46", "b1"]]);
    expect(saved()).toMatchObject({ stockingStatus: "PREBUILT", residentToolNumber: 46 });
  });
});

it("puts a guest whose stickout changed back in its flex slot, waiting for a touch-off", async () => {
  setRta({ stockingStatus: "BUILD_ON_DEMAND", residentToolNumber: null, builds: [{ id: "b1", buildSeq: 1, status: "BUILT", slots: [{ id: "s10", toolNumber: 10 }] }] });
  slots = { 10: { id: "s10", rtaBuildId: "b1", rtaBuild: { rtaDefinitionId: "r45" } } };
  expect(await editRta("r45", edit({ stickoutMm: 55, kept: { how: "on-demand" } }))).toEqual({ ok: true });
  expect(slotWrites()).toEqual([["s10", null], ["s10", "b2"]]);
  expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({ needsTouchOff: true, lengthTrusted: false });
});

describe("an open changeover", () => {
  beforeEach(() => void (openPlan = { plan: { title: "Bracket" } }));
  it.each([
    ["stickout", { stickoutMm: 55 }],
    ["holder", { holderId: "h2" }],
    ["T number", { kept: { how: "slot" as const, toolNumber: 46 } }],
    ["shelf", { kept: { how: "shelf" as const } }],
    ["touch-off", { touchOff: "MANUAL" as const }],
  ])("holds the %s", async (_what, over) => {
    expect(await editRta("r45", edit(over))).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("Bracket") });
    expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
  });
  it("doesn't hold the description", async () => {
    expect(await editRta("r45", edit({ name: "Other" }))).toEqual({ ok: true });
  });
});

describe("what can't be edited", () => {
  it.each([
    ["the probe", { residentToolNumber: 1 }, {}],
    ["a retired tool", { stockingStatus: "RETIRED", residentToolNumber: null }, {}],
    ["a tool that changed since the page was opened", { updatedAt: new Date("2026-12-15T10:00:01Z") }, {}],
    ["where a job tool is kept", { stockingStatus: "JOB_TEMP", residentToolNumber: null }, {}],
  ])("%s", async (_what, is, over) => {
    setRta(is);
    expect(await editRta("r45", edit(over))).toMatchObject({ ok: false, status: 409 });
    expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
  });
  it("one that isn't there", async () => expect(await editRta("nope", edit())).toMatchObject({ status: 404 }));
  it("but a job tool stays one when the rest is saved", async () => {
    setRta({ stockingStatus: "JOB_TEMP", residentToolNumber: null, builds: [] });
    expect(await editRta("r45", edit({ kept: undefined, name: "Job drill" }))).toEqual({ ok: true });
    expect(saved()).toMatchObject({ name: "Job drill", stockingStatus: "JOB_TEMP", residentToolNumber: null });
  });
});

describe("what it's built with", () => {
  const ext = (stickoutMm: number) => [{ extensionId: "e1", stickoutMm }];

  it.each([
    ["an extension", () => ({ extensions: ext(30) })],
    ["no extension any more", () => (setRta({ extensions: [{ extensionId: "e1", stickoutMm: dec(30) }] }), {})],
    ["an extension that sticks out further", () => (setRta({ extensions: [{ extensionId: "e1", stickoutMm: dec(30) }] }), { extensions: ext(35) })],
  ])("%s on a built tool: asks if the tool itself changed, and then starts a new build", async (_what, given) => {
    const over = given();
    expect(await editRta("r45", edit(over))).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("itself was changed") });
    expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
    expect(await editRta("r45", edit({ ...over, toolChanged: true }))).toEqual({ ok: true });
    expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({ lengthTrusted: false, needsTouchOff: true });
    expect(slotWrites()).toEqual([["s45", null], ["s45", "b2"]]);
  });
  it("waits for an open changeover when the tool itself changed, not when the record was wrong", async () => {
    openPlan = { plan: { title: "Bracket" } };
    expect(await editRta("r45", edit({ extensions: ext(30), toolChanged: true }))).toMatchObject({ ok: false, error: expect.stringContaining("Bracket") });
    expect(await editRta("r45", edit({ extensions: ext(30), toolChanged: false }))).toEqual({ ok: true });
  });
  it("doesn't ask when the parts are the same, or it isn't built", async () => {
    setRta({ extensions: [{ extensionId: "e1", stickoutMm: dec(30) }] });
    expect(await editRta("r45", edit({ extensions: ext(30) }))).toEqual({ ok: true });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
    setRta({ builds: [] });
    expect(await editRta("r45", edit({ extensions: ext(30) }))).toEqual({ ok: true });
  });

  it("records an extension that was always there without moving the length", async () => {
    expect(await editRta("r45", edit({ extensions: ext(30), toolChanged: false }))).toEqual({ ok: true });
    expect(tx.rtaExtension.createMany).toHaveBeenCalledWith({ data: [{ rtaDefinitionId: "r45", sequence: 1, extensionId: "e1", stickoutMm: 30 }] });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });
  it("measures the extension against the new stickout, not the old one", async () => {
    expect(await editRta("r45", edit({ stickoutMm: 80, extensions: ext(60) }))).toEqual({ ok: true });
    expect(await editRta("r45", edit({ stickoutMm: 60, extensions: ext(60) }))).toMatchObject({ ok: false, error: expect.stringContaining("60.000 mm") });
  });

  describe("inserts", () => {
    beforeEach(() => {
      setRta({ cutter: { kind: "BODY" }, builds: [] });
      tx.bodySeat.findMany.mockResolvedValue([{ seat: "Center" }, { seat: "Outer" }]);
      tx.componentItem.findUnique.mockImplementation(async (a) =>
        a.where.id === "h1" ? { kind: "HOLDER", status: "ACTIVE", geometry: null } : { kind: a.where.id === "drill" ? "CUTTER" : "INSERT", status: a.where.id === "gone" ? "RETIRED" : "ACTIVE" },
      );
    });
    const pick = (seat: string, existingId: string) => ({ seat, existingId });

    it("are one kind for each seat", async () => {
      expect(await editRta("r45", edit({ inserts: [pick("Center", "a"), pick("Outer", "b")] }))).toEqual({ ok: true });
      expect(tx.rtaInsert.createMany).toHaveBeenCalledWith({ data: [{ rtaDefinitionId: "r45", seat: "Center", insertId: "a" }, { rtaDefinitionId: "r45", seat: "Outer", insertId: "b" }] });
    });
    it("can be new to the library, with the next CT # and that bin", async () => {
      tx.bodySeat.findMany.mockResolvedValue([{ seat: "" }]);
      tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 152, formerCuttingToolNumber: 118 } });
      tx.componentItem.create.mockResolvedValue({ id: "new1" });
      const insert = { description: "Inserts", manufacturer: "Haas", partNumber: "SS-1", grade: null, workMaterial: null };
      expect(await editRta("r45", edit({ inserts: [{ seat: "", insert }] }))).toEqual({ ok: true });
      expect(tx.componentItem.create.mock.calls[0][0].data.cuttingToolNumber).toBe(153);
      expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: 153, itemId: "new1" }) });
    });
    it.each([
      ["a seat is left open", [pick("Center", "a")]],
      ["the body has no such seat", [pick("Center", "a"), pick("", "b")]],
      ["they aren't stocked", [pick("Center", "a"), pick("Outer", "gone")]],
      ["it isn't an insert", [pick("Center", "a"), pick("Outer", "drill")]],
    ])("are refused when %s", async (_why, inserts) => {
      expect(await editRta("r45", edit({ inserts }))).toMatchObject({ ok: false, status: 409 });
      expect(tx.rtaInsert.deleteMany).not.toHaveBeenCalled();
    });
    it("can stay when they aren't stocked any more but it has them already", async () => {
      tx.rtaInsert.findMany.mockResolvedValue([{ insertId: "gone" }]);
      expect(await editRta("r45", edit({ inserts: [pick("Center", "gone"), pick("Outer", "b")] }))).toEqual({ ok: true });
    });
    it("that went into a built tool start a new build", async () => {
      setRta({ cutter: { kind: "BODY" }, inserts: [{ seat: "Center", insertId: "a" }, { seat: "Outer", insertId: "b" }] });
      const inserts = [pick("Center", "a"), pick("Outer", "c")];
      expect(await editRta("r45", edit({ inserts: [pick("Center", "a"), pick("Outer", "b")] }))).toEqual({ ok: true });
      expect(await editRta("r45", edit({ inserts }))).toMatchObject({ ok: false, error: expect.stringContaining("itself was changed") });
      expect(tx.rtaBuild.create).not.toHaveBeenCalled();
      expect(await editRta("r45", edit({ inserts, toolChanged: true }))).toEqual({ ok: true });
      expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({ lengthTrusted: false, needsTouchOff: true });
    });
    it("are refused on a solid cutter", async () => {
      setRta({ builds: [] });
      expect(await editRta("r45", edit({ inserts: [pick("Center", "a"), pick("Outer", "b")] }))).toMatchObject({ ok: false });
    });
  });
});

describe("its home position", () => {
  it("adds a rack the first time and refuses a place that's taken", async () => {
    tx.toolRack.create.mockResolvedValue({ id: "k1", name: "Cart" });
    expect(await editRta("r45", edit({ home: { rack: "Cart", position: 4 } }))).toEqual({ ok: true });
    expect(saved()).toMatchObject({ rackId: "k1", rackPosition: 4 });
    tx.toolRack.findFirst.mockResolvedValue({ id: "k1", name: "Cart" });
    tx.rtaDefinition.findFirst.mockImplementation(async (a) => ("rackId" in a.where ? { rtaNumber: 7, name: "Tap" } : null));
    expect(await editRta("r45", edit({ home: { rack: "cart", position: 4 } }))).toMatchObject({ ok: false, error: expect.stringContaining("#7 Tap") });
  });
});

describe("what Fusion says", () => {
  const own = { rtaNumber: 45, fusionGuid: "g", stickoutMm: dec(50), residentToolNumber: 45, holder: { importKey: "holder:a" } };
  const plan = (r: object = {}, replacements: object[] = []) =>
    loadPlan.mockResolvedValue({ plan: { rtas: [{ fusionGuid: "g", stickoutMm: 50, holderKey: "holder:a", fusionToolNumber: 45, ...r }], replacements, holders: [{ key: "holder:b", description: "ER16 short" }] } });

  it("is nothing when they agree, or it isn't in Fusion", async () => {
    plan();
    expect(await fusionSays(own)).toBeNull();
    expect(await fusionSays({ ...own, fusionGuid: "other" })).toBeNull();
    expect(await fusionSays({ ...own, fusionGuid: null })).toBeNull();
  });
  it("names what differs", async () => {
    plan({ stickoutMm: 55, holderKey: "holder:b", fusionToolNumber: 46 });
    tx.componentItem.findUnique.mockResolvedValue(null);
    expect(await fusionSays(own)).toEqual({ stickoutMm: 55, holder: { name: "ER16 short" }, toolNumber: 46 });
  });
  it("leaves another cutter to Replace cutter, and a reading that can't be used alone", async () => {
    plan({ stickoutMm: 55 }, [{ rtaNumber: 45 }]);
    expect(await fusionSays(own)).toBeNull();
    vi.spyOn(console, "error").mockImplementation(() => {});
    loadPlan.mockRejectedValue(new Error("no file"));
    expect(await fusionSays(own)).toBeNull();
  });
});
