import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { tx } = vi.hoisted(() => ({
  tx: {
    componentItem: { findFirst: vi.fn(), update: vi.fn(), aggregate: vi.fn() },
    binAssignment: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  },
}));
const { mockTransaction } = vi.hoisted(() => ({ mockTransaction: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mockTransaction, componentItem: tx.componentItem, binAssignment: tx.binAssignment } }));

import { handOver, keepStocking, listFreeBins, listSmallBins, stopStocking, takeBin } from "./bins";
import { oversizeBin, smallBin } from "./small-bins";

const cutter = (ct: number, over: object = {}) => ({
  id: `c${ct}`,
  cuttingToolNumber: ct,
  status: "ACTIVE",
  supersededBy: null,
  supersedes: [],
  binAssignments: [{ id: `b${ct}`, binNumber: ct }],
  ...over,
});
const holds = (c: object | null) => tx.binAssignment.findFirst.mockResolvedValue(c && { item: c });
const wroteNothing = () => {
  expect(tx.componentItem.update).not.toHaveBeenCalled();
  expect(tx.binAssignment.updateMany).not.toHaveBeenCalled();
  expect(tx.binAssignment.create).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  mockTransaction.mockImplementation((work: (t: typeof tx) => unknown) => work(tx));
  tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 305 } });
  tx.componentItem.findFirst.mockResolvedValue(cutter(305));
  tx.binAssignment.findMany.mockResolvedValue([]);
});

describe("takeBin", () => {
  it("retires the cutter in the bin, frees the taker's own bin, then moves it in", async () => {
    holds(cutter(171));
    expect(await takeBin("c305", { bin: 171, holder: 171, useUpFirst: false })).toEqual({ ok: true, bin: 171 });
    expect(tx.componentItem.update).toHaveBeenCalledWith({
      where: { id: "c171" },
      data: expect.objectContaining({ status: "RETIRED", supersededById: "c305", storageLocation: null }),
    });
    const ended = tx.binAssignment.updateMany.mock.calls.map(([a]) => [a.where.itemId, a.data.endReason]);
    expect(ended).toEqual([["c171", "replaced by CT #305"], ["c305", "moved to bin 171"]]);
    expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: 171, itemId: "c305", status: "OPEN" }) });
  });

  it("only holds the bin when the old cutter is used up first", async () => {
    holds(cutter(171));
    expect(await takeBin("c305", { bin: 171, holder: 171, useUpFirst: true })).toEqual({ ok: true, bin: 305 });
    expect(tx.componentItem.update).toHaveBeenCalledWith({ where: { id: "c171" }, data: { status: "PHASING_OUT", supersededById: "c305" } });
    expect(tx.binAssignment.updateMany).not.toHaveBeenCalled();
    expect(tx.binAssignment.create).not.toHaveBeenCalled();
  });

  it("moves a cutter into a free small bin and frees its own", async () => {
    holds(null);
    expect(await takeBin("c305", { bin: smallBin(3), holder: null, useUpFirst: false })).toEqual({ ok: true, bin: smallBin(3) });
    expect(tx.binAssignment.updateMany.mock.calls.map(([a]) => a.data.endReason)).toEqual(["moved to bin S3"]);
    expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: smallBin(3), itemId: "c305" }) });
  });

  it("moves a big cutter into an O bin, frees its 2x3, and drops the old note of where it's kept", async () => {
    holds(null);
    expect(await takeBin("c305", { bin: oversizeBin(1), holder: null, useUpFirst: false })).toEqual({ ok: true, bin: oversizeBin(1) });
    expect(tx.binAssignment.updateMany.mock.calls[0][0]).toMatchObject({ where: { itemId: "c305", status: "OPEN" }, data: { endReason: "moved to bin O1" } });
    expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: oversizeBin(1), itemId: "c305" }) });
    expect(tx.componentItem.update).toHaveBeenCalledWith({ where: { id: "c305" }, data: expect.objectContaining({ storageLocation: null }) });
  });

  it("refuses an O bin there isn't yet", async () => {
    holds(null);
    expect(await takeBin("c305", { bin: oversizeBin(11), holder: null, useUpFirst: false })).toMatchObject({ ok: false, error: "There's no bin O11 yet." });
    wroteNothing();
  });

  it("refuses a small bin there isn't yet", async () => {
    holds(null);
    expect(await takeBin("c305", { bin: smallBin(16), holder: null, useUpFirst: false })).toMatchObject({ ok: false, error: "There's no bin S16 yet." });
    wroteNothing();
  });

  it("takes a free bin without retiring anything", async () => {
    holds(null);
    expect(await takeBin("c305", { bin: 171, holder: null, useUpFirst: false })).toEqual({ ok: true, bin: 171 });
    expect(tx.componentItem.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "RETIRED" }) }));
  });

  it.each([
    ["another cutter is in the bin now", cutter(200), 171, 171],
    ["the bin is free now", null, 171, 171],
    ["a cutter is in a bin that looked free", cutter(171), 171, null],
    ["the bin is held for another cutter", cutter(171, { status: "PHASING_OUT", supersededBy: { cuttingToolNumber: 210 } }), 171, 171],
    ["the bin is past the last CT #", null, 306, null],
    ["it's already in that bin", cutter(305), 305, 305],
  ])("changes nothing when %s", async (_why, inBin, bin, holder) => {
    holds(inBin);
    expect(await takeBin("c305", { bin, holder, useUpFirst: false })).toMatchObject({ ok: false, status: 409 });
    wroteNothing();
  });

  it.each([
    ["is being used up", { status: "PHASING_OUT" }],
    ["is already waiting for a bin", { supersedes: [{ cuttingToolNumber: 88, binAssignments: [] }] }],
  ])("changes nothing when the taker %s", async (_why, over) => {
    tx.componentItem.findFirst.mockResolvedValue(cutter(305, over));
    holds(cutter(171));
    expect(await takeBin("c305", { bin: 171, holder: 171, useUpFirst: false })).toMatchObject({ ok: false, status: 409 });
    wroteNothing();
  });

  it("asks for a reload when someone else took the bin at the same moment", async () => {
    mockTransaction.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await takeBin("c305", { bin: 171, holder: 171, useUpFirst: false })).toMatchObject({ ok: false, status: 409 });
  });
});

describe("handOver, keepStocking, stopStocking", () => {
  const old = cutter(171, { status: "PHASING_OUT", supersededBy: { id: "c305", cuttingToolNumber: 305 } });

  it("gives the bin to the waiting cutter once the old one is used up", async () => {
    tx.componentItem.findFirst.mockResolvedValueOnce(old).mockResolvedValueOnce(cutter(305));
    expect(await handOver("c171")).toEqual({ ok: true, bin: 171 });
    expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: 171, itemId: "c305" }) });
  });

  it("hands over nothing when no cutter is waiting", async () => {
    tx.componentItem.findFirst.mockResolvedValue(cutter(171));
    expect(await handOver("c171")).toMatchObject({ ok: false, status: 409 });
    wroteNothing();
  });

  it("lets go of the replacement when the old cutter is kept", async () => {
    tx.componentItem.findFirst.mockResolvedValue(old);
    expect(await keepStocking("c171")).toEqual({ ok: true, bin: 171 });
    expect(tx.componentItem.update).toHaveBeenCalledWith({ where: { id: "c171" }, data: { status: "ACTIVE", supersededById: null } });
  });

  it("retires a cutter with no replacement and frees its bin", async () => {
    expect(await stopStocking("c305")).toEqual({ ok: true, bin: null });
    expect(tx.binAssignment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ENDED", endReason: "retired" }) }));
  });

  it.each([
    ["it's retired", { status: "RETIRED" }],
    ["another cutter waits for its bin", { status: "PHASING_OUT" }],
    ["it's waiting for a bin", { supersedes: [{ cuttingToolNumber: 88, binAssignments: [] }] }],
  ])("doesn't stop stocking when %s", async (_why, over) => {
    tx.componentItem.findFirst.mockResolvedValue(cutter(305, over));
    expect(await stopStocking("c305")).toMatchObject({ ok: false, status: 409 });
    wroteNothing();
  });

  it("says so when there's no such cutter", async () => {
    tx.componentItem.findFirst.mockResolvedValue(null);
    for (const act of [handOver, keepStocking, stopStocking]) expect(await act("x")).toMatchObject({ ok: false, status: 404 });
  });
});

describe("the lists", () => {
  const row = (binNumber: number, over: object = {}, status = "OPEN") => ({
    binNumber,
    status,
    item: { id: `c${binNumber}`, kind: "CUTTER", status: "ACTIVE", cuttingToolNumber: binNumber, description: `cutter ${binNumber}`, geometry: { diameterMm: 6, shankMm: 6, oalMm: 60 }, storageLocation: null, supersedes: [], supersededBy: null, _count: { cutterOf: 0, insertOf: 0 }, ...over },
  });

  it("offers the big cutters for the O bins, biggest first, and the small ones for the S bins", async () => {
    const big = (mm: number, over: object = {}) => ({ geometry: { diameterMm: mm, shankMm: 10, oalMm: 60 }, ...over });
    const rows = [
      row(1),
      row(2, big(12)),
      row(3, big(50, { storageLocation: "Oversize bin" })),
      row(4, big(63, { status: "PHASING_OUT" })),
      row(oversizeBin(1), big(40, { cuttingToolNumber: 5 })),
    ];
    tx.binAssignment.findMany.mockResolvedValue(rows);
    const r = await listSmallBins();
    expect(r.candidates.map((c) => c.ct)).toEqual([1]);
    expect(r.big.map((c) => [c.ct, c.keptIn])).toEqual([[3, "Oversize bin"], [2, null]]);
    expect(r.oversize).toHaveLength(10);
    expect(r.oversize[0].holder).toMatchObject({ ct: 5, tooBig: false });
    expect(r.drawers.flatMap((d) => d.bins).every((b) => b.holder === null)).toBe(true);
  });

  it("frees the standard bin a cutter left, apart from the S and O ones", async () => {
    tx.binAssignment.findMany.mockResolvedValue([row(113, {}, "ENDED"), row(oversizeBin(1), { cuttingToolNumber: 113 })]);
    const r = await listFreeBins();
    expect(r.freed).toEqual([113]);
    expect(r.small[0]).toBe(smallBin(1));
    expect(r.oversize[0]).toBe(oversizeBin(2));
  });
});
