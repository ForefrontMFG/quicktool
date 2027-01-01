import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx } = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    aggregate: vi.fn(),
  });
  return {
    tx: {
      changeoverLine: model(),
      componentItem: model(),
      rtaDefinition: model(),
      rtaBuild: model(),
      machineReading: model(),
      toolSlot: model(),
      slotEvent: model(),
      binAssignment: model(),
    },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));

import { decideJobTool } from "@/lib/changeover/keep";

const dec = (n: number) => ({ toNumber: () => n, valueOf: () => n });
const toolJson = {
  guid: "job-guid",
  type: "flat end mill",
  description: "",
  vendor: "",
  unit: "inches",
  geometry: { DC: 0.075, NOF: 3, LB: 0.56, LCF: 0.3, OAL: 1.5, SFDM: 0.125 },
  holder: { guid: "er20-guid", type: "holder", description: 'ER20 2.5" GL', unit: "inches", gaugeLength: 2.5, segments: [{ height: 2.5, "upper-diameter": 1.3, "lower-diameter": 1.3 }] },
  "post-process": { number: 3 },
};
const line = (o: object = {}) => ({
  id: "l1",
  planId: "p1",
  action: "JOB_BUILD",
  disposition: null,
  toolNumber: 7,
  status: "DONE",
  manualTouchOff: false,
  toolJson,
  plan: { id: "p1", status: "LOADING", title: "Test Part · Op 1", machineId: "m1", loadingAt: new Date("2026-11-02T03:00:00Z") },
  ...o,
});

beforeEach(() => {
  vi.resetAllMocks();
  tx.changeoverLine.findUnique.mockResolvedValue(line());
  tx.componentItem.findUnique.mockImplementation(async ({ where }) => (where.importKey === "holder:er20-guid" ? { id: "h-er20" } : null));
  tx.componentItem.findFirst.mockResolvedValue(null);
  tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 150 } });
  tx.componentItem.create.mockResolvedValue({ id: "c151", description: '.075" 3FL' });
  tx.binAssignment.findFirst.mockResolvedValue(null);
  tx.rtaDefinition.findUnique.mockResolvedValue(null);
  tx.rtaDefinition.aggregate.mockResolvedValue({ _max: { rtaNumber: 202 } });
  tx.rtaDefinition.create.mockResolvedValue({ id: "r203" });
  tx.rtaBuild.create.mockResolvedValue({ id: "b203" });
  tx.machineReading.findUnique.mockResolvedValue({
    lengthMm: dec(101.236),
    lengthWearMm: dec(0),
    diameterWearMm: dec(0),
    readAt: new Date("2026-11-02T04:00:00Z"),
  });
  tx.toolSlot.findUnique.mockResolvedValue({ id: "s7", rtaBuildId: null });
});

describe("decideJobTool", () => {
  it("keeps a job tool built: next RTA # above 200, new cutter with the next CT #, the control's length, its flex slot", async () => {
    expect(await decideJobTool("p1", "l1", "KEPT_BUILT")).toEqual({ ok: true, rtaNumber: 203 });
    expect(tx.componentItem.create.mock.calls[0][0].data).toMatchObject({ kind: "CUTTER", manufacturer: "—", cuttingToolNumber: 151, importKey: "cutter:tool:job-guid" });
    expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: 151, itemId: "c151" }) });
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).toMatchObject({
      rtaNumber: 203,
      name: '.075" 3FL',
      holderId: "h-er20",
      cutterId: "c151",
      stockingStatus: "PREBUILT",
      jobLabel: "Test Part · Op 1",
      fusionGuid: "job-guid",
    });
    expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({
      buildSeq: 1,
      measureSource: "CONTROL",
      measuredOnMachineId: "m1",
      lengthTrusted: true,
      needsTouchOff: false,
    });
    expect(tx.rtaBuild.create.mock.calls[0][0].data.measuredLengthMm.toNumber()).toBe(101.236);
    expect(tx.toolSlot.update).toHaveBeenCalledWith({ where: { id: "s7" }, data: expect.objectContaining({ rtaBuildId: "b203" }) });
    expect(tx.slotEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "ASSIGN", source: "plan" }) });
    expect(tx.changeoverLine.update).toHaveBeenCalledWith({ where: { id: "l1" }, data: { disposition: "KEPT_BUILT", rtaDefinitionId: "r203" } });
  });

  it.each(["OPEN", "MISMATCH"])("keeps a %s line's build with no length: the control's may be another tool's", async (status) => {
    tx.changeoverLine.findUnique.mockResolvedValue(line({ status }));
    expect(await decideJobTool("p1", "l1", "KEPT_BUILT")).toEqual({ ok: true, rtaNumber: 203 });
    expect(tx.machineReading.findUnique).not.toHaveBeenCalled();
    expect(tx.rtaBuild.create.mock.calls[0][0].data).toEqual({
      rtaDefinitionId: "r203",
      buildSeq: 1,
      status: "BUILT",
      builtAt: new Date("2026-11-02T03:00:00Z"),
      measuredLengthMm: null,
      measuredAt: null,
      measuredOnMachineId: null,
      measureSource: null,
      lengthTrusted: false,
      needsTouchOff: true,
      lengthWearMm: 0,
      diameterWearMm: 0,
      wearCapturedAt: null,
    });
    expect(tx.toolSlot.update).toHaveBeenCalledWith({ where: { id: "s7" }, data: expect.objectContaining({ rtaBuildId: "b203" }) });
  });

  it("keeps a touched-off line's build as needing a touch-off when the control shows no length", async () => {
    tx.machineReading.findUnique.mockResolvedValue({ lengthMm: dec(0), lengthWearMm: dec(0), diameterWearMm: dec(0), readAt: new Date("2026-11-02T04:00:00Z") });
    await decideJobTool("p1", "l1", "KEPT_BUILT");
    expect(tx.rtaBuild.create.mock.calls[0][0].data).toMatchObject({ measuredLengthMm: null, lengthTrusted: false, needsTouchOff: true });
  });

  it("is touched off by hand only when the program can't measure it", async () => {
    const touchOff = async (geometry: object, type = "flat end mill") => {
      tx.rtaDefinition.create.mockClear();
      tx.changeoverLine.findUnique.mockResolvedValue(line({ toolJson: { ...toolJson, type, geometry: { ...toolJson.geometry, ...geometry } } }));
      expect((await decideJobTool("p1", "l1", "KEPT_BUILT")).ok).toBe(true);
      return tx.rtaDefinition.create.mock.calls[0][0].data.touchOff;
    };
    expect(await touchOff({})).toBe("AUTO");
    expect(await touchOff({ DC: 0.75, SFDM: 0.75 })).toBe("MANUAL");
    expect(await touchOff({ DC: 0.5, SFDM: 0.5 }, "tap right hand")).toBe("AUTO");
  });

  it("keeps a recipe: BUILD_ON_DEMAND, no build, and reuses a cutter already in the library", async () => {
    tx.componentItem.findFirst.mockResolvedValue({ id: "c42", description: '3/16" 5FL' });
    tx.changeoverLine.findUnique.mockResolvedValue(line({ toolJson: { ...toolJson, vendor: "Haas", "product-id": "10-0067" } }));
    expect(await decideJobTool("p1", "l1", "KEPT_RECIPE")).toEqual({ ok: true, rtaNumber: 203 });
    expect(tx.componentItem.create).not.toHaveBeenCalled();
    expect(tx.rtaDefinition.create.mock.calls[0][0].data).toMatchObject({ cutterId: "c42", stockingStatus: "BUILD_ON_DEMAND" });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("doesn't keep a body with inserts: nobody knows which are in it", async () => {
    const body = { id: "c118", kind: "BODY", description: "2\" Octo" };
    tx.componentItem.findUnique.mockImplementation(async ({ where }) => (where.importKey === "holder:er20-guid" ? { id: "h-er20" } : body));
    for (const choice of ["KEPT_BUILT", "KEPT_RECIPE"] as const) {
      expect(await decideJobTool("p1", "l1", choice)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("inserts") });
    }
    expect(tx.rtaDefinition.create).not.toHaveBeenCalled();
    expect(await decideJobTool("p1", "l1", "DISCARDED")).toMatchObject({ ok: true });
  });

  it("discards without touching the library", async () => {
    expect(await decideJobTool("p1", "l1", "DISCARDED")).toEqual({ ok: true, rtaNumber: null });
    expect(tx.rtaDefinition.create).not.toHaveBeenCalled();
    expect(tx.changeoverLine.update).toHaveBeenCalledWith({ where: { id: "l1" }, data: { disposition: "DISCARDED" } });
  });

  it("points at the existing RTA instead of making a duplicate", async () => {
    tx.rtaDefinition.findUnique.mockImplementation(async ({ where }) => (where.signature ? { rtaNumber: 61, name: '.075" 3FL' } : null));
    const r = await decideJobTool("p1", "l1", "KEPT_BUILT");
    expect(r).toEqual({ ok: false, status: 409, error: 'Same holder, cutter and stickout as RTA #61 .075" 3FL. Use that RTA instead.' });
    expect(tx.rtaDefinition.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown holder, a non-job line, a decided line, and a plan that isn't loading", async () => {
    tx.componentItem.findUnique.mockResolvedValue(null);
    tx.componentItem.findMany.mockResolvedValue([]);
    expect(await decideJobTool("p1", "l1", "KEPT_BUILT")).toMatchObject({ ok: false, error: expect.stringMatching(/holder \(ER20 2.5" GL\) isn't in the library/) });
    tx.changeoverLine.findUnique.mockResolvedValue(line({ action: "LOAD_POCKET" }));
    expect(await decideJobTool("p1", "l1", "DISCARDED")).toMatchObject({ ok: false, status: 409 });
    tx.changeoverLine.findUnique.mockResolvedValue(line({ disposition: "DISCARDED" }));
    expect(await decideJobTool("p1", "l1", "DISCARDED")).toMatchObject({ error: expect.stringMatching(/already been decided/) });
    tx.changeoverLine.findUnique.mockResolvedValue(line({ plan: { ...line().plan, status: "DRAFT" } }));
    expect(await decideJobTool("p1", "l1", "DISCARDED")).toMatchObject({ error: expect.stringMatching(/Start loading/) });
    expect(await decideJobTool("other-plan", "l1", "DISCARDED")).toMatchObject({ status: 404 });
  });
});
