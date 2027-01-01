import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { tx, mockTransaction } = vi.hoisted(() => ({
  tx: {
    rtaDefinition: { findUnique: vi.fn(), findFirst: vi.fn(), aggregate: vi.fn(), update: vi.fn(), create: vi.fn() },
    rtaBuild: { update: vi.fn() },
    toolSlot: { update: vi.fn() },
    slotEvent: { create: vi.fn() },
    changeoverLine: { findFirst: vi.fn() },
    componentItem: { findUnique: vi.fn(), findFirst: vi.fn(), aggregate: vi.fn(), update: vi.fn(), create: vi.fn() },
    binAssignment: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  },
  mockTransaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { $transaction: mockTransaction } }));

import { smallBin } from "@/lib/small-bins";
import type { ImportPlan } from "@/lib/import/types";
import { replaceCutter, type OldCutterChoice } from "./replace";

const seen = { cutterKey: "cutter:acmetal|f1", holderKey: "holder:H", stickoutMm: 30 };

function importPlan(problem: string | null = null, guid = "g65", purpose: string | null = null): ImportPlan {
  const rta = { name: "New name", purpose, lbsMm: null, fusionName: null, holderKey: "holder:H", stickoutMm: 30, variant: null, nominalGaugeLengthMm: 130, touchOff: "AUTO", fusionGuid: guid, fusionToolNumber: 65, nameDoubts: [] };
  const cutter = { key: "cutter:acmetal|f1", manufacturer: "Acmetal", partNumber: "F1", description: "New", nativeUnit: "INCH", geometry: {}, status: "ACTIVE" };
  return { replacements: [{ rtaNumber: 65, oldGuid: "g65", rta, cutter, holder: { key: "holder:H", description: "Holder", manufacturer: "Haas", partNumber: null }, problem }], holders: [], cutters: [], rtas: [], review: [] } as unknown as ImportPlan;
}

const oldRta = (over: object = {}, cutter: object = {}) => ({
  id: "r65",
  rtaNumber: 65,
  name: "Old name",
  stockingStatus: "PREBUILT",
  residentToolNumber: 65,
  fusionGuid: "g65",
  fusionToolNumber: 65,
  colletType: "SEALED",
  materials: ["Ferrous"],
  cuttingData: [{ material: "Stainless", removedAt: null }],
  extensions: [],
  rackId: null,
  rackPosition: null,
  cutterId: "c44",
  cutter: { id: "c44", kind: "CUTTER", description: "Old cutter", cuttingToolNumber: 44, status: "ACTIVE", manufacturer: "NTC", partNumber: "PN", fusionGuid: null, binAssignments: [{ binNumber: 44 }], supersedes: [], cutterOf: [{ id: "r65", rtaNumber: 65 }], ...cutter },
  holder: { description: "Holder" },
  builds: [{ id: "b65", slots: [{ id: "s65" }] }],
  ...over,
});

let old: ReturnType<typeof oldRta>;
let twin: object | null;
let inLibrary: object | null;
let holderInLibrary: object | null;

beforeEach(() => {
  vi.resetAllMocks();
  old = oldRta();
  twin = null;
  inLibrary = null;
  holderInLibrary = { id: "h1" };
  mockTransaction.mockImplementation((work: (t: typeof tx) => unknown) => work(tx));
  tx.rtaDefinition.findUnique.mockImplementation(async ({ where }: { where: { signature?: string } }) => (where.signature ? twin : old));
  tx.rtaDefinition.findFirst.mockResolvedValue(null);
  tx.rtaDefinition.aggregate.mockResolvedValue({ _max: { rtaNumber: 203 } });
  tx.rtaDefinition.create.mockResolvedValue({ id: "r204" });
  tx.changeoverLine.findFirst.mockResolvedValue(null);
  tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 152 } });
  tx.componentItem.create.mockResolvedValue({ id: "c153" });
  tx.componentItem.findUnique.mockImplementation(async ({ where }: { where: { importKey?: string } }) => (where.importKey === "holder:H" ? holderInLibrary : inLibrary));
  // takeBinIn: the new cutter by id, then who's in the bin, then (at the end) the new cutter's bin.
  tx.componentItem.findFirst.mockImplementation(async ({ where }: { where: { id?: string } }) =>
    where.id ? { id: where.id, cuttingToolNumber: 153, status: "ACTIVE", supersededBy: null, supersedes: [], binAssignments: [{ id: "b153", binNumber: 153 }] } : null,
  );
  tx.binAssignment.findFirst.mockImplementation(async ({ where }: { where: { binNumber?: number } }) => (where.binNumber ? { item: old.cutter } : { binNumber: 44 }));
});

const go = (oldCutter: OldCutterChoice = "hand-over", plan = importPlan(), s = seen) => replaceCutter("r65", plan, { seen: s, oldCutter });
const wroteNothing = () => {
  for (const write of [tx.rtaDefinition.update, tx.rtaDefinition.create, tx.rtaBuild.update, tx.toolSlot.update, tx.componentItem.update, tx.binAssignment.updateMany]) expect(write).not.toHaveBeenCalled();
};
const statusOf = (id: string) => tx.componentItem.update.mock.calls.map(([a]) => a).filter((a) => a.where.id === id).map((a) => a.data.status);

describe("replaceCutter", () => {
  it("retires the old RTA and gives its T# to a new one with the next RTA # and CT #", async () => {
    expect(await go()).toEqual({ ok: true, rtaId: "r204", rtaNumber: 204, cuttingToolNumber: 153, bin: 44 });
    expect(tx.rtaDefinition.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ rtaNumber: 204, name: "New name", cutterId: "c153", holderId: "h1", residentToolNumber: 65, fusionGuid: "g65", stockingStatus: "PREBUILT" }),
    });
    expect(tx.rtaDefinition.update.mock.calls.map(([a]) => a.data)).toEqual([
      expect.objectContaining({ stockingStatus: "RETIRED", residentToolNumber: null, fusionGuid: null, formerFusionGuid: "g65" }),
      { supersededById: "r204" },
    ]);
  });

  it.each([
    [null, ["Ferrous", "Stainless"]],
    ["F Finish", ["Ferrous", "Stainless"]],
    ["NF Finish", ["Non-Ferrous"]],
  ])("is for the same materials as the old one, unless %s says otherwise", async (purpose, materials) => {
    await go("hand-over", importPlan(null, "g65", purpose));
    expect(tx.rtaDefinition.create.mock.calls[0][0].data.materials).toEqual(materials);
  });

  it("makes it Large when only the new cutter is over 2.5\", and otherwise keeps the old mark", async () => {
    const mark = async (oldMm: number, newMm: number, changerSize: string | null) => {
      const plan = importPlan();
      Object.assign(plan.replacements[0].cutter.geometry, { diameterMm: newMm });
      old = oldRta({ changerSize }, { geometry: { diameterMm: oldMm } });
      tx.rtaDefinition.create.mockClear();
      await go("keep", plan);
      return tx.rtaDefinition.create.mock.calls[0][0].data.changerSize;
    };
    expect([await mark(50, 76, "HEAVY"), await mark(50, 50, "HEAVY"), await mark(200, 200, null)]).toEqual(["LARGE", "HEAVY", null]);
  });

  it("takes the old build apart and empties its slot, so its length is never the new one's", async () => {
    await go();
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b65" }, data: expect.objectContaining({ status: "TORN_DOWN" }) });
    expect(tx.toolSlot.update).toHaveBeenCalledWith({ where: { id: "s65" }, data: { rtaBuildId: null, assignedAt: null } });
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).not.toHaveProperty("builds");
  });

  it("leaves the old guid where it is when Fusion's tool was added again with another one", async () => {
    await go("hand-over", importPlan(null, "g-new"));
    expect(tx.rtaDefinition.update.mock.calls[0][0].data).not.toHaveProperty("formerFusionGuid");
    expect(tx.rtaDefinition.create.mock.calls[0][0].data.fusionGuid).toBe("g-new");
  });

  it.each([
    ["hand-over", "RETIRED"],
    ["use-up", "PHASING_OUT"],
  ] as const)("%s makes the old cutter %s", async (choice, status) => {
    expect((await go(choice)).ok).toBe(true);
    expect(statusOf("c44")).toEqual([status]);
  });

  it("doesn't give a small bin to a new cutter that's too big for it", async () => {
    const plan = importPlan();
    const geometry = { ...plan.replacements[0].cutter.geometry, diameterMm: 9.525, shankMm: 9.525, oalMm: 63.5 };
    const big = { ...plan, replacements: plan.replacements.map((r) => ({ ...r, cutter: { ...r.cutter, geometry } })) };
    old = oldRta({}, { binAssignments: [{ binNumber: smallBin(3) }] });
    for (const choice of ["hand-over", "use-up"] as const) expect(await go(choice, big)).toMatchObject({ ok: false, status: 409 });
    wroteNothing();
    expect((await go("retire", big)).ok).toBe(true);
  });

  it("keep leaves the old cutter and its bin alone", async () => {
    expect((await go("keep")).ok).toBe(true);
    expect(statusOf("c44")).toEqual([]);
    expect(tx.binAssignment.updateMany).not.toHaveBeenCalled();
  });

  it("uses the cutter that's already in the library, in its own bin", async () => {
    inLibrary = { id: "c36", cuttingToolNumber: 36, status: "ACTIVE", supersededBy: null };
    expect(await go("retire")).toMatchObject({ ok: true, cuttingToolNumber: 36 });
    expect(tx.componentItem.create).not.toHaveBeenCalled();
    expect(statusOf("c44")).toEqual(["RETIRED"]);
  });

  it("won't retire a cutter another RTA still uses", async () => {
    old = oldRta({}, { cutterOf: [{ id: "r65", rtaNumber: 65 }, { id: "r30", rtaNumber: 30 }] });
    for (const choice of ["hand-over", "use-up", "retire"] as const) expect(await go(choice)).toMatchObject({ ok: false, status: 409 });
    wroteNothing();
    expect((await go("keep")).ok).toBe(true);
  });

  it.each([
    ["another cutter", { ...seen, cutterKey: "cutter:acmetal|f2" }],
    ["another holder", { ...seen, holderKey: "holder:X" }],
    ["another stickout", { ...seen, stickoutMm: 31 }],
  ])("refuses when Fusion has %s now than the person saw", async (_, s) => {
    expect(await go("hand-over", importPlan(), s)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("changed since you opened this") });
    wroteNothing();
  });

  it("refuses when the plan has a problem, or nothing for that RTA", async () => {
    expect(await go("hand-over", importPlan("No part number."))).toEqual({ ok: false, status: 409, error: "No part number." });
    expect(await go("hand-over", { ...importPlan(), replacements: [] })).toMatchObject({ ok: false, status: 404 });
    wroteNothing();
  });

  it("refuses while the RTA is in an open changeover", async () => {
    tx.changeoverLine.findFirst.mockResolvedValue({ plan: { title: "Job 12" } });
    expect(await go()).toMatchObject({ ok: false, error: "RTA #65 is in an open changeover (Job 12). Finish or cancel that first." });
    wroteNothing();
  });

  it("refuses a retired RTA, a retired new cutter and one that's being used up", async () => {
    old = oldRta({ stockingStatus: "RETIRED" });
    expect((await go()).ok).toBe(false);
    old = oldRta();
    inLibrary = { id: "c36", cuttingToolNumber: 36, status: "RETIRED", supersededBy: null };
    expect(await go("keep")).toMatchObject({ ok: false, error: expect.stringContaining("CT #36, which is retired") });
    inLibrary = { id: "c36", cuttingToolNumber: 36, status: "PHASING_OUT", supersededBy: { cuttingToolNumber: 90 } };
    expect(await go("keep")).toMatchObject({ ok: false, error: expect.stringContaining("being used up for CT #90") });
    wroteNothing();
  });

  it("refuses when the new one is an RTA already, in use or retired", async () => {
    inLibrary = { id: "c36", cuttingToolNumber: 36, status: "ACTIVE", supersededBy: null };
    twin = { rtaNumber: 70, name: "Twin", stockingStatus: "PREBUILT" };
    expect(await go("keep")).toMatchObject({ ok: false, error: "That cutter in that holder at that stickout is RTA #70 Twin already." });
    twin = { rtaNumber: 70, name: "Twin", stockingStatus: "RETIRED" };
    expect(await go("keep")).toMatchObject({ ok: false, error: expect.stringContaining("can't bring a retired one back") });
    // Going back to the old cutter: said before sending the person to its page to un-retire it.
    inLibrary = { ...inLibrary, status: "RETIRED" };
    expect(await go("keep")).toMatchObject({ ok: false, error: expect.stringContaining("can't bring a retired one back") });
    wroteNothing();
  });

  it("adds the new tool's holder when the library doesn't have it", async () => {
    holderInLibrary = null;
    tx.componentItem.create.mockImplementation(async ({ data }: { data: { kind: string } }) => ({ id: data.kind === "HOLDER" ? "h-new" : "c153" }));
    expect((await go()).ok).toBe(true);
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).toMatchObject({ holderId: "h-new", cutterId: "c153" });
  });

  it.each(["P2002", "P2034"])("says nothing was saved when two happen at once (%s)", async (code) => {
    mockTransaction.mockRejectedValue(Object.assign(new Error("x"), { code }));
    expect(await go()).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("nothing was saved") });
  });

  it("doesn't hide other errors", async () => {
    mockTransaction.mockRejectedValue(new Error("database down"));
    await expect(go()).rejects.toThrow("database down");
  });

  it("keeps the extension and the kind of collet, and never hands out a number a body had", async () => {
    old.extensions = [{ extensionId: "e1", stickoutMm: { toNumber: () => 20 } }] as never;
    tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 151, formerCuttingToolNumber: 152 } });
    expect(await go()).toMatchObject({ ok: true, cuttingToolNumber: 153 });
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).toMatchObject({ colletType: "SEALED", extensions: { create: [{ sequence: 1, extensionId: "e1", stickoutMm: 20 }] } });
  });

  it("refuses when the new tool doesn't reach past the old one's extension", async () => {
    old.extensions = [{ extensionId: "e1", stickoutMm: { toNumber: () => 30 } }] as never;
    expect(await go()).toEqual({ ok: false, status: 409, error: expect.stringContaining("extension") });
    wroteNothing();
  });

  it("retires an old body without touching a bin: its inserts stay in stock", async () => {
    old = oldRta({}, { kind: "BODY", cuttingToolNumber: null, binAssignments: [] });
    expect((await go("hand-over")).ok).toBe(false);
    expect(await go("retire")).toMatchObject({ ok: true });
    expect(statusOf("c44")).toEqual(["RETIRED"]);
  });

  it("puts a retired body back in use when a tool goes back to it", async () => {
    inLibrary = { id: "cB", kind: "BODY", description: "2\" Octo", cuttingToolNumber: null, status: "RETIRED", supersededBy: null };
    expect(await go("retire")).toMatchObject({ ok: true, cuttingToolNumber: null });
    expect(tx.componentItem.update).toHaveBeenCalledWith({ where: { id: "cB" }, data: { status: "ACTIVE", retiredAt: null, supersededById: null } });
  });

  it("doesn't go back to a body in a holder and stickout a retired RTA has: it could never get its inserts", async () => {
    inLibrary = { id: "cB", kind: "BODY", description: "2\" Octo", cuttingToolNumber: null, status: "RETIRED", supersededBy: null };
    tx.rtaDefinition.findFirst.mockImplementation(async ({ where }: { where: { stockingStatus?: string } }) =>
      where.stockingStatus === "RETIRED" ? { rtaNumber: 197, name: "Octo", stockingStatus: "RETIRED" } : null,
    );
    expect(await go("retire")).toEqual({ ok: false, status: 409, error: expect.stringContaining("RTA #197") });
    wroteNothing();
  });
});
