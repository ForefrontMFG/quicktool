import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, dbMock, verifyLoadingPlans, read } = vi.hoisted(() => {
  const model = () => ({
    findMany: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  });
  const tx = { machineReading: model(), toolSlot: model(), rtaBuild: model(), slotEvent: model(), machine: model(), changeoverPlan: model(), changeoverLine: model() };
  return {
    tx,
    dbMock: { machine: { findUniqueOrThrow: vi.fn(), update: vi.fn() }, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) },
    verifyLoadingPlans: vi.fn(),
    read: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("@/lib/changeover/store", () => ({ verifyLoadingPlans }));

import { adoptControlLengths, pollMachine } from "@/lib/machine/poll";

const dec = (n: number) => ({ toNumber: () => n });
const NOW = new Date("2026-12-15T12:00:00Z");
const deps = { connections: { test: { label: "Test", defaultPort: 1, read } }, now: () => NOW };
const row = (toolNumber: number, lengthMm: number, lengthWearMm = 0, diameterWearMm = 0) => ({
  toolNumber,
  pocket: 5,
  toolType: "END_MILL",
  lengthMm,
  lengthWearMm,
  diameterGeometryMm: 0,
  diameterWearMm,
  actualDiameterMm: 6,
});
const stored = (toolNumber: number, lengthMm: number, lengthWearMm = 0, diameterWearMm = 0) => ({
  toolNumber,
  pocket: "5",
  lengthMm: dec(lengthMm),
  lengthWearMm: dec(lengthWearMm),
  diameterWearMm: dec(diameterWearMm),
});

const slot = (over: object = {}) => ({ id: "s7", toolNumber: 7, kind: "FLEX", rtaBuildId: "b7", assignedForPlanId: null, rtaBuild: { rtaDefinitionId: "r7" }, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  dbMock.machine.findUniqueOrThrow.mockResolvedValue({ id: "m1", connection: "test", host: "host", port: 8082, lengthMatchTolMm: dec(0.05) });
  tx.toolSlot.findMany.mockResolvedValue([slot()]);
  tx.changeoverPlan.findMany.mockResolvedValue([]);
  tx.rtaBuild.findMany.mockResolvedValue([]);
  tx.slotEvent.findMany.mockResolvedValue([]);
  tx.changeoverLine.findMany.mockResolvedValue([]);
  verifyLoadingPlans.mockResolvedValue(undefined);
});

function poll(previous: ReturnType<typeof stored>[], tools: ReturnType<typeof row>[]) {
  tx.machineReading.findMany.mockResolvedValue(previous);
  read.mockResolvedValue({ tools, availability: "AVAILABLE", controllerMode: "AUTOMATIC", runStatus: "READY", program: "" });
  return pollMachine("m1", deps);
}

describe("pollMachine", () => {
  it("a touch-off on the control gives the slot's build that length, trusted, and clears needs-touch-off, with the control's wear", async () => {
    await poll([stored(7, 140.3, -0.2, 0.034)], [row(7, 115.287, 0, 0.034)]);
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({
      where: { id: "b7" },
      data: {
        measuredLengthMm: 115.287,
        measuredAt: NOW,
        measureSource: "CONTROL",
        lengthTrusted: true,
        needsTouchOff: false,
        measuredOnMachineId: "m1",
        lengthWearMm: 0,
        diameterWearMm: 0.034,
        wearCapturedAt: NOW,
      },
    });
  });

  it("a length cleared to 0 doesn't count as a measurement, so the build still needs its touch-off", async () => {
    await poll([stored(7, 140.3)], [row(7, 0)]);
    expect(tx.slotEvent.create.mock.calls.map((c) => c[0].data.type)).toEqual(["OFFSET_CLEARED"]);
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
  });

  it("a wear change alone leaves needs-touch-off as it was", async () => {
    await poll([stored(7, 115.287)], [row(7, 115.287, 0.02)]);
    expect(tx.rtaBuild.update).toHaveBeenCalledTimes(1);
    expect(tx.rtaBuild.update.mock.calls[0][0].data).toEqual({ lengthWearMm: 0.02, diameterWearMm: 0, wearCapturedAt: NOW });
  });
});

describe("the probe's slot", () => {
  it("logs nothing and saves nothing when its length, wear or pocket changes, but still shows the reading", async () => {
    tx.toolSlot.findMany.mockResolvedValue([slot({ id: "s1", toolNumber: 1, kind: "PROBE", rtaBuildId: "bP", rtaBuild: { rtaDefinitionId: "rP" } })]);
    const r = await poll([stored(1, 138.277)], [{ ...row(1, 138.301, 0.01, 0.02), pocket: null as unknown as number }]);
    expect(r).toMatchObject({ ok: true, changes: [] });
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
    expect(tx.machineReading.createMany.mock.calls[0][0].data[0]).toMatchObject({ toolNumber: 1, lengthMm: 138.301 });
  });
});

describe("a touch-off while a draft plan holds the slot", () => {
  const draftWith = (lines: { toolNumber: number; rtaDefinitionId: string | null }[]) =>
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "pd", lines }]);
  const held = (over: object = {}) => tx.toolSlot.findMany.mockResolvedValue([slot({ assignedForPlanId: "pd", ...over })]);
  const types = () => tx.slotEvent.create.mock.calls.map((c) => c[0].data.type);

  it("doesn't save the length when the draft has another tool at that number: the evicted guest keeps its length, trust and wear and is flagged", async () => {
    held();
    draftWith([{ toolNumber: 7, rtaDefinitionId: "r-new" }]);
    await poll([stored(7, 140.3)], [row(7, 115.287)]);
    expect(tx.rtaBuild.update).toHaveBeenCalledTimes(1);
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b7" }, data: { needsTouchOff: true } });
    expect(types()).toEqual(["MEASURED"]);
    expect(tx.slotEvent.create.mock.calls[0][0].data).toMatchObject({ rtaBuildId: "b7", lengthMm: 115.287 });
  });

  it("counts a job tool (no RTA) as another tool", async () => {
    held();
    draftWith([{ toolNumber: 7, rtaDefinitionId: null }]);
    await poll([stored(7, 140.3)], [row(7, 115.287)]);
    expect(tx.rtaBuild.update.mock.calls[0][0].data).toEqual({ needsTouchOff: true });
  });

  it("doesn't touch the build's wear on a wear change, but still writes the event", async () => {
    held();
    draftWith([{ toolNumber: 7, rtaDefinitionId: "r-new" }]);
    await poll([stored(7, 115.287)], [row(7, 115.287, 0.02)]);
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
    expect(types()).toEqual(["WEAR_CAPTURED"]);
  });

  it("still saves the length and wear when the draft's line at that number is the occupant's own RTA", async () => {
    held();
    draftWith([{ toolNumber: 7, rtaDefinitionId: "r7" }]);
    await poll([stored(7, 140.3)], [row(7, 115.287, 0.02)]);
    expect(tx.rtaBuild.update.mock.calls.map((c) => Object.keys(c[0].data).sort())).toEqual([
      ["diameterWearMm", "lengthTrusted", "lengthWearMm", "measuredAt", "measuredLengthMm", "measuredOnMachineId", "measureSource", "needsTouchOff", "wearCapturedAt"].sort(),
      ["diameterWearMm", "lengthWearMm", "wearCapturedAt"],
    ]);
  });

  it("still saves when the draft has no line at that number, or the slot is held by a plan that isn't a draft", async () => {
    held();
    draftWith([{ toolNumber: 9, rtaDefinitionId: "r-new" }]);
    await poll([stored(7, 140.3)], [row(7, 115.287)]);
    expect(tx.rtaBuild.update.mock.calls[0][0].data).toMatchObject({ measuredLengthMm: 115.287, lengthTrusted: true });
    vi.clearAllMocks();
    held({ assignedForPlanId: "p-loading" });
    tx.changeoverPlan.findMany.mockResolvedValue([]);
    await poll([stored(7, 140.3)], [row(7, 115.287)]);
    expect(tx.rtaBuild.update.mock.calls[0][0].data).toMatchObject({ measuredLengthMm: 115.287, lengthTrusted: true });
  });

  it("looks at every draft plan on the machine, not only the one that holds the slot", async () => {
    // The slot belongs to no plan (a second draft was made over it), but a draft still has another tool at T7.
    tx.changeoverPlan.findMany.mockResolvedValue([
      { id: "pd1", lines: [{ toolNumber: 7, rtaDefinitionId: "r7" }] },
      { id: "pd2", lines: [{ toolNumber: 7, rtaDefinitionId: "r-new" }] },
    ]);
    await poll([stored(7, 140.3)], [row(7, 115.287)]);
    expect(tx.rtaBuild.update).toHaveBeenCalledTimes(1);
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b7" }, data: { needsTouchOff: true } });
  });

  it("a forgotten draft doesn't get in the way while a loaded plan is using the guest: wear and re-touch are saved", async () => {
    draftWith([{ toolNumber: 7, rtaDefinitionId: "r-new" }]);
    const loaded = (rtaDefinitionId: string) =>
      tx.changeoverLine.findMany.mockImplementation((q: { where: { action?: string } }) => Promise.resolve(q.where.action ? [] : [{ toolNumber: 7, rtaDefinitionId }]));
    loaded("r7");
    await poll([stored(7, 115)], [row(7, 115, 0, -0.05)]);
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b7" }, data: { lengthWearMm: 0, diameterWearMm: -0.05, wearCapturedAt: NOW } });
    await poll([stored(7, 115)], [row(7, 114.9)]);
    expect(tx.rtaBuild.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ measuredLengthMm: 114.9, needsTouchOff: false }) }));
    // A loaded plan with some other tool at T7 doesn't vouch for this guest.
    loaded("r-other");
    await poll([stored(7, 115)], [row(7, 90)]);
    expect(tx.rtaBuild.update).toHaveBeenLastCalledWith({ where: { id: "b7" }, data: { needsTouchOff: true } });
  });

  it("looks only at this machine's draft plans", async () => {
    await poll([stored(7, 115.287)], [row(7, 115.287)]);
    expect(tx.changeoverPlan.findMany.mock.calls[0][0].where).toEqual({ machineId: "m1", status: "DRAFT" });
  });
});

describe("a read that fails", () => {
  it.each([
    [{ connection: "none", host: "host" }, "No machine connection is set in quicktool.config.json."],
    [{ connection: "test", host: "" }, "MACHINE_HOST isn't set in .env."],
  ])("says what isn't set up: %j", async (over, error) => {
    dbMock.machine.findUniqueOrThrow.mockResolvedValue({ id: "m1", port: 0, lengthMatchTolMm: dec(0.05), ...over });
    expect(await pollMachine("m1", deps)).toEqual({ ok: false, error });
    expect(read).not.toHaveBeenCalled();
  });

  it("records the error and changes nothing else when the control reports its lengths as UNAVAILABLE, and again when they come back", async () => {
    read.mockRejectedValue(new Error("The control didn't report every tool's length."));
    tx.machineReading.findMany.mockResolvedValue([stored(7, 140.3), stored(8, 120)]);
    const failed = await pollMachine("m1", deps);
    expect(failed).toEqual({ ok: false, error: "The control didn't report every tool's length." });
    expect(dbMock.machine.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { lastPolledAt: NOW, lastPollError: "The control didn't report every tool's length." },
    });
    for (const m of [tx.slotEvent.create, tx.rtaBuild.update, tx.machineReading.deleteMany, tx.machineReading.createMany, verifyLoadingPlans]) {
      expect(m).not.toHaveBeenCalled();
    }
    // Back again with the lengths the tools had: the previous readings were kept, so nothing looks touched off.
    read.mockResolvedValue({ tools: [row(7, 140.3), row(8, 120)], availability: null, controllerMode: null, runStatus: null, program: null });
    expect(await pollMachine("m1", deps)).toMatchObject({ ok: true, changes: [] });
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
  });
});

describe("adoptControlLengths", () => {
  it("looks only at builds that aren't waiting for a touch-off", async () => {
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 7, lengthMm: dec(140.3) }]);
    tx.toolSlot.findMany.mockResolvedValue([{ id: "s7", toolNumber: 7, rtaBuildId: "b7" }]);
    expect(await adoptControlLengths("m1")).toEqual({ adopted: 1 });
    expect(tx.toolSlot.findMany).toHaveBeenCalledWith({
      where: { machineId: "m1", kind: { not: "PROBE" }, rtaBuild: { lengthTrusted: false, needsTouchOff: false } },
      select: { id: true, toolNumber: true, rtaBuildId: true },
    });
    expect(tx.rtaBuild.update.mock.calls[0][0].data).toMatchObject({ measuredLengthMm: 140.3, lengthTrusted: true });
  });
});
