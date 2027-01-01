import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolTableRow } from "@/lib/machine-connections/types";

const { tx } = vi.hoisted(() => ({
  tx: {
    changeoverPlan: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn(), count: vi.fn() },
    changeoverLine: { update: vi.fn(), count: vi.fn(), findMany: vi.fn(), createMany: vi.fn() },
    toolSlot: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    rtaBuild: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    rtaDefinition: { findMany: vi.fn() },
    machine: { findUniqueOrThrow: vi.fn() },
    machineReading: { findMany: vi.fn() },
    slotEvent: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  },
}));
const { reader } = vi.hoisted(() => ({ reader: { checked: null as boolean | null } }));
vi.mock("@/lib/changeover/checked", () => ({ readReader: () => null, checkedSince: () => reader.checked }));
// It has its own tests (changer.test.ts).
vi.mock("@/lib/machine/large", () => ({ largeInChanger: async () => new Set() }));
vi.mock("@/lib/db", () => ({ db: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));

import { IN_BY_HAND } from "@/lib/changeover/program-measures";
import { cancelDraft, clearPrepared, countOpenPlansWithoutId, createPlan, jobToolsMaybeIn, loadPlannerInputs, openPlanIds, startLoading, verifyLoadingPlans } from "@/lib/changeover/store";

const ready = {
  id: "l198",
  action: "READY",
  status: "OPEN",
  toolNumber: 198,
  rtaDefinitionId: "r198",
  rtaDefinition: { rtaNumber: 198 },
};
const dec = (n: number) => ({ toNumber: () => n });
const created = new Date("2026-12-01T10:00:00Z");
const build = (over: object = {}) => ({
  id: "b1",
  rtaDefinitionId: "r5",
  builtAt: new Date("2026-11-20T10:00:00Z"),
  lengthTrusted: true,
  needsTouchOff: false,
  measuredLengthMm: dec(112.347),
  lengthWearMm: dec(-0.03),
  diameterWearMm: dec(0),
  ...over,
});
const guestLine = {
  id: "l5",
  action: "BUILD_TOUCH_OFF",
  status: "OPEN",
  needsBuild: false,
  toolNumber: 5,
  rtaDefinitionId: "r5",
  rtaDefinition: { rtaNumber: 210 },
};
const draft = (lines: object[]) => ({ id: "p1", machineId: "m1", status: "DRAFT", errors: [], createdAt: created, lines });
const ownBuild = (rtaDefinitionId: string, over: object = {}) => ({
  rtaDefinitionId,
  needsTouchOff: false,
  lengthTrusted: false,
  measuredLengthMm: dec(95.59),
  ...over,
});
const reading = (pocket: ToolTableRow["pocket"]) => [{ toolNumber: 198, pocket, lengthMm: 95.59 } as ToolTableRow];
const poll = (pocket: ToolTableRow["pocket"]) =>
  verifyLoadingPlans(tx as unknown as Parameters<typeof verifyLoadingPlans>[0], "m1", reading(pocket), [], 0.05, new Date());

type SlotRow = { id: string; toolNumber: number; kind: string; rtaBuildId: string | null; assignedForPlanId: string | null; assignedForPlan: { status: string; title: string } | null };
const slotRow = (toolNumber: number, over: Partial<SlotRow> = {}): SlotRow => ({
  id: `s${toolNumber}`,
  toolNumber,
  kind: toolNumber <= 20 ? "FLEX" : "RESIDENT",
  rtaBuildId: null,
  assignedForPlanId: null,
  assignedForPlan: null,
  ...over,
});
/** The machine's slots as the database holds them; both slot queries read this. */
let slotTable: SlotRow[] = [];
const wired = () => {
  tx.toolSlot.findMany.mockImplementation(async (q: { where: { toolNumber: { in: number[] } } }) => slotTable.filter((s) => q.where.toolNumber.in.includes(s.toolNumber)));
  tx.toolSlot.findFirst.mockImplementation(async (q: { where: { toolNumber: number } }) => slotTable.find((s) => s.toolNumber === q.where.toolNumber) ?? null);
};

beforeEach(() => {
  vi.resetAllMocks();
  slotTable = [slotRow(198, { rtaBuildId: "b198" })];
  wired();
  tx.changeoverLine.findMany.mockResolvedValue([]);
  tx.machineReading.findMany.mockResolvedValue([]);
  tx.slotEvent.count.mockResolvedValue(0);
  reader.checked = null;
});

describe("a READY line", () => {
  it("isn't done just because loading started: the plan may be older than the carousel", async () => {
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([ready]));
    tx.rtaBuild.findMany.mockResolvedValue([build({ id: "b198", rtaDefinitionId: "r198" })]);
    expect(await startLoading("p1")).toEqual({ ok: true });
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.update.mock.calls[0][0].data).toMatchObject({ status: "LOADING" });
  });

  it("is done, and the plan verified, once a read shows the tool in the changer", async () => {
    slotTable = [slotRow(198, { rtaBuildId: "b198", rtaBuild: ownBuild("r198") } as Partial<SlotRow>)];
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p1", lines: [ready] }]);
    tx.changeoverLine.count.mockResolvedValue(1);
    await poll(null);
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.update).not.toHaveBeenCalled();
    tx.changeoverLine.count.mockResolvedValue(0);
    await poll("SPINDLE");
    expect(tx.changeoverLine.update.mock.calls[0][0].data).toMatchObject({ status: "DONE" });
    expect(tx.changeoverPlan.update.mock.calls[0][0].data).toMatchObject({ status: "VERIFIED" });
  });
});

describe("verifyLoadingPlans: a build waiting for its touch-off", () => {
  const touchLine = { ...ready, id: "lt", action: "BUILD_TOUCH_OFF", toolNumber: 53, rtaDefinitionId: "r53" };
  const run = async (slotBuild: object | null, measured: boolean) => {
    slotTable = [slotRow(53, { rtaBuildId: slotBuild ? "b53" : null, rtaBuild: slotBuild } as Partial<SlotRow>)];
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p1", lines: [touchLine] }]);
    tx.changeoverLine.count.mockResolvedValue(1);
    const changes = measured ? [{ type: "MEASURED" as const, toolNumber: 53, lengthMm: 142.2, previousLengthMm: 1 }] : [];
    await verifyLoadingPlans(tx as never, "m1", [{ toolNumber: 53, pocket: null, lengthMm: 142.2 } as ToolTableRow], changes, 0.05, new Date());
  };

  it("is done when a new length arrives and the slot's build is this RTA's and no longer waiting", async () => {
    await run(ownBuild("r53"), true);
    expect(tx.changeoverLine.update.mock.calls[0][0].data).toMatchObject({ status: "DONE", controlLengthMm: 142.2 });
  });

  it("is not done by a length that arrives while the slot is empty (a touch-off seen after 'taken apart')", async () => {
    await run(null, true);
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
  });

  it("is not done by a length that arrives with another RTA's build in the slot, or a build still waiting for its touch-off", async () => {
    await run(ownBuild("r99"), true);
    await run(ownBuild("r53", { needsTouchOff: true }), true);
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
  });

  it("is not done without a new length", async () => {
    await run(ownBuild("r53"), false);
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
  });

  describe("that the program measures", () => {
    const checkedAt = new Date("2026-12-30T21:12:22Z");
    const startedAt = new Date("2026-12-30T21:12:29Z");
    const loaded = async (over: { kind?: string; builtAt?: Date; manualTouchOff?: boolean; checked?: boolean | null } = {}) => {
      reader.checked = over.checked ?? null;
      slotTable = [slotRow(62, { rtaBuildId: "b62", kind: over.kind ?? "RESIDENT", rtaBuild: { ...ownBuild("r53"), builtAt: over.builtAt ?? new Date("2026-11-02T00:00:00Z") } } as Partial<SlotRow>)];
      const line = { ...touchLine, toolNumber: 62, manualTouchOff: over.manualTouchOff ?? false };
      tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p1", createdAt: checkedAt, loadingAt: startedAt, lines: [line] }]);
      tx.changeoverLine.count.mockResolvedValue(0);
      tx.slotEvent.count.mockResolvedValue(1);
      tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 62, pocket: "4", lengthMm: dec(0), readAt: new Date() }]);
      await verifyLoadingPlans(tx as never, "m1", [{ toolNumber: 62, pocket: 4, lengthMm: 0 } as ToolTableRow], [], 0.05, new Date());
    };
    const since = () => tx.slotEvent.count.mock.calls[0][0].where;

    it("is done, without a length, once it went in since Check", async () => {
      await loaded();
      expect(since()).toMatchObject({ slotId: "s62", type: "POCKET_IN", createdAt: { gte: checkedAt } });
      expect(tx.changeoverLine.update.mock.calls[0][0].data).toMatchObject({ status: "DONE", controlLengthMm: null });
      expect(tx.changeoverPlan.update.mock.calls[0][0].data).toMatchObject({ status: "VERIFIED" });
    });

    it("counts only since Start in a flex slot, and since it was built (again)", async () => {
      await loaded({ kind: "FLEX" });
      expect(since().createdAt).toEqual({ gte: startedAt });
      tx.slotEvent.count.mockClear();
      const rebuilt = new Date("2026-12-30T21:20:00Z");
      await loaded({ builtAt: rebuilt });
      expect(since().createdAt).toEqual({ gte: rebuilt });
    });

    it("isn't done when the reader has it as checked, or when it's touched off by hand", async () => {
      await loaded({ checked: true });
      await loaded({ manualTouchOff: true });
      expect(tx.changeoverLine.update).not.toHaveBeenCalled();
    });
  });

  it("says why a tool that's touched off by hand isn't done: released since Check", async () => {
    slotTable = [slotRow(198, { rtaBuildId: "b198", rtaBuild: ownBuild("r198") } as Partial<SlotRow>)];
    const big = { ...ready, manualTouchOff: true, notes: ["earlier note"] };
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p1", lines: [big] }]);
    tx.changeoverLine.count.mockResolvedValue(1);
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 198, pocket: "3", lengthMm: dec(95.59), readAt: new Date() }]);
    await poll(3); // the reader can't say
    expect(tx.changeoverLine.update.mock.calls.map((c) => c[0].data.notes)).toEqual([undefined]);
    tx.changeoverLine.update.mockClear();
    reader.checked = false;
    await poll(3);
    expect(tx.changeoverLine.update.mock.calls.map((c) => c[0].data)).toEqual([{ notes: ["earlier note", IN_BY_HAND] }]);
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p1", lines: [{ ...big, notes: ["earlier note", IN_BY_HAND] }] }]);
    await poll(3);
    expect(tx.changeoverLine.update).toHaveBeenCalledTimes(1);
  });

  it("a READY line whose offset was zeroed before Start never verifies", async () => {
    slotTable = [slotRow(198, { rtaBuildId: "b198", rtaBuild: ownBuild("r198") } as Partial<SlotRow>)];
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p1", lines: [ready] }]);
    tx.changeoverLine.count.mockResolvedValue(1);
    await verifyLoadingPlans(tx as never, "m1", [{ toolNumber: 198, pocket: 4, lengthMm: 0 } as ToolTableRow], [], 0.05, new Date());
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
  });
});

describe("startLoading: one guest, two plans", () => {
  const start = (elsewhere: object[], lines: object[] = [guestLine]) => {
    slotTable = [slotRow(5), slotRow(7), slotRow(6)];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft(lines));
    tx.rtaBuild.findMany.mockResolvedValue([build()]);
    tx.rtaBuild.findFirst.mockResolvedValue({ id: "b1" });
    tx.changeoverLine.findMany.mockResolvedValue(elsewhere);
    return startLoading("p1");
  };
  const other = (toolNumber: number, title = "Job B") => ({ rtaDefinitionId: "r5", toolNumber, plan: { title } });

  it("refuses when the same RTA has a line at a different tool number in another loading plan, and writes nothing", async () => {
    expect(await start([other(7)])).toEqual({
      ok: false,
      status: 409,
      error: "RTA #210 is already in T7 for another open plan (Job B). Close or cancel that one first.",
    });
    expect(tx.toolSlot.update).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.update).not.toHaveBeenCalled();
  });

  it("asks only about other plans that are loading or verified", async () => {
    await start([]);
    expect(tx.changeoverLine.findMany.mock.calls[0][0].where).toEqual({
      rtaDefinitionId: { in: ["r5"] },
      toolNumber: { not: null },
      planId: { not: "p1" },
      plan: { status: { in: ["LOADING", "VERIFIED"] } },
    });
  });

  it("goes ahead when the other plan has it at the same tool number, or has other RTAs", async () => {
    expect(await start([other(5)])).toEqual({ ok: true });
    expect(await start([{ ...other(7), rtaDefinitionId: "r99" }])).toEqual({ ok: true });
  });
});

describe("startLoading with a plan that's out of date", () => {
  const start = (lines: object[], builds: object[]) => {
    tx.changeoverPlan.findUnique.mockResolvedValue(draft(lines));
    tx.rtaBuild.findMany.mockResolvedValue(builds);
    return startLoading("p1");
  };
  const refused = async (lines: object[], builds: object[], who: string) => {
    const r = await start(lines, builds);
    expect(r).toEqual({
      ok: false,
      status: 409,
      error: `${who} changed since Check: rebuilt, taken apart or measured again. Cancel this plan and run Check again.`,
    });
    expect(tx.toolSlot.update).not.toHaveBeenCalled();
    expect(tx.toolSlot.updateMany).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.update).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    slotTable = [slotRow(5), slotRow(53, { rtaBuildId: "b198" })];
    tx.rtaBuild.findFirst.mockResolvedValue({ id: "b1" });
  });

  it("starts when nothing changed, and reads builds once", async () => {
    expect(await start([guestLine], [build()])).toEqual({ ok: true });
    expect(tx.rtaBuild.findMany).toHaveBeenCalledTimes(1);
    expect(tx.rtaBuild.findMany.mock.calls[0][0].where).toMatchObject({ rtaDefinitionId: { in: ["r5"] }, status: "BUILT" });
    expect(tx.changeoverPlan.update.mock.calls[0][0].data).toMatchObject({ status: "LOADING" });
  });

  it("refuses when the assembly was taken apart", async () => {
    await refused([guestLine], [], "T5 (RTA #210)");
  });

  it("refuses a READY line whose RTA was rebuilt after the plan was made", async () => {
    await refused([{ ...ready, toolNumber: 53, rtaDefinition: { rtaNumber: 53 } }], [build({ rtaDefinitionId: "r198", builtAt: new Date("2026-12-01T11:00:00Z") })], "T53 (RTA #53)");
  });

  it("names every changed tool once", async () => {
    const other = { ...ready, toolNumber: 53, rtaDefinitionId: "r53", rtaDefinition: { rtaNumber: 53 } };
    await refused([guestLine, other], [], "T5 (RTA #210) and T53 (RTA #53)");
  });
});

describe("startLoading: a READY or LOAD_POCKET line is only true while its slot holds that RTA's current build", () => {
  const line = (action: string) => ({ ...ready, action, toolNumber: 53, rtaDefinitionId: "r53", rtaDefinition: { rtaNumber: 53 } });
  const start = (action: string, slotHolds: string | null) => {
    slotTable = [slotRow(53, { rtaBuildId: slotHolds })];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([line(action)]));
    tx.rtaBuild.findMany.mockResolvedValue([build({ id: "b53", rtaDefinitionId: "r53" })]);
    return startLoading("p1");
  };

  it.each(["READY", "LOAD_POCKET"])("starts a %s line when the slot holds the current build", async (action) => {
    expect(await start(action, "b53")).toEqual({ ok: true });
  });

  it.each(["READY", "LOAD_POCKET"])("refuses a %s line when the slot holds another build or none, and writes nothing", async (action) => {
    for (const holds of ["b-other", null]) {
      expect(await start(action, holds)).toEqual({
        ok: false,
        status: 409,
        error: "T53 (RTA #53) changed since Check: rebuilt, taken apart or measured again. Cancel this plan and run Check again.",
      });
    }
    expect(tx.toolSlot.update).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.update).not.toHaveBeenCalled();
  });

  it("names a slot-mismatch tool and one taken apart together, once each", async () => {
    slotTable = [slotRow(53, { rtaBuildId: "b-other" }), slotRow(5)];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([guestLine, line("READY")]));
    tx.rtaBuild.findMany.mockResolvedValue([build({ id: "b53", rtaDefinitionId: "r53" })]);
    expect((await startLoading("p1")) as { error: string }).toMatchObject({ error: expect.stringMatching(/^T5 \(RTA #210\) and T53 \(RTA #53\) changed since Check/) });
  });
});

describe("startLoading: a guest going into a flex slot needs its own touch-off", () => {
  const touchOffLine = guestLine;
  const start = async (slotHolds: string | null, over: object) => {
    slotTable = [slotRow(5, { rtaBuildId: slotHolds })];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([touchOffLine]));
    tx.rtaBuild.findMany.mockResolvedValue([build(over)]);
    tx.rtaBuild.findFirst.mockResolvedValue({ id: "b1", ...over });
    expect(await startLoading("p1")).toEqual({ ok: true });
  };

  it("flags an untrusted build put into a slot that didn't hold it", async () => {
    await start(null, { lengthTrusted: false });
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { needsTouchOff: true } });
  });

  it("flags it when another tool was in the slot too (the slot's offset is that tool's)", async () => {
    await start("b-evicted", { lengthTrusted: false });
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { needsTouchOff: true } });
  });

  it("flags a trusted build too: its length isn't the one on the control", async () => {
    await start(null, { lengthTrusted: true });
    expect(tx.rtaBuild.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { needsTouchOff: true } });
  });

  it("leaves an untrusted build alone when it was already in that slot", async () => {
    await start("b1", { lengthTrusted: false });
    expect(tx.rtaBuild.update).not.toHaveBeenCalled();
  });
});

describe("startLoading: a flex slot another open plan holds", () => {
  const other = (status: string) => ({ status, title: "Job B" });
  const flexLine = (over: object = {}) => ({ ...guestLine, ...over });
  const start = (slot: Partial<SlotRow>, lines: object[] = [flexLine()]) => {
    slotTable = [slotRow(5, slot)];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft(lines));
    tx.rtaBuild.findMany.mockResolvedValue([build()]);
    tx.rtaBuild.findFirst.mockResolvedValue({ id: "b1" });
    return startLoading("p1");
  };

  it.each(["DRAFT", "LOADING", "VERIFIED"])("refuses when a %s plan holds it, and writes nothing", async (status) => {
    expect(await start({ assignedForPlanId: "p2", assignedForPlan: other(status) })).toEqual({
      ok: false,
      status: 409,
      error: "T5 is held by another open plan (Job B). Close or cancel that one first.",
    });
    expect(tx.toolSlot.update).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
    expect(tx.changeoverPlan.update).not.toHaveBeenCalled();
  });

  it("refuses a job tool (no build) the same way", async () => {
    const job = flexLine({ action: "JOB_BUILD", rtaDefinitionId: null, rtaDefinition: null });
    tx.rtaBuild.findMany.mockResolvedValue([]);
    slotTable = [slotRow(5, { assignedForPlanId: "p2", assignedForPlan: other("LOADING") })];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([job]));
    expect(await startLoading("p1")).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("T5 is held by another open plan (Job B)") });
  });

  it("goes ahead when the plan holding it is closed, is this plan, or nobody holds it", async () => {
    expect(await start({ assignedForPlanId: "p2", assignedForPlan: other("DONE") })).toEqual({ ok: true });
    expect(await start({ assignedForPlanId: "p2", assignedForPlan: other("CANCELLED") })).toEqual({ ok: true });
    expect(await start({ assignedForPlanId: "p1", assignedForPlan: other("DRAFT") })).toEqual({ ok: true });
    expect(await start({})).toEqual({ ok: true });
  });

  it("goes ahead when this plan's build is already in the slot", async () => {
    expect(await start({ rtaBuildId: "b1", assignedForPlanId: "p2", assignedForPlan: other("LOADING") })).toEqual({ ok: true });
  });

  it("doesn't check slots that aren't flex slots", async () => {
    slotTable = [slotRow(53, { kind: "RESIDENT", assignedForPlanId: "p2", assignedForPlan: other("LOADING") })];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([flexLine({ toolNumber: 53, action: "BUILD_TOUCH_OFF" })]));
    tx.rtaBuild.findMany.mockResolvedValue([build()]);
    expect(await startLoading("p1")).toEqual({ ok: true });
  });
});

describe("two drafts over one slot, started in either order", () => {
  // Draft A wants X in T5 (evicting guest G); draft B keeps G where it is. A made its draft first and holds T5.
  const G = "bG";
  const plans: Record<string, { status: string; title: string }> = {};
  let t5: SlotRow;
  const linesOf = (id: string) =>
    id === "pA"
      ? [{ ...guestLine, id: "lA", toolNumber: 5, rtaDefinitionId: "rX", rtaDefinition: { rtaNumber: 301 } }]
      : [{ ...ready, id: "lB", toolNumber: 5, rtaDefinitionId: "rG", rtaDefinition: { rtaNumber: 302 } }];
  const buildFor = (id: string) =>
    id === "pA"
      ? build({ id: "bX", rtaDefinitionId: "rX", measuredLengthMm: dec(112.3474) })
      : build({ id: G, rtaDefinitionId: "rG" });

  beforeEach(() => {
    plans.pA = { status: "DRAFT", title: "Job A" };
    plans.pB = { status: "DRAFT", title: "Job B" };
    t5 = slotRow(5, { rtaBuildId: G, assignedForPlanId: "pA", assignedForPlan: plans.pA });
    slotTable = [t5];
    tx.changeoverPlan.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      ...draft(linesOf(where.id)),
      id: where.id,
      status: plans[where.id].status,
      createdAt: new Date("2026-12-14T10:00:00Z"),
    }));
    tx.changeoverPlan.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
      plans[where.id].status = data.status;
    });
    tx.rtaBuild.findMany.mockImplementation(async ({ where }: { where: { rtaDefinitionId: { in: string[] } } }) =>
      where.rtaDefinitionId.in.map((r) => (r === "rX" ? buildFor("pA") : buildFor("pB"))),
    );
    tx.rtaBuild.findFirst.mockImplementation(async ({ where }: { where: { rtaDefinitionId: string } }) => (where.rtaDefinitionId === "rX" ? buildFor("pA") : buildFor("pB")));
    tx.toolSlot.update.mockImplementation(async ({ data }: { data: Partial<SlotRow> }) => {
      if (data.rtaBuildId !== undefined) t5.rtaBuildId = data.rtaBuildId;
      if (data.assignedForPlanId) {
        t5.assignedForPlanId = data.assignedForPlanId;
        t5.assignedForPlan = plans[data.assignedForPlanId];
      }
    });
  });

  it("B first: B keeps G in T5 and now holds it, so A can't take it from under B", async () => {
    expect(await startLoading("pB")).toEqual({ ok: true });
    expect(t5).toMatchObject({ rtaBuildId: G, assignedForPlanId: "pB" });
    expect(await startLoading("pA")).toEqual({
      ok: false,
      status: 409,
      error: "T5 is held by another open plan (Job B). Close or cancel that one first.",
    });
    expect(t5.rtaBuildId).toBe(G);
  });

  it("A first: A puts X in T5, and B's READY line for G is then out of date", async () => {
    expect(await startLoading("pA")).toEqual({ ok: true });
    expect(t5).toMatchObject({ rtaBuildId: "bX", assignedForPlanId: "pA" });
    tx.toolSlot.update.mockClear();
    expect(await startLoading("pB")).toEqual({
      ok: false,
      status: 409,
      error: "T5 (RTA #302) changed since Check: rebuilt, taken apart or measured again. Cancel this plan and run Check again.",
    });
    expect(tx.toolSlot.update).not.toHaveBeenCalled();
    expect(t5.rtaBuildId).toBe("bX");
  });

  it("A first, B holding G with a line to load: B is refused because A holds the slot", async () => {
    linesOf("pB");
    const loadG = { ...guestLine, id: "lB", toolNumber: 5, rtaDefinitionId: "rG", rtaDefinition: { rtaNumber: 302 } };
    tx.changeoverPlan.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      ...draft(where.id === "pA" ? linesOf("pA") : [loadG]),
      id: where.id,
      status: plans[where.id].status,
      createdAt: new Date("2026-12-14T10:00:00Z"),
    }));
    expect(await startLoading("pA")).toEqual({ ok: true });
    expect(await startLoading("pB")).toEqual({
      ok: false,
      status: 409,
      error: "T5 is held by another open plan (Job A). Close or cancel that one first.",
    });
  });
});

describe("making a plan: slots other open plans hold", () => {
  const input = { machineId: "m1", title: "Job", documentName: null, documentId: null, setups: [], tools: [] };
  const machineRow = { pocketCount: 30, flexFirst: 2, flexLast: 20, programMeasuresUpToMm: dec(10), lengthMatchTolMm: dec(0.05) };
  const jobTool = (n: number) => ({
    guid: `j${n}`,
    description: "job tool",
    toolNumber: n,
    unit: "MM",
    vendor: "",
    productId: null,
    stickoutMm: 20,
    geometry: { fusionType: "flat end mill", diameterMm: 6, flutes: 3 },
    setups: [],
    operations: 1,
  });

  beforeEach(() => {
    tx.machine.findUniqueOrThrow.mockResolvedValue(machineRow);
    tx.rtaDefinition.findMany.mockResolvedValue([]);
    tx.machineReading.findMany.mockResolvedValue([]);
    tx.changeoverLine.findMany.mockResolvedValue([]);
    tx.toolSlot.findMany.mockResolvedValue([2, 3].map((t) => ({ ...slotRow(t), rtaBuild: null, assignedAt: null })));
    tx.changeoverPlan.create.mockResolvedValue({ id: "p9" });
  });

  it("only takes slots that are free, already this plan's, or last held by a closed plan", async () => {
    await createPlan({ ...input, tools: [jobTool(1), jobTool(2)] as never });
    expect(tx.toolSlot.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.toolSlot.updateMany.mock.calls[0][0]).toEqual({
      where: {
        machineId: "m1",
        toolNumber: { in: [2, 3] },
        OR: [{ assignedForPlanId: null }, { assignedForPlanId: "p9" }, { assignedForPlan: { status: { in: ["DONE", "CANCELLED"] } } }],
      },
      data: { assignedForPlanId: "p9" },
    });
  });

  it("keeps each tool's own JSON, even for two copies on one number", async () => {
    const copies = [20, 40].map((stickoutMm) => ({ ...jobTool(5), stickoutMm, source: { stickoutMm } }));
    await createPlan({ ...input, tools: copies as never });
    const data = tx.changeoverLine.createMany.mock.calls[0][0].data as { stickoutMm: number; toolJson: unknown }[];
    expect(data.map((l) => [l.stickoutMm, l.toolJson])).toEqual([
      [20, { stickoutMm: 20 }],
      [40, { stickoutMm: 40 }],
    ]);
  });

  it("plans around a slot where any open plan has a line, even when the slot isn't assigned to it", async () => {
    tx.changeoverLine.findMany.mockResolvedValue([{ toolNumber: 2 }]);
    await createPlan({ ...input, tools: [jobTool(1)] as never });
    expect(tx.changeoverLine.createMany.mock.calls[0][0].data[0]).toMatchObject({ toolNumber: 3 });
  });
});

describe("loadPlannerInputs: heldByOpenPlan", () => {
  beforeEach(() => {
    tx.machine.findUniqueOrThrow.mockResolvedValue({ pocketCount: 30, flexFirst: 2, flexLast: 20, programMeasuresUpToMm: dec(10), lengthMatchTolMm: dec(0.05) });
    tx.rtaDefinition.findMany.mockResolvedValue([]);
    tx.machineReading.findMany.mockResolvedValue([]);
    tx.toolSlot.findMany.mockResolvedValue([
      { ...slotRow(5), rtaBuild: null, assignedAt: null },
      { ...slotRow(6), rtaBuild: null, assignedAt: null },
      { ...slotRow(7, { assignedForPlanId: "p2", assignedForPlan: { status: "LOADING", title: "x" } }), rtaBuild: null, assignedAt: null },
      { ...slotRow(8, { assignedForPlanId: "p3", assignedForPlan: { status: "DONE", title: "x" } }), rtaBuild: null, assignedAt: null },
    ]);
  });
  it("passes on what the reader says, and whether a build waiting for its touch-off went in since it was built", async () => {
    const builtAt = new Date("2026-12-30T20:55:00Z");
    const waiting = (needsTouchOff = true) => ({ id: "b", rtaDefinitionId: "r", needsTouchOff, builtAt, rtaDefinition: { stockingStatus: "PREBUILT" } });
    tx.toolSlot.findMany.mockResolvedValue([75, 78, 85, 90, 95].map((t) => ({ ...slotRow(t), rtaBuildId: "b", rtaBuild: waiting(t !== 85), assignedAt: new Date(builtAt.getTime() + (t === 95 ? 5000 : 0)) })));
    tx.machineReading.findMany.mockResolvedValue([75, 78, 85, 90, 95].map((t) => ({ toolNumber: t, pocket: t === 90 ? null : "4", lengthMm: dec(127), readAt: new Date() })));
    tx.slotEvent.findMany.mockResolvedValue([
      { slotId: "s75", createdAt: new Date(builtAt.getTime() - 1000) },
      { slotId: "s78", createdAt: new Date(builtAt.getTime() + 1000) },
      { slotId: "s95", createdAt: new Date(builtAt.getTime() + 1000) }, // before the RTA was moved to T95
    ]);
    reader.checked = true;
    const { slots } = await loadPlannerInputs(tx as never, "m1");
    expect(slots.map((s) => [s.toolNumber, s.wentInSinceBuilt, s.checked])).toEqual([[75, false, true], [78, true, true], [85, false, true], [90, false, true], [95, false, true]]);
    expect(tx.slotEvent.findMany.mock.calls[0][0].where).toEqual({ slotId: { in: ["s75", "s78", "s95"] }, type: "POCKET_IN" });
  });

  const held = async () => (await loadPlannerInputs(tx as never, "m1")).slots.map((s) => [s.toolNumber, s.heldByOpenPlan]);

  it("is true for a slot an open plan has a line at, with one query for those lines", async () => {
    tx.changeoverLine.findMany.mockResolvedValue([{ toolNumber: 6 }]);
    expect(await held()).toEqual([[5, false], [6, true], [7, true], [8, false]]);
    expect(tx.changeoverLine.findMany).toHaveBeenCalledTimes(1);
    expect(tx.changeoverLine.findMany.mock.calls[0][0].where).toEqual({
      toolNumber: { not: null },
      plan: { machineId: "m1", status: { in: ["DRAFT", "LOADING", "VERIFIED"] } },
    });
  });

  it("is false when no open plan has a line there and the slot's plan is closed", async () => {
    tx.changeoverLine.findMany.mockResolvedValue([]);
    expect(await held()).toEqual([[5, false], [6, false], [7, true], [8, false]]);
  });
});

describe("what the panel changes about a plan", () => {
  it("replaces only a plan that's still a draft, so a machine being loaded keeps its numbers", async () => {
    tx.changeoverPlan.updateMany.mockResolvedValue({ count: 1 });
    expect(await cancelDraft("p1")).toEqual({ ok: true });
    expect(tx.changeoverPlan.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "p1", status: "DRAFT" }, data: { status: "CANCELLED" } });
    tx.changeoverPlan.updateMany.mockResolvedValue({ count: 0 });
    expect(await cancelDraft("p1")).toMatchObject({ ok: false, status: 409 });
  });

  it("stops counting an open plan as prepared before writing, and refuses a closed one", async () => {
    tx.changeoverPlan.updateMany.mockResolvedValue({ count: 1 });
    expect(await clearPrepared("p1")).toEqual({ ok: true });
    expect(tx.changeoverPlan.updateMany).toHaveBeenLastCalledWith({ where: { id: "p1", status: { in: ["DRAFT", "LOADING", "VERIFIED"] } }, data: { preparedAt: null } });
    tx.changeoverPlan.updateMany.mockResolvedValue({ count: 0 });
    expect(await clearPrepared("p1")).toMatchObject({ ok: false, status: 409 });
  });

  it("finds a document's open plans by its id", async () => {
    tx.changeoverPlan.findMany.mockResolvedValue([{ id: "p2" }, { id: "p1" }]);
    expect(await openPlanIds("urn:1")).toEqual(["p2", "p1"]);
    expect(tx.changeoverPlan.findMany.mock.calls.at(-1)![0]).toMatchObject({ where: { documentId: "urn:1" } });
    tx.changeoverPlan.count.mockResolvedValue(1);
    expect(await countOpenPlansWithoutId("Job")).toBe(1);
    expect(tx.changeoverPlan.count).toHaveBeenCalledWith({ where: { documentId: null, documentName: "Job", status: { in: ["DRAFT", "LOADING", "VERIFIED"] } } });
  });
});

describe("startLoading: job tools", () => {
  const job = (over: object = {}) => ({ ...ready, id: "lj", action: "JOB_BUILD", status: "DONE", toolNumber: 3, needsBuild: false, notes: ["Already in and touched off as T3 for this job: 178.20 mm."], rtaDefinitionId: null, rtaDefinition: null, controlLengthMm: dec(178.2), ...over });
  const start = async (line: object, { pocket = "6" as string | null, lengthMm = 178.2, readAgo = 5_000, error = null as string | null, wentIn = false } = {}) => {
    slotTable = [slotRow(3)];
    tx.changeoverPlan.findUnique.mockResolvedValue(draft([line]));
    tx.machine.findUniqueOrThrow.mockResolvedValue({ lastGoodPollAt: new Date(Date.now() - readAgo), lastPollError: error });
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 3, pocket, lengthMm: dec(lengthMm) }]);
    tx.slotEvent.findMany.mockResolvedValue(wentIn ? [{ slot: { toolNumber: 3 } }] : []);
    return startLoading("p1");
  };

  it("starts while the control shows just what Check said", async () => {
    expect(await start(job())).toEqual({ ok: true });
    expect(await start(job({ status: "OPEN", controlLengthMm: null }), { lengthMm: 118.19 })).toEqual({ ok: true });
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
  });

  it.each([
    ["was taken out", { pocket: null }, "T3 changed in the machine since Check. Cancel this plan and run Check again."],
    ["went in since Check", { wentIn: true }, "T3 changed in the machine"],
    ["has another length", { lengthMm: 177.9 }, "T3 changed in the machine"],
    ["was last read days ago", { readAgo: 4 * 24 * 3600_000 }, "hasn't been read in the last 2 minutes"],
    ["can't be read", { error: "Can't reach it" }, "hasn't been read in the last 2 minutes"],
  ])("refuses, and writes nothing, when a loaded one %s", async (_what, over, error) => {
    expect(await start(job(), over)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining(error) });
    expect(tx.changeoverPlan.update).not.toHaveBeenCalled();
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
    expect(tx.slotEvent.create).not.toHaveBeenCalled();
  });

  it("refuses when one was released by hand since Check, unless the person vouched for it", async () => {
    reader.checked = false;
    expect(await start(job())).toMatchObject({ ok: false, error: expect.stringContaining("T3 changed in the machine") });
    expect(await start(job({ notes: ["You confirmed it's in the machine."] }))).toEqual({ ok: true });
    reader.checked = null;
    expect(await start(job())).toEqual({ ok: true });
  });

  it("needs the reader's word for one that's only in because of it", async () => {
    const on = (note: string) => job({ notes: [...job().notes, note] });
    for (const note of ["Recognized by its number and length: 0.15 mm longer", "It was loaded for this job's last changeover and touched off after that."]) {
      reader.checked = null;
      expect(await start(on(note))).toMatchObject({ ok: false, error: expect.stringContaining("The tool reader can't tell right now whether T3") });
      reader.checked = true;
      expect(await start(on(note))).toEqual({ ok: true });
    }
    reader.checked = null;
  });

  it("starts one that's still to build while the machine can't be read, and notes that on it", async () => {
    const line = job({ status: "OPEN", needsBuild: true, notes: [], controlLengthMm: null });
    expect(await start(line)).toEqual({ ok: true });
    expect(tx.changeoverLine.update).not.toHaveBeenCalled();
    expect(await start(line, { error: "Can't reach it" })).toEqual({ ok: true });
    expect(tx.changeoverLine.update.mock.calls.map((c) => c[0])).toEqual([{ where: { id: "lj" }, data: { notes: ["Started while the machine couldn't be read."] } }]);
  });
});

describe("making a plan for a document whose changeover was cancelled", () => {
  const loadingAt = new Date("2026-12-19T19:05:09.669Z");
  const toolJson = { type: "drill", unit: "inches", geometry: { LB: 3 } };
  const tool = { guid: "drill", toolNumber: 2, description: "7/32 Drill", unit: "INCH", vendor: null, productId: null, stickoutMm: 76.2, holder: null, setups: [], operations: 1, geometry: { diameterMm: 7.14, fusionType: "drill", flutes: 2 }, source: toolJson };
  const flex = (toolNumber: number) => ({ ...slotRow(toolNumber), rtaBuild: null, assignedAt: null });
  const event = (type: string, s: number, lengthMm: object | null = null) => ({ slotId: "s2", type, createdAt: new Date(loadingAt.getTime() + s * 1000), lengthMm });
  const make = async (documentId: string | null) => {
    tx.machine.findUniqueOrThrow.mockResolvedValue({ pocketCount: 30, flexFirst: 2, flexLast: 20, programMeasuresUpToMm: dec(10), lengthMatchTolMm: dec(0.05), lastGoodPollAt: new Date(), lastPollError: null });
    tx.rtaDefinition.findMany.mockResolvedValue([]);
    tx.toolSlot.findMany.mockResolvedValue([flex(2), flex(3)]);
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 2, pocket: "6", lengthMm: dec(178.2), lengthWearMm: dec(0), diameterWearMm: dec(0) }]);
    tx.changeoverLine.findMany.mockImplementation(async (q: { where: { action?: string } }) => (q.where.action === "JOB_BUILD" ? [{ toolNumber: 2, fusionGuid: "drill", toolJson, notes: [], plan: { loadingAt, closedAt: new Date(loadingAt.getTime() + 1000_000) } }] : []));
    tx.slotEvent.findMany.mockResolvedValue([event("MEASURED", 900, dec(178.2)), event("POCKET_IN", 700), event("ASSIGN", 0)]);
    tx.changeoverPlan.create.mockResolvedValue({ id: "p2" });
    await createPlan({ machineId: "m1", title: "Job", documentName: "Job", documentId, setups: [], tools: [tool as never] });
    return tx.changeoverLine.createMany.mock.calls[0][0].data[0];
  };

  it("saves a loaded and measured job tool as done, at its number", async () => {
    expect(await make("urn:1")).toMatchObject({ toolNumber: 2, action: "JOB_BUILD", needsBuild: false, status: "DONE", controlLengthMm: 178.2 });
    const asked = tx.changeoverLine.findMany.mock.calls.map((c) => c[0].where).find((w) => w.action === "JOB_BUILD");
    expect(asked).toMatchObject({ disposition: null, plan: { machineId: "m1", documentId: "urn:1", status: "CANCELLED", loadingAt: { not: null } } });
  });

  it("looks nothing up for a document without an id", async () => {
    const line = await make(null);
    expect(line).toMatchObject({ toolNumber: 3, needsBuild: true });
    expect(line).not.toHaveProperty("status");
    expect(tx.slotEvent.findMany).not.toHaveBeenCalled();
  });
});

describe("what the person says about a job tool in the machine", () => {
  const asked = new Date("2026-12-20T06:29:00Z");
  const toolJson = (stickout = 3) => ({ type: "drill", unit: "inches", geometry: { LB: stickout } });
  const tool = (over: object = {}) => ({ guid: "g", toolNumber: 2, description: ".093", unit: "INCH", vendor: null, productId: null, stickoutMm: 76.2, holder: null, setups: [], operations: 1, geometry: { diameterMm: 2.36, fusionType: "drill", flutes: 2 }, source: toolJson(), ...over });
  const draftLine = { id: "l2", toolNumber: 8, documentToolNumber: 2, fusionGuid: "g", toolJson: toolJson(), notes: [], disposition: null, controlLengthMm: null, plan: { createdAt: asked, documentId: "urn:1" } };
  const yes = (over: object = {}, plan: object = {}) => ({ ...draftLine, toolNumber: 2, notes: ["You confirmed it's in the machine."], controlLengthMm: dec(120.771), ...over, plan: { ...draftLine.plan, ...plan } });
  const no = (over: object = {}, plan: object = {}) => ({ ...draftLine, notes: ["You said the tool in T2 isn't this one."], ...over, plan: { ...draftLine.plan, ...plan } });
  const tick = { alreadyIn: [{ lineId: "l2", toolNumber: 2, lengthMm: 120.771 }] };
  const later = { createdAt: new Date(asked.getTime() + 60_000) };

  const make = async (o: { say?: object; answers?: object[]; tools?: object[]; events?: object[] }) => {
    tx.machine.findUniqueOrThrow.mockResolvedValue({ pocketCount: 30, flexFirst: 2, flexLast: 20, programMeasuresUpToMm: dec(10), lengthMatchTolMm: dec(0.05), lastGoodPollAt: new Date(), lastPollError: null });
    tx.rtaDefinition.findMany.mockResolvedValue([]);
    tx.toolSlot.findMany.mockResolvedValue([2, 3].map((t) => ({ ...slotRow(t), rtaBuild: null, assignedAt: null })));
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 2, pocket: "3", lengthMm: dec(120.771), lengthWearMm: dec(0), diameterWearMm: dec(0) }]);
    tx.changeoverLine.findMany.mockImplementation(async (q: { where: { notes?: object; id?: { in: string[] } } }) => {
      if (q.where.notes) return o.answers ?? [];
      return q.where.id ? [draftLine].filter((l) => q.where.id!.in.includes(l.id)) : [];
    });
    tx.slotEvent.findMany.mockResolvedValue(o.events ?? []);
    tx.changeoverPlan.create.mockResolvedValue({ id: "p9" });
    await createPlan({ machineId: "m1", title: "Job", documentName: "Job", documentId: "urn:1", setups: [], tools: (o.tools ?? [tool()]) as never, ...o.say });
    return tx.changeoverLine.createMany.mock.calls.at(-1)![0].data as { toolNumber: number; documentToolNumber: number; status?: string; notes: string[]; needsBuild: boolean; controlLengthMm?: number }[];
  };

  it("keeps a ticked tool at its number, touched off, with the length as the record", async () => {
    const [l] = await make({ say: tick });
    expect(l).toMatchObject({ toolNumber: 2, needsBuild: false, status: "DONE", controlLengthMm: 120.771 });
    expect(l.notes).toContain("You confirmed it's in the machine.");
  });

  it.each<[string, Parameters<typeof make>[0]]>([
    ["the tool was changed in Fusion since", { say: tick, tools: [tool({ source: toolJson(2) })] }],
    ["it has another number in the document now", { say: tick, tools: [tool({ toolNumber: 5 })] }],
    ["another tool shares the number", { say: tick, tools: [tool(), tool({ guid: "h" })] }],
    ["it's another draft's line", { say: { alreadyIn: [{ ...tick.alreadyIn[0], lineId: "lx" }] } }],
    ["a tool went in since", { say: tick, events: [{ slotId: "s2", type: "POCKET_IN", createdAt: later.createdAt, lengthMm: null }] }],
  ])("doesn't take it when %s", async (_why, o) => {
    const [l] = await make(o);
    expect(l).toMatchObject({ toolNumber: 3, needsBuild: true });
    expect(l.notes).not.toContain("You confirmed it's in the machine.");
  });

  it("remembers the newest answer for a number, whichever document or tool it was about", async () => {
    expect((await make({ answers: [yes()] }))[0]).toMatchObject({ toolNumber: 2, status: "DONE" });
    for (const newer of [no({}, later), yes({ fusionGuid: "h" }, later), yes({ fusionGuid: "h" }, { ...later, documentId: "urn:2" }), no({ fusionGuid: "h" }, { ...later, documentId: "urn:2" })]) {
      expect((await make({ answers: [newer, yes()] }))[0]).toMatchObject({ toolNumber: 3, needsBuild: true });
    }
    expect((await make({ answers: [yes({}, later), no()] }))[0]).toMatchObject({ toolNumber: 2 });
  });

  it("notes 'It isn't' on the tool's own line", async () => {
    const [l] = await make({ say: { notIn: [{ fusionGuid: "g", toolNumber: 2 }] }, answers: [yes()] });
    expect(l).toMatchObject({ toolNumber: 3, needsBuild: true });
    expect(l.notes).toContain("You said the tool in T2 isn't this one.");
  });
});

describe("a job tool the app recognizes in the machine", () => {
  const inAt = new Date("2026-12-19T20:10:07Z");
  const day = 24 * 3600_000;
  const toolJson = (gaugeIn: number, diameterIn = 0.093) => ({ guid: "g", type: "drill", unit: "inches", description: ".093", "post-process": { number: 2 }, geometry: { DC: diameterIn, LB: 0.75, assemblyGaugeLength: gaugeIn } });
  const tool = { guid: "g", toolNumber: 2, description: ".093", unit: "INCH", vendor: null, productId: null, stickoutMm: 19.05, holder: null, setups: [], operations: 1, geometry: { diameterMm: 2.36, fusionType: "drill", flutes: 2 }, source: toolJson(4.75) };
  const at = (type: string, days: number, rtaBuildId: string | null = null) => ({ slotId: "s2", type, createdAt: new Date(inAt.getTime() + days * day), lengthMm: null, rtaBuildId });
  const rival = (plan: object = {}, over: object = {}) => ({ controlLengthMm: null, toolNumber: 9, documentToolNumber: 2, fusionGuid: "h", toolJson: toolJson(4.74, 0.125), ...over, plan: { createdAt: new Date(inAt.getTime() - day), loadingAt: null, preparedAt: null, documentId: "urn:2", ...plan } });

  const make = async (o: { checked?: boolean | null; rivals?: object[]; events?: object[]; answers?: object[]; tools?: object[] } = {}) => {
    reader.checked = o.checked === undefined ? true : o.checked;
    tx.machine.findUniqueOrThrow.mockResolvedValue({ pocketCount: 30, flexFirst: 2, flexLast: 20, programMeasuresUpToMm: dec(10), lengthMatchTolMm: dec(0.05), lastGoodPollAt: new Date(), lastPollError: null });
    tx.rtaDefinition.findMany.mockResolvedValue([]);
    tx.toolSlot.findMany.mockResolvedValue([2, 3].map((t) => ({ ...slotRow(t), rtaBuild: null, assignedAt: null })));
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 2, pocket: "3", lengthMm: dec(120.771), lengthWearMm: dec(0), diameterWearMm: dec(0), readAt: new Date() }]);
    tx.changeoverLine.findMany.mockImplementation(async (q: { where: { OR?: object; notes?: object } }) => (q.where.OR ? (o.rivals ?? []) : q.where.notes ? (o.answers ?? []) : []));
    tx.slotEvent.findMany.mockResolvedValue(o.events ?? [at("POCKET_IN", 0)]);
    tx.changeoverPlan.create.mockResolvedValue({ id: "p9" });
    await createPlan({ machineId: "m1", title: "Job", documentName: "Job", documentId: "urn:1", setups: [], tools: (o.tools ?? [tool]) as never });
    reader.checked = null;
    return tx.changeoverLine.createMany.mock.calls.at(-1)![0].data[0] as { toolNumber: number; notes: string[] };
  };

  it("keeps its number, touched off, and says why", async () => {
    const l = await make();
    expect(l).toMatchObject({ toolNumber: 2, needsBuild: false, status: "DONE", controlLengthMm: 120.771 });
    expect(l.notes).toEqual(["Already in and touched off as T2 for this job: 120.77 mm.", "Recognized by its number and length: 0.12 mm longer than in Fusion, and not released by hand since it was touched off."]);
  });

  it("doesn't when it may have been released, or two of the document's tools have the number", async () => {
    for (const o of [{ checked: false }, { checked: null }, { tools: [tool, { ...tool, guid: "h" }] }]) expect((await make(o)).notes.join()).not.toContain("Recognized");
  });

  it("minds other jobs' tools checked from two weeks before it went in", async () => {
    const before = (days: number) => ({ createdAt: new Date(inAt.getTime() - days * day) });
    expect(await make({ rivals: [rival()] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ rivals: [rival(before(13))] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ rivals: [rival(before(15))] })).toMatchObject({ toolNumber: 2 });
    // At just this length, it was that one, however long ago.
    expect(await make({ rivals: [rival(before(40), { toolNumber: 2, toolJson: toolJson(4.5, 0.125), controlLengthMm: dec(120.771) })] })).toMatchObject({ toolNumber: 3 });
  });

  it("minds what it was loaded with, also after another changeover was started and nothing loaded", async () => {
    const loadedAt = new Date(inAt.getTime() - 20 * day);
    // 3 mm over Fusion: fine for one that was loaded, too much for one that wasn't.
    const loaded = rival({ createdAt: loadedAt, loadingAt: loadedAt }, { toolNumber: 2, toolJson: toolJson(4.638, 0.125) });
    expect(await make({ events: [at("POCKET_IN", 0), at("ASSIGN", -20)], rivals: [loaded] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ events: [at("ASSIGN", 5), at("POCKET_IN", 0), at("ASSIGN", -20)], rivals: [loaded] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ events: [at("POCKET_IN", 0), at("ASSIGN", -5), at("ASSIGN", -20)], rivals: [loaded] })).toMatchObject({ toolNumber: 2 });
  });

  it("doesn't take a library tool that a cancelled changeover moved out of the number", async () => {
    expect(await make({ events: [at("RELEASE", 1, "b1"), at("POCKET_IN", 0, "b1")] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ events: [at("POCKET_IN", 0), at("RELEASE", -1, "b1")] })).toMatchObject({ toolNumber: 2 });
  });

  it("remembers this job's 'It isn't' after another job answered about the number", async () => {
    const said = (days: number, documentId: string, note: string) => ({ toolNumber: 2, fusionGuid: "x", toolJson: {}, notes: [note], disposition: null, controlLengthMm: null, plan: { createdAt: at("", days).createdAt, documentId } });
    const no = "You said the tool in T2 isn't this one.";
    expect(await make({ answers: [said(2, "urn:2", no), said(1, "urn:1", no)] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ answers: [said(2, "urn:2", "You confirmed it's in the machine."), said(1, "urn:1", no)] })).toMatchObject({ toolNumber: 3 });
    expect(await make({ answers: [said(2, "urn:2", no)] })).toMatchObject({ toolNumber: 2 });
    expect(await make({ answers: [said(1, "urn:1", no)], events: [at("POCKET_IN", 2)] })).toMatchObject({ toolNumber: 2 });
  });

  it("minds the number Check picked for a tool only once it was used", async () => {
    const picked = { toolNumber: 2, documentToolNumber: 5 };
    expect(await make({ rivals: [rival({}, picked)] })).toMatchObject({ toolNumber: 2 });
    expect(await make({ rivals: [rival({ preparedAt: inAt }, picked)] })).toMatchObject({ toolNumber: 3 });
  });
});

describe("jobToolsMaybeIn", () => {
  const look = async (over: { slot?: object; pocket?: string | null; lengthMm?: number; readAgo?: number; others?: object[]; events?: object[] } = {}) => {
    tx.machine.findUniqueOrThrow.mockResolvedValue({ lastGoodPollAt: new Date(Date.now() - (over.readAgo ?? 5_000)), lastPollError: null });
    tx.toolSlot.findMany.mockResolvedValue([{ ...slotRow(2), ...over.slot }]);
    tx.machineReading.findMany.mockResolvedValue([{ toolNumber: 2, pocket: over.pocket === undefined ? "3" : over.pocket, lengthMm: dec(over.lengthMm ?? 120.771) }]);
    tx.changeoverLine.findMany.mockResolvedValue(over.others ?? []);
    tx.slotEvent.findMany.mockResolvedValue(over.events ?? []);
    return (await jobToolsMaybeIn({ id: "p1", machineId: "m1" }, [2])).get(2);
  };
  const ev = (type: string, minute: number) => ({ slotId: "s2", type, createdAt: new Date(Date.UTC(2026, 11, 20, 6, minute)) });

  it("asks about a tool the app doesn't know, also at a number this draft holds", async () => {
    expect(await look()).toEqual({ lengthMm: 120.771, olderLength: false });
    expect(await look({ slot: { assignedForPlanId: "p1", assignedForPlan: { id: "p1", status: "DRAFT" } } })).toBeDefined();
  });

  it("doesn't ask when it can't be one, or the machine isn't being read", async () => {
    for (const o of [{ slot: { rtaBuildId: "b" } }, { slot: { kind: "RESIDENT" } }, { slot: { assignedForPlanId: "p2", assignedForPlan: { id: "p2", status: "LOADING" } } }, { others: [{ toolNumber: 2 }] }, { pocket: null }, { lengthMm: 0 }, { readAgo: 600_000 }]) {
      expect(await look(o)).toBeUndefined();
    }
  });

  it("says when the length is from before the tool went in", async () => {
    expect((await look({ events: [ev("POCKET_IN", 10), ev("MEASURED", 5)] }))?.olderLength).toBe(true);
    expect((await look({ events: [ev("POCKET_IN", 5), ev("MEASURED", 5)] }))?.olderLength).toBe(false);
  });
});
