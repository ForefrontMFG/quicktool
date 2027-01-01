import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { tx } = vi.hoisted(() => ({
  tx: {
    rtaDefinition: { findUnique: vi.fn() },
    rtaBuild: { create: vi.fn(), update: vi.fn() },
    changeoverLine: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    changeoverPlan: { updateMany: vi.fn() },
    toolSlot: { findFirst: vi.fn(), update: vi.fn() },
    slotEvent: { create: vi.fn() },
    machineReading: { findFirst: vi.fn() },
  },
}));
const { rolledBack } = vi.hoisted(() => ({ rolledBack: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
      try {
        return await fn(tx);
      } catch (e) {
        rolledBack();
        throw e;
      }
    },
  },
}));

import { confirmTouchOff, markBuilt, markTornDown, newInserts } from "@/lib/builds";
import { IN_AND_MEASURED, IN_BY_HAND } from "@/lib/changeover/program-measures";

const dec = (n: number) => ({ toNumber: () => n });
const at = (hhmm: string) => new Date(`2026-12-15T${hhmm}:00Z`);
const NOMINAL = dec(114.3);
const guest = (over: object = {}) => ({
  id: "r201",
  rtaNumber: 201,
  stockingStatus: "BUILD_ON_DEMAND",
  residentToolNumber: null,
  nominalGaugeLengthMm: NOMINAL,
  cutter: { kind: "CUTTER" },
  inserts: [],
  builds: [],
  ...over,
});
const resident = (over: object = {}) => guest({ id: "r53", rtaNumber: 53, residentToolNumber: 53, stockingStatus: "PREBUILT", ...over });
const line = (over: object = {}) => ({ planId: "p1", toolNumber: 10, plan: { machineId: "m1" }, ...over });
const emptySlot = (over: object = {}) => ({ id: "s10", machineId: "m1", toolNumber: 10, ...over });

const control = (lengthMm: number | null, wear: [number, number] = [0, 0]) =>
  tx.machineReading.findFirst.mockResolvedValue(
    lengthMm === null ? null : { lengthMm: dec(lengthMm), lengthWearMm: dec(wear[0]), diameterWearMm: dec(wear[1]) },
  );
const created = () => tx.rtaBuild.create.mock.calls.at(-1)![0].data;
const NOT_TOUCHED = { measureSource: "NOMINAL", lengthTrusted: false, needsTouchOff: true };

beforeEach(() => {
  vi.resetAllMocks();
  tx.rtaDefinition.findUnique.mockResolvedValue(guest());
  tx.rtaBuild.create.mockResolvedValue({ id: "b1" });
  tx.changeoverLine.findFirst.mockResolvedValue(null);
  tx.toolSlot.findFirst.mockResolvedValue(emptySlot());
  control(null);
});

describe("markBuilt: where the build goes", () => {
  it("takes the flex slot a loading plan holds for the RTA, so the next touch-off lands on it", async () => {
    tx.changeoverLine.findFirst.mockResolvedValue(line());
    expect(await markBuilt("r201")).toEqual({ ok: true, buildSeq: 1 });
    expect(tx.changeoverLine.findFirst.mock.calls[0][0].where).toMatchObject({
      rtaDefinitionId: "r201",
      plan: { status: { in: ["LOADING", "VERIFIED"] } },
    });
    expect(tx.toolSlot.findFirst).toHaveBeenCalledWith({
      where: { machineId: "m1", toolNumber: 10, kind: "FLEX", assignedForPlanId: "p1", rtaBuildId: null },
    });
    expect(tx.toolSlot.update.mock.calls[0][0]).toMatchObject({ where: { id: "s10" }, data: { rtaBuildId: "b1" } });
    expect(tx.slotEvent.create.mock.calls[0][0].data).toMatchObject({ slotId: "s10", type: "ASSIGN", rtaBuildId: "b1", source: "plan" });
    expect(created()).toMatchObject(NOT_TOUCHED);
  });

  it("assigns nothing when no plan is loading, or the slot isn't empty", async () => {
    await markBuilt("r201");
    expect(tx.toolSlot.findFirst).not.toHaveBeenCalled();
    tx.changeoverLine.findFirst.mockResolvedValue(line());
    tx.toolSlot.findFirst.mockResolvedValue(null);
    expect(await markBuilt("r201")).toEqual({ ok: true, buildSeq: 1 });
    expect(tx.toolSlot.update).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(created()).toMatchObject(NOT_TOUCHED);
  });

  it("puts a prebuilt resident in its own empty slot (a replacement takes the old one's number)", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(guest({ id: "r203", rtaNumber: 203, residentToolNumber: 121, stockingStatus: "PREBUILT" }));
    await markBuilt("r203");
    expect(tx.toolSlot.findFirst.mock.calls[0][0].where).toMatchObject({ toolNumber: 121, rtaBuildId: null });
    expect(tx.slotEvent.create.mock.calls[0][0].data).toMatchObject({ source: "user" });
  });

  it("refuses a second build and an unknown RTA", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(guest({ builds: [{ status: "BUILT", buildSeq: 1, tornDownAt: null }] }));
    expect(await markBuilt("r201")).toMatchObject({ ok: false, status: 409 });
    tx.rtaDefinition.findUnique.mockResolvedValue(null);
    expect(await markBuilt("nope")).toEqual({ ok: false, status: 404, error: "Not found" });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });
});

describe("markBuilt: no guessing at the length", () => {
  it("always asks for a touch-off: the nominal length, untrusted, needs-touch-off, whatever the control or the slot's history says", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(resident({ builds: [{ status: "TORN_DOWN", buildSeq: 1, tornDownAt: at("09:00") }] }));
    tx.toolSlot.findFirst.mockResolvedValue(emptySlot({ id: "s53", toolNumber: 53 }));
    control(115.287);
    await markBuilt("r53");
    expect(created()).toEqual({
      rtaDefinitionId: "r53",
      buildSeq: 2,
      status: "BUILT",
      builtAt: expect.any(Date),
      measuredLengthMm: NOMINAL,
      measureSource: "NOMINAL",
      lengthTrusted: false,
      needsTouchOff: true,
    });
  });

  it("doesn't read the slot's history or the control: a touch-off seen just after 'taken apart' never becomes the build's length", async () => {
    tx.changeoverLine.findFirst.mockResolvedValue(line());
    control(115.287);
    await markBuilt("r201");
    expect(tx.machineReading.findFirst).not.toHaveBeenCalled();
    expect(created()).toMatchObject({ ...NOT_TOUCHED, measuredLengthMm: NOMINAL });
    expect(created()).not.toHaveProperty("measuredAt");
    expect(created()).not.toHaveProperty("measuredOnMachineId");
  });

  it("has no nominal length to give an RTA that has none", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(guest({ nominalGaugeLengthMm: null }));
    await markBuilt("r201");
    expect(created()).toMatchObject({ measuredLengthMm: null, measureSource: null, lengthTrusted: false, needsTouchOff: true });
  });
});

describe("the probe isn't managed", () => {
  it("can't be built, taken apart or confirmed as touched off", async () => {
    const build = { id: "bP", buildSeq: 1, status: "BUILT", needsTouchOff: true, slots: [{ id: "s1", toolNumber: 1 }] };
    tx.rtaDefinition.findUnique.mockResolvedValue(resident({ id: "rP", rtaNumber: 1, residentToolNumber: 1, builds: [build] }));
    for (const r of [await markBuilt("rP"), await markTornDown("rP"), await confirmTouchOff("rP", 138.277)]) {
      expect(r).toEqual({ ok: false, status: 409, error: "The probe isn't managed here: it has its own calibration routine." });
    }
    for (const write of [tx.rtaBuild.create, tx.rtaBuild.update, tx.toolSlot.update, tx.slotEvent.create, tx.changeoverLine.update]) expect(write).not.toHaveBeenCalled();
  });
});

describe("markTornDown while a plan is loading", () => {
  const built = { id: "b1", buildSeq: 3, status: "BUILT", slots: [{ id: "s10" }] };
  const planned = (action: string, over: object = {}, planStatus = "LOADING") => ({
    id: `l-${action}`,
    action,
    notes: ["earlier note"],
    plan: { id: "p1", status: planStatus },
    ...over,
  });
  const down = async (lines: object[]) => {
    tx.rtaDefinition.findUnique.mockResolvedValue(guest({ builds: [built] }));
    tx.changeoverLine.findMany.mockResolvedValue(lines);
    return markTornDown("r201");
  };
  const reset = {
    action: "BUILD_TOUCH_OFF",
    status: "OPEN",
    needsBuild: true,
    controlLengthMm: null,
    doneAt: null,
  };

  it("looks only at this RTA's own lines (kept job tools included) in loading or verified plans", async () => {
    await down([]);
    expect(tx.changeoverLine.findMany.mock.calls[0][0].where).toEqual({
      rtaDefinitionId: "r201",
      action: { in: ["READY", "LOAD_POCKET", "BUILD_TOUCH_OFF", "JOB_BUILD"] },
      plan: { status: { in: ["LOADING", "VERIFIED"] } },
    });
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.updateMany).not.toHaveBeenCalled();
  });

  it.each(["READY", "LOAD_POCKET", "BUILD_TOUCH_OFF", "JOB_BUILD"])("sends a %s line back to build and touch off", async (action) => {
    expect(await down([planned(action)])).toEqual({ ok: true, buildSeq: 3 });
    expect(tx.changeoverLine.update).toHaveBeenCalledWith({
      where: { id: `l-${action}` },
      data: { ...reset, notes: ["earlier note", "Taken apart after loading started: build it and touch it off."] },
    });
  });

  it("stops saying it's in the machine, in a changeover that's only checked too", async () => {
    await down([planned("BUILD_TOUCH_OFF", { notes: ["earlier note", IN_AND_MEASURED] })]);
    expect(tx.changeoverLine.update.mock.calls[0][0].data.notes).toEqual(["earlier note", "Taken apart after loading started: build it and touch it off."]);
    vi.clearAllMocks();
    tx.rtaDefinition.findUnique.mockResolvedValue(guest({ builds: [built] }));
    tx.changeoverLine.findMany.mockImplementation(async (q: { where: { plan: { status: unknown } } }) =>
      q.where.plan.status === "DRAFT" ? [{ id: "d1", notes: ["earlier note", IN_BY_HAND] }, { id: "d2", notes: ["earlier note"] }] : [],
    );
    await markTornDown("r201");
    expect(tx.changeoverLine.update.mock.calls).toEqual([[{ where: { id: "d1" }, data: { notes: ["earlier note"] } }]]);
  });

  it("puts a verified plan back to loading, once, and leaves a loading plan alone", async () => {
    await down([planned("READY", {}, "VERIFIED"), planned("LOAD_POCKET", {}, "VERIFIED")]);
    expect(tx.changeoverPlan.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.changeoverPlan.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["p1"] } }, data: { status: "LOADING", verifiedAt: null } });
    vi.clearAllMocks();
    await down([planned("READY")]);
    expect(tx.changeoverPlan.updateMany).not.toHaveBeenCalled();
  });

  it("still releases the slot", async () => {
    await down([]);
    expect(tx.toolSlot.update).toHaveBeenCalledWith({ where: { id: "s10" }, data: { rtaBuildId: null, assignedAt: null } });
    expect(tx.slotEvent.create.mock.calls[0][0].data).toMatchObject({ type: "RELEASE", rtaBuildId: "b1", source: "user" });
  });

  it("refuses an RTA that isn't built", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(guest());
    expect(await markTornDown("r201")).toEqual({ ok: false, status: 409, error: "It isn't built." });
  });
});

describe("confirmTouchOff", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  const machine = (over: object = {}) => ({ id: "m1", lastPollError: null, lastGoodPollAt: new Date(NOW.getTime() - 30_000), ...over });
  const waiting = (over: object = {}, slots: object[] = [{ id: "s53", toolNumber: 53, machine: machine() }]) =>
    resident({ builds: [{ id: "b1", buildSeq: 2, status: "BUILT", needsTouchOff: true, slots, ...over }] });
  const refused = async (rta: unknown, mm = 112.347) => {
    tx.rtaDefinition.findUnique.mockResolvedValue(rta);
    const r = await confirmTouchOff("r53", mm);
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(tx.changeoverLine.updateMany).not.toHaveBeenCalled();
    return (r as { error: string }).error;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    control(112.347);
  });
  afterEach(() => vi.useRealTimers());

  it("takes the control's length for the build, writes a user MEASURED event and finishes the plan's open touch-off line", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(waiting());
    expect(await confirmTouchOff("r53", 112.3474)).toEqual({ ok: true, buildSeq: 2 });
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({
      where: { id: "b1" },
      data: {
        measuredLengthMm: 112.347,
        measuredAt: NOW,
        measuredOnMachineId: "m1",
        measureSource: "CONTROL",
        lengthTrusted: true,
        needsTouchOff: false,
        lengthWearMm: 0,
        diameterWearMm: 0,
        wearCapturedAt: NOW,
      },
    });
    expect(tx.slotEvent.create).toHaveBeenCalledWith({
      data: { slotId: "s53", type: "MEASURED", rtaBuildId: "b1", lengthMm: 112.347, source: "user", createdAt: NOW },
    });
    expect(tx.changeoverLine.updateMany).toHaveBeenCalledWith({
      where: { rtaDefinitionId: "r53", action: "BUILD_TOUCH_OFF", status: "OPEN", toolNumber: 53, plan: { status: "LOADING" } },
      data: { status: "DONE", controlLengthMm: 112.347, doneAt: NOW },
    });
    expect(tx.machineReading.findFirst).toHaveBeenCalledWith({ where: { machineId: "m1", toolNumber: 53 } });
  });

  it("saves the control's wear with the length", async () => {
    control(112.347, [-0.2, 0.034]);
    tx.rtaDefinition.findUnique.mockResolvedValue(waiting());
    await confirmTouchOff("r53", 112.347);
    expect(tx.rtaBuild.update.mock.calls[0][0].data).toMatchObject({ lengthWearMm: -0.2, diameterWearMm: 0.034, wearCapturedAt: NOW });
  });

  it("refuses an unknown RTA with 404", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(null);
    expect(await confirmTouchOff("nope", 112)).toEqual({ ok: false, status: 404, error: "Not found" });
  });

  it("refuses when it isn't built, or the build isn't waiting for a touch-off", async () => {
    expect(await refused(resident())).toBe("It isn't built.");
    expect(await refused(waiting({ needsTouchOff: false }))).toBe("This build isn't waiting for a touch-off.");
  });

  it("refuses when the build isn't in a slot", async () => {
    expect(await refused(waiting({}, []))).toMatch(/isn't in a slot/);
  });

  it.each([
    ["the last poll failed", { lastPollError: "timeout" }],
    ["there was never a good poll", { lastGoodPollAt: null }],
    ["the last good poll is 2 minutes old", { lastGoodPollAt: new Date(NOW.getTime() - 120_000) }],
  ])("refuses when %s", async (_why, over) => {
    expect(await refused(waiting({}, [{ id: "s53", toolNumber: 53, machine: machine(over) }]))).toMatch(/last 2 minutes/);
  });

  it("accepts a poll just under 2 minutes old", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(waiting({}, [{ id: "s53", toolNumber: 53, machine: machine({ lastGoodPollAt: new Date(NOW.getTime() - 119_000) }) }]));
    expect(await confirmTouchOff("r53", 112.347)).toMatchObject({ ok: true });
  });

  it("refuses when the control has no length, a zero length, or another length than the one sent", async () => {
    control(null);
    expect(await refused(waiting())).toMatch(/no length for T53/);
    control(0);
    expect(await refused(waiting())).toMatch(/no length for T53/);
    control(112.347);
    expect(await refused(waiting(), 112.4)).toMatch(/now has 112.347 mm for T53, not 112.400 mm/);
  });
});

describe("newInserts: fresh inserts or a new edge on the same body", () => {
  const body = (over: object = {}) => resident({ id: "r197", residentToolNumber: 197, cutter: { kind: "BODY" }, inserts: [{ seat: "" }], ...over });
  const current = { id: "b1", buildSeq: 3, status: "BUILT", slots: [{ id: "s197" }] };

  it("ends the build and starts one in the same T# that has to be touched off, with no wear carried over", async () => {
    tx.changeoverLine.findMany.mockResolvedValue([]);
    tx.rtaDefinition.findUnique
      .mockResolvedValueOnce(body())
      .mockResolvedValueOnce(body({ builds: [current] }))
      .mockResolvedValueOnce(body({ builds: [{ ...current, status: "TORN_DOWN" }] }));
    tx.toolSlot.findFirst.mockResolvedValue({ id: "s197" });
    expect(await newInserts("r197")).toEqual({ ok: true, buildSeq: 4 });
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: expect.objectContaining({ status: "TORN_DOWN" }) });
    expect(created()).toMatchObject({ buildSeq: 4, ...NOT_TOUCHED });
    expect(created()).not.toHaveProperty("lengthWearMm");
    expect(tx.toolSlot.update).toHaveBeenLastCalledWith({ where: { id: "s197" }, data: expect.objectContaining({ rtaBuildId: "b1" }) });
  });

  it.each([
    ["a solid cutter", body({ cutter: { kind: "CUTTER" } }), "isn't a body"],
    ["a body whose inserts nobody chose", body({ inserts: [] }), "which inserts"],
    ["one that isn't built", body(), "isn't built"],
  ])("refuses %s and writes nothing", async (_what, rta, error) => {
    tx.rtaDefinition.findUnique.mockResolvedValue(rta);
    expect(await newInserts("r197")).toEqual({ ok: false, status: 409, error: expect.stringContaining(error) });
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("won't mark a body built before its inserts are chosen", async () => {
    tx.rtaDefinition.findUnique.mockResolvedValue(body({ inserts: [] }));
    expect(await markBuilt("r197")).toMatchObject({ ok: false, status: 409 });
    expect(tx.rtaBuild.create).not.toHaveBeenCalled();
  });

  it("leaves a loading plan's line to be touched off, not built", async () => {
    tx.changeoverLine.findMany.mockResolvedValue([{ id: "l1", action: "READY", notes: [], plan: { id: "p1", status: "VERIFIED" } }]);
    tx.rtaDefinition.findUnique
      .mockResolvedValueOnce(body())
      .mockResolvedValueOnce(body({ builds: [current] }))
      .mockResolvedValueOnce(body({ builds: [{ ...current, status: "TORN_DOWN" }] }));
    expect((await newInserts("r197")).ok).toBe(true);
    const { data } = tx.changeoverLine.update.mock.calls[0][0];
    expect(data).toMatchObject({ action: "BUILD_TOUCH_OFF", status: "OPEN", needsBuild: false });
    expect(data.notes[0]).toMatch(/New inserts/);
    expect(tx.changeoverPlan.updateMany).toHaveBeenCalled();
  });

  it("saves nothing when the new build can't be made after all", async () => {
    tx.changeoverLine.findMany.mockResolvedValue([]);
    const work = vi.fn();
    tx.rtaDefinition.findUnique
      .mockResolvedValueOnce(body())
      .mockResolvedValueOnce(body({ builds: [current] }))
      // Someone else's build got in between.
      .mockResolvedValueOnce(body({ builds: [{ ...current, id: "b2" }] }));
    rolledBack.mockImplementation(work);
    expect(await newInserts("r197")).toMatchObject({ ok: false, status: 409 });
    expect(work).toHaveBeenCalledTimes(1);
  });
});
