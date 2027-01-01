import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx } = vi.hoisted(() => ({
  tx: {
    componentItem: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), aggregate: vi.fn() },
    binAssignment: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    rtaBuild: { updateMany: vi.fn() },
    changeoverLine: { findFirst: vi.fn(), updateMany: vi.fn() },
    rtaDefinition: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), aggregate: vi.fn() },
    rtaExtension: { deleteMany: vi.fn() },
    rtaInsert: { deleteMany: vi.fn() },
    toolSlot: { findFirst: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ db: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));

import { addCutter, addHolder, addRta, editCutter, editHolder, withdrawRta, type NewHolder, type NewRta } from "@/lib/new-items";
import { newCutterSchema } from "@/lib/validation";
import { BLANK_CUTTER } from "@/lib/cutter-form";
import { smallBin } from "@/lib/small-bins";

const cutter = (over: object = {}) => newCutterSchema.parse({ ...BLANK_CUTTER, manufacturer: "acmetal", partNumber: "98999", diameter: '1/4"', flutes: "3", ...over });
const holder = (over: Partial<NewHolder> = {}): NewHolder => ({ name: "ER16 120MM GL", manufacturer: "Haas", partNumber: null, gaugeLength: { mm: 120, unit: "MM" }, location: null, supplierName: null, supplierPartNumber: null, unitCost: null, notes: null, ...over });
const newRta = (over: Partial<NewRta> = {}): NewRta => ({ name: '1/4" 3FL NF Rough', materials: ["Non-Ferrous"], cutterId: "c1", holderId: "h1", stickoutMm: 32.5, touchOff: "AUTO", kept: { how: "slot", toolNumber: 99 }, ...over });
const items: Record<string, object> = {
  c1: { kind: "CUTTER", status: "ACTIVE", description: "EM", geometry: {} },
  h1: { kind: "HOLDER", status: "ACTIVE", description: "ER16", geometry: { gaugeLengthMm: 100 } },
};

beforeEach(() => {
  vi.resetAllMocks();
  tx.componentItem.findUnique.mockImplementation(({ where }) => Promise.resolve(items[where.id] ?? null));
  tx.componentItem.findFirst.mockResolvedValue(null);
  tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 152, formerCuttingToolNumber: 153 } });
  tx.componentItem.create.mockResolvedValue({ id: "new" });
  tx.binAssignment.findFirst.mockResolvedValue(null);
  tx.binAssignment.findMany.mockResolvedValue([]);
  tx.rtaDefinition.aggregate.mockResolvedValue({ _max: { rtaNumber: 204 } });
  tx.rtaDefinition.create.mockResolvedValue({ id: "r205" });
  tx.rtaDefinition.findUnique.mockResolvedValue(null);
  tx.rtaDefinition.findFirst.mockResolvedValue(null);
  tx.rtaDefinition.findMany.mockResolvedValue([]);
  tx.changeoverLine.findFirst.mockResolvedValue(null);
  tx.toolSlot.findFirst.mockResolvedValue({ id: "s99", rtaBuild: null });
});

describe("addCutter", () => {
  it("gets the next CT #, its bin, and the key an import will know it by", async () => {
    tx.componentItem.findFirst.mockImplementation(({ where }) => Promise.resolve(where.partNumber ? null : { manufacturer: "Acmetal" }));
    expect(await addCutter(cutter())).toEqual({ ok: true, id: "new" });
    expect(tx.componentItem.create.mock.calls[0][0].data).toMatchObject({
      cuttingToolNumber: 154,
      manufacturer: "Acmetal",
      partNumber: "98999",
      description: '1/4" 3FL SH',
      importKey: "cutter:acmetal|98999",
      geometry: { diameterMm: 6.35, flutes: 3, fusionGuids: [] },
    });
    expect(tx.binAssignment.create.mock.calls[0][0].data).toMatchObject({ binNumber: 154, itemId: "new" });
  });

  it("starts in the small bin it was given, and not when that was just taken", async () => {
    await addCutter(cutter({ bin: smallBin(2) }));
    expect(tx.binAssignment.create.mock.calls.map(([a]) => a.data.binNumber)).toEqual([smallBin(2)]);
    tx.componentItem.create.mockClear();
    tx.binAssignment.findFirst.mockResolvedValue({ id: "b" });
    expect(await addCutter(cutter({ bin: smallBin(2) }))).toMatchObject({ ok: false, error: "Bin S2 was just taken. Reload the page and pick another." });
    expect(tx.componentItem.create).not.toHaveBeenCalled();
  });

  it("leaves the bin alone when another cutter has it", async () => {
    tx.binAssignment.findFirst.mockResolvedValue({ id: "b" });
    await addCutter(cutter());
    expect(tx.binAssignment.create).not.toHaveBeenCalled();
  });

  it("refuses a part number the library has", async () => {
    tx.componentItem.findFirst.mockImplementation(({ where }) => Promise.resolve(where.partNumber ? { description: '1/4" 3FL R.01' } : null));
    expect(await addCutter(cutter())).toEqual({ ok: false, status: 409, error: 'acmetal 98999 is in the library already: 1/4" 3FL R.01.' });
    expect(tx.componentItem.create).not.toHaveBeenCalled();
  });
});

describe("editCutter and editHolder", () => {
  it("corrects a cutter only while Fusion doesn't have it", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ kind: "CUTTER", importKey: "cutter:acmetal|98999", description: "EM", geometry: { fusionGuids: [] } });
    expect(await editCutter("c9", cutter({ partNumber: "98998" }))).toEqual({ ok: true });
    expect(tx.componentItem.update.mock.calls[0][0].data).toMatchObject({ importKey: "cutter:acmetal|98998", partNumber: "98998" });
    tx.componentItem.findUnique.mockResolvedValue({ kind: "CUTTER", importKey: "cutter:acmetal|98999", geometry: { fusionGuids: ["g"] } });
    expect(await editCutter("c9", cutter())).toMatchObject({ ok: false, error: "It's in Fusion now. Reload the page." });
  });

  it("moves its tools to touching off by hand when it's over 10 mm after all, and renames them", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ kind: "CUTTER", importKey: "cutter:acmetal|98999", description: '1/4" 3FL', geometry: { diameterMm: 6.35, fusionType: "flat end mill", fusionGuids: [] } });
    tx.rtaDefinition.findMany.mockResolvedValue([{ id: "r205", name: '1/4" 3FL NF Rough' }]);
    await editCutter("c9", cutter({ diameter: '1/2"' }));
    expect(tx.rtaDefinition.updateMany).toHaveBeenCalledWith({ where: { cutterId: "c9", touchOff: "AUTO" }, data: { touchOff: "MANUAL" } });
    expect(tx.rtaDefinition.update).toHaveBeenCalledWith({ where: { id: "r205" }, data: { name: '1/2" 3FL SH NF Rough' } });
  });

  it("leaves a cutter in an open changeover as it is", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ kind: "CUTTER", importKey: "cutter:acmetal|98999", description: "EM", geometry: { fusionGuids: [] } });
    tx.changeoverLine.findFirst.mockResolvedValue({ plan: { title: "Job 1" } });
    expect(await editCutter("c9", cutter())).toMatchObject({ ok: false, error: "It's in an open changeover (Job 1). Finish or cancel that first." });
    expect(tx.componentItem.update).not.toHaveBeenCalled();
  });

  it("doesn't edit a holder that was retired", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ kind: "HOLDER", status: "RETIRED", importKey: "app-holder:1", geometry: {}, holderOf: [] });
    expect(await editHolder("h9", holder({ partNumber: "P1" }))).toMatchObject({ ok: false, error: "It's retired." });
  });

  it("works a holder's tools out again with its new length", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ kind: "HOLDER", importKey: "app-holder:1", geometry: {}, holderOf: [{ id: "r205", stickoutMm: { toNumber: () => 32.5 } }] });
    expect(await editHolder("h9", holder())).toEqual({ ok: true });
    expect(tx.rtaDefinition.update).toHaveBeenCalledWith({ where: { id: "r205" }, data: { nominalGaugeLengthMm: 152.5 } });
  });
});

describe("addHolder", () => {
  it("is added without a Fusion guid", async () => {
    expect(await addHolder(holder())).toEqual({ ok: true, id: "new" });
    const { data } = tx.componentItem.create.mock.calls[0][0];
    expect(data).toMatchObject({ kind: "HOLDER", description: "ER16 120MM GL", geometry: { gaugeLengthMm: 120, profile: [], fusionGuid: null } });
    expect(data.importKey).toMatch(/^app-holder:/);
  });

  it("refuses a name that's taken, as Fusion's copies are known by it", async () => {
    tx.componentItem.findFirst.mockImplementation(({ where }) => Promise.resolve(where.description ? { id: "h1" } : null));
    expect(await addHolder(holder())).toMatchObject({ ok: false, error: "There's a holder called ER16 120MM GL already. Give this one another name." });
  });
});

describe("addRta", () => {
  it("gets the next RTA # and its T#, with no build and so no length", async () => {
    expect(await addRta(newRta())).toEqual({ ok: true, id: "r205", rtaNumber: 205 });
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).toMatchObject({ rtaNumber: 205, residentToolNumber: 99, stockingStatus: "PREBUILT", stickoutMm: 32.5, nominalGaugeLengthMm: 132.5, touchOff: "AUTO" });
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).not.toHaveProperty("builds");
  });

  it("starts above 200, and needs no T# on the shelf", async () => {
    tx.rtaDefinition.aggregate.mockResolvedValue({ _max: { rtaNumber: null } });
    expect(await addRta(newRta({ kept: { how: "on-demand" } }))).toMatchObject({ rtaNumber: 201 });
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).toMatchObject({ residentToolNumber: null, stockingStatus: "BUILD_ON_DEMAND" });
    expect(tx.toolSlot.findFirst).not.toHaveBeenCalled();
  });

  it("refuses a T# another tool lives in or sits in", async () => {
    tx.rtaDefinition.findFirst.mockImplementation(({ where }) => Promise.resolve(where.residentToolNumber ? { rtaNumber: 99, name: "Drill" } : null));
    expect(await addRta(newRta())).toMatchObject({ ok: false, error: "RTA #99 Drill lives in T99. Give that one another place first." });
    tx.rtaDefinition.findFirst.mockResolvedValue(null);
    tx.toolSlot.findFirst.mockResolvedValue({ id: "s99", rtaBuild: { rtaDefinitionId: "r7" } });
    expect(await addRta(newRta())).toMatchObject({ ok: false, error: "There's another tool in T99." });
    expect(tx.rtaDefinition.create).not.toHaveBeenCalled();
  });

  it("refuses the same cutter, holder and stickout twice", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue({ rtaNumber: 25, name: "EM", stockingStatus: "PREBUILT" });
    expect(await addRta(newRta())).toMatchObject({ ok: false, error: "That cutter in that holder at that stickout is RTA #25 EM already." });
  });

  it("refuses a cutter that's retired and a holder that isn't one", async () => {
    tx.componentItem.findUnique.mockImplementation(({ where }) => Promise.resolve(where.id === "c1" ? { ...items.c1, status: "RETIRED" } : items.h1));
    expect(await addRta(newRta())).toMatchObject({ ok: false, status: 409 });
    tx.componentItem.findUnique.mockImplementation(() => Promise.resolve(items.c1));
    expect(await addRta(newRta())).toMatchObject({ ok: false, status: 409 });
  });
});

describe("withdrawRta", () => {
  const made = { fusionGuid: null, formerFusionGuid: null, fusionToolNumber: null, jobLabel: null, rtaNumber: 205, stockingStatus: "PREBUILT", _count: { builds: 0, changeoverLines: 0 } };

  it("retires it, frees its T# and lets the same parts be made again", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(made);
    expect(await withdrawRta("r205")).toEqual({ ok: true });
    expect(tx.rtaDefinition.update.mock.calls[0][0].data).toMatchObject({ stockingStatus: "RETIRED", residentToolNumber: null, signature: "withdrawn:r205" });
  });

  it.each([
    ["in Fusion", { fusionGuid: "g" }],
    ["a kept job tool", { jobLabel: "Job" }],
    ["built before", { _count: { builds: 1, changeoverLines: 0 } }],
    ["in a plan", { _count: { builds: 0, changeoverLines: 1 } }],
  ])("refuses one that's %s", async (_, over) => {
    tx.rtaDefinition.findUnique.mockResolvedValue({ ...made, ...over });
    expect(await withdrawRta("r205")).toMatchObject({ ok: false, status: 409 });
    expect(tx.rtaDefinition.update).not.toHaveBeenCalled();
  });
});
