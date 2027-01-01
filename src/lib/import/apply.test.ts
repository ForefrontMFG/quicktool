import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx } = vi.hoisted(() => ({
  tx: {
    componentItem: { create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    binAssignment: { findFirst: vi.fn(), create: vi.fn() },
    rtaDefinition: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    changeoverLine: { updateMany: vi.fn() },
    rtaBuild: { updateMany: vi.fn(), create: vi.fn() },
    toolSlot: { updateMany: vi.fn() },
    importRun: { create: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));
const { ensureMachine } = vi.hoisted(() => ({ ensureMachine: vi.fn() }));
vi.mock("@/lib/machines", () => ({ ensureMachine }));

import { commitPlan } from "@/lib/import/apply";
import type { ImportPlan } from "@/lib/import/types";

const rtaPlan = (over: object) => ({
  status: "ready",
  holderKey: "h1",
  cutterKey: "c1",
  rtaNumber: 53,
  name: "RTA 53",
  stickoutMm: 25,
  variant: null,
  stockingStatus: "PREBUILT",
  nominalGaugeLengthMm: 138.9,
  fusionGaugeLengthMm: 139.1,
  touchOff: "AUTO",
  fusionGuid: "g53",
  fusionToolNumber: 53,
  slotToolNumber: 53,
  supersededByGuid: null,
  ...over,
});
const plan = (rtas: object[], links: object = {}) => ({ source: "test", capturedAt: null, holders: [], cutters: [], rtas, replacements: [], links: { holders: [], cutters: [], rtas: [], ...links }, review: [] }) as unknown as ImportPlan;

beforeEach(() => {
  vi.resetAllMocks();
  ensureMachine.mockResolvedValue({ id: "m1" });
  tx.componentItem.findMany.mockResolvedValue([
    { id: "ih", importKey: "h1" },
    { id: "ic", importKey: "c1" },
  ]);
  tx.rtaDefinition.findUnique.mockResolvedValue(null);
  tx.rtaDefinition.create.mockResolvedValue({ id: "r53" });
  tx.rtaBuild.create.mockResolvedValue({ id: "b53" });
  tx.toolSlot.updateMany.mockResolvedValue({ count: 1 });
  tx.importRun.create.mockResolvedValue({ id: "run1" });
});

describe("commitPlan: builds the import creates", () => {
  it("gives a prebuilt RTA's build the nominal length, untrusted, and asks for a touch-off", async () => {
    await commitPlan(plan([rtaPlan({})]));
    expect(tx.rtaBuild.create).toHaveBeenCalledTimes(1);
    expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({
      rtaDefinitionId: "r53",
      buildSeq: 1,
      status: "BUILT",
      measuredLengthMm: 139.1,
      measureSource: "NOMINAL",
      lengthTrusted: false,
      needsTouchOff: true,
    });
  });

  it("gives the probe T1 as its home, with no touch-off to wait for", async () => {
    await commitPlan(plan([rtaPlan({ rtaNumber: 1, fusionToolNumber: 1, slotToolNumber: 1 })]));
    expect(tx.rtaDefinition.create.mock.calls[0][0].data.residentToolNumber).toBe(1);
    expect(tx.rtaBuild.create.mock.calls[0][0].data.needsTouchOff).toBe(false);
  });

  it("makes no build on a body with inserts: they're chosen first, and the body may be in another RTA", async () => {
    tx.componentItem.findMany.mockResolvedValue([
      { id: "ih", importKey: "h1", kind: "HOLDER" },
      { id: "ic", importKey: "c1", kind: "BODY" },
    ]);
    await commitPlan(plan([rtaPlan({})]));
    expect(tx.rtaDefinition.create).toHaveBeenCalledTimes(1);
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("doesn't make a tool a second time when the library's one has an extension recorded", async () => {
    tx.rtaDefinition.findFirst.mockResolvedValue({ rtaNumber: 53, name: "RTA 53", stockingStatus: "PREBUILT" });
    expect(await commitPlan(plan([rtaPlan({ fusionGuid: "again" })]))).toMatchObject({ rtasCreated: 0, signatureClashes: [expect.any(String)] });
    expect(tx.rtaDefinition.create).not.toHaveBeenCalled();
  });

  it("makes no build for an RTA that isn't prebuilt", async () => {
    await commitPlan(plan([rtaPlan({ stockingStatus: "BUILD_ON_DEMAND" })]));
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });
});

describe("commitPlan: what was made in the app first", () => {
  const dec = (n: number) => ({ toNumber: () => n });

  it("notes which Fusion tool an RTA is, without making another or changing its numbers", async () => {
    tx.rtaDefinition.updateMany.mockResolvedValue({ count: 1 });
    const r = await commitPlan(plan([], { rtas: [{ id: "r205", rtaNumber: 205, name: "New", fusionGuid: "g-new", fusionToolNumber: 99, fusionName: "new in Fusion" }] }));
    expect(tx.rtaDefinition.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "r205", fusionGuid: null, jobLabel: null },
      data: { fusionGuid: "g-new", fusionToolNumber: 99, fusionName: "new in Fusion" },
    });
    expect(Object.keys(tx.rtaDefinition.updateMany.mock.calls[0][0].data)).toHaveLength(3);
    expect(tx.rtaDefinition.create).not.toHaveBeenCalled();
    expect(r).toMatchObject({ rtasLinked: 1, rtasCreated: 0 });
  });

  it("gives its holder Fusion's shape and length, and works its tools' lengths out again", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ id: "ih", holderOf: [{ id: "r205", stickoutMm: dec(40) }] });
    const holder = { key: "holder:H9", fusionGuid: "H9", nativeUnit: "MM", gaugeLengthMm: 101.6, profile: [{ heightMm: 1, lowerDiameterMm: 2, upperDiameterMm: 3 }] };
    await commitPlan(plan([], { holders: [{ from: "app-holder:1", holder }] }));
    expect(tx.componentItem.findUnique.mock.calls[0][0].where).toEqual({ importKey: "app-holder:1" });
    expect(tx.componentItem.update).toHaveBeenCalledWith({
      where: { id: "ih" },
      data: { importKey: "holder:H9", nativeUnit: "MM", geometry: { gaugeLengthMm: 101.6, profile: holder.profile, fusionGuid: "H9" } },
    });
    expect(tx.rtaDefinition.update).toHaveBeenCalledWith({ where: { id: "r205" }, data: { nominalGaugeLengthMm: 141.6 } });
  });

  it("puts a tool that turns out to be over 10 mm on touching off by hand, in an open plan too", async () => {
    const flat = (d: number) => ({ diameterMm: d, fusionType: "flat end mill" });
    tx.componentItem.findUnique.mockResolvedValue({ id: "c9", geometry: { ...flat(6), fusionGuids: [] } });
    const link = (d: number) => commitPlan(plan([], { cutters: [{ key: "cutter:x|1", fusionName: "EM", nativeUnit: "MM", geometry: flat(d), sourceGuids: ["g"] }] }));
    await link(8);
    expect(tx.rtaDefinition.updateMany).not.toHaveBeenCalled();
    await link(12);
    expect(tx.rtaDefinition.updateMany).toHaveBeenCalledWith({ where: { cutterId: "c9", touchOff: "AUTO" }, data: { touchOff: "MANUAL" } });
    expect(tx.rtaBuild.updateMany).toHaveBeenCalledWith({ where: { rtaDefinition: { cutterId: "c9", touchOff: "AUTO" }, status: "BUILT" }, data: { needsTouchOff: true } });
    expect(tx.changeoverLine.updateMany.mock.calls[0][0]).toMatchObject({ where: { rtaDefinition: { cutterId: "c9" }, status: "OPEN" }, data: { manualTouchOff: true } });
  });

  it("gives its cutter Fusion's sizes and keeps what only the app knows", async () => {
    tx.componentItem.findUnique.mockResolvedValue({ geometry: { diameterMm: 6, flutes: 3, oalMm: 57, fusionGuids: [] } });
    await commitPlan(plan([], { cutters: [{ key: "cutter:x|1", fusionName: "EM", nativeUnit: "INCH", geometry: { diameterMm: 6.35, flutes: 3, oalMm: null }, sourceGuids: ["g-new"] }] }));
    expect(tx.componentItem.update.mock.calls[0][0].data).toEqual({ fusionName: "EM", nativeUnit: "INCH", geometry: { diameterMm: 6.35, flutes: 3, oalMm: 57, fusionGuids: ["g-new"] } });
  });
});
