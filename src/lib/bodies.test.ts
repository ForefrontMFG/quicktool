import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { tx } = vi.hoisted(() => ({
  tx: {
    componentItem: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), aggregate: vi.fn() },
    binAssignment: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    bodySeat: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
    rtaInsert: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
    rtaDefinition: { findMany: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx), rtaDefinition: tx.rtaDefinition } }));

import { joinBody, splitBody } from "@/lib/bodies";

const dec = (n: number) => ({ toNumber: () => n });
const fresh = (seat = "", partNumber: string | null = "AL-1") => ({ seat, qty: 5, insert: { description: "Inserts", manufacturer: "Haas", partNumber, grade: null, workMaterial: null } });
const octo = (over: object = {}) => ({ kind: "CUTTER", status: "ACTIVE", cuttingToolNumber: 118, storageLocation: "Oversize bin", supersedes: [], ...over });
const recipe = (over: object = {}) => ({ holderId: "h", colletId: null, cutterId: "c118", stickoutMm: dec(44.45), variant: null, extensions: [], inserts: [], ...over });

beforeEach(() => {
  vi.resetAllMocks();
  let n = 0;
  tx.componentItem.create.mockImplementation(async () => ({ id: `new${++n}` }));
  tx.componentItem.findFirst.mockResolvedValue(null);
  tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 152, formerCuttingToolNumber: 118 } });
  tx.binAssignment.findFirst.mockResolvedValue(null);
  tx.rtaInsert.findMany.mockResolvedValue([]);
  tx.rtaDefinition.findMany.mockResolvedValue([{ id: "r197", inserts: [] }]);
  tx.rtaDefinition.findUniqueOrThrow.mockResolvedValue(recipe());
  tx.rtaDefinition.findFirst.mockResolvedValue(null);
});
const createdCts = () => tx.componentItem.create.mock.calls.map(([a]) => a.data.cuttingToolNumber);
const rtaWrites = () => tx.rtaDefinition.update.mock.calls.map(([a]) => Object.keys(a.data));

describe("splitBody", () => {
  it("keeps the item Fusion knows as the body, and gives its inserts the CT # and the bin", async () => {
    tx.componentItem.findUnique.mockResolvedValue(octo());
    expect(await splitBody("c118", { inserts: [fresh()], location: null })).toEqual({ ok: true });
    expect(tx.componentItem.update).toHaveBeenCalledWith({
      where: { id: "c118" },
      data: { kind: "BODY", cuttingToolNumber: null, formerCuttingToolNumber: 118, storageLocation: "Oversize bin" },
    });
    expect(createdCts()).toEqual([118]);
    expect(tx.bodySeat.create).toHaveBeenCalledWith({ data: { bodyId: "c118", seat: "", qty: 5 } });
    expect(tx.binAssignment.updateMany).toHaveBeenCalledWith({ where: { itemId: "c118" }, data: { itemId: "new1" } });
    expect(tx.rtaInsert.createMany).toHaveBeenCalledWith({ data: [{ rtaDefinitionId: "r197", seat: "", insertId: "new1" }] });
    // Lengths, T#s and builds stay: only the identity is worked out again.
    expect(rtaWrites()).toEqual([["signature"]]);
  });

  it("gives the second seat's inserts the next CT #, past every number ever used", async () => {
    tx.componentItem.findUnique.mockResolvedValue(octo());
    tx.componentItem.aggregate.mockResolvedValue({ _max: { cuttingToolNumber: 140, formerCuttingToolNumber: 152 } });
    await splitBody("c118", { inserts: [fresh("Center"), fresh("Outer", "P")], location: null });
    expect(createdCts()).toEqual([118, 153]);
  });

  it("frees the bin when the inserts already have one", async () => {
    tx.componentItem.findUnique.mockResolvedValueOnce(octo()).mockResolvedValue({ kind: "INSERT", status: "ACTIVE" });
    await splitBody("c118", { inserts: [{ seat: "", qty: 2, existingId: "i9" }], location: null });
    expect(tx.componentItem.create).not.toHaveBeenCalled();
    expect(tx.binAssignment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { itemId: "c118", status: "OPEN" }, data: expect.objectContaining({ status: "ENDED" }) }));
  });

  it.each([
    ["a body", octo({ kind: "BODY", cuttingToolNumber: null })],
    ["a holder", octo({ kind: "HOLDER", cuttingToolNumber: null })],
    ["a retired cutter", octo({ status: "RETIRED" })],
    ["a cutter taking over a bin", octo({ supersedes: [{ id: "x" }] })],
  ])("refuses %s", async (_what, item) => {
    tx.componentItem.findUnique.mockResolvedValue(item);
    expect(await splitBody("c118", { inserts: [fresh()], location: null })).toMatchObject({ ok: false, status: 409 });
    expect(tx.componentItem.update).not.toHaveBeenCalled();
  });

  it("names the part when the insert's part # is in the library already", async () => {
    tx.componentItem.findUnique.mockResolvedValue(octo());
    tx.componentItem.findFirst.mockResolvedValue({ description: "Old pack" });
    expect(await splitBody("c118", { inserts: [fresh()], location: null })).toMatchObject({ ok: false, error: expect.stringContaining("Old pack") });
  });
});

describe("joinBody: undoing a split", () => {
  const body = { kind: "BODY", status: "ACTIVE", formerCuttingToolNumber: 118 };
  const insert = (over: object = {}) => ({ id: "i1", status: "ACTIVE", _count: { supersedes: 0 }, insertOf: [], ...over });
  const library = (own: object | null) => tx.componentItem.findUnique.mockImplementation(async (a) => ("cuttingToolNumber" in a.where ? own : body));

  it("puts the CT # and bin back", async () => {
    library(insert());
    expect(await joinBody("c118")).toEqual({ ok: true });
    expect(tx.bodySeat.deleteMany).toHaveBeenCalledWith({ where: { bodyId: "c118" } });
    expect(tx.binAssignment.updateMany).toHaveBeenCalledWith({ where: { itemId: "i1" }, data: { itemId: "c118" } });
    expect(tx.componentItem.delete).toHaveBeenCalledWith({ where: { id: "i1" } });
    expect(tx.componentItem.update).toHaveBeenCalledWith({ where: { id: "c118" }, data: { kind: "CUTTER", cuttingToolNumber: 118, formerCuttingToolNumber: null } });
  });

  it("gives the number and its free bin back when the inserts had their own", async () => {
    library(null);
    expect(await joinBody("c118")).toEqual({ ok: true });
    expect(tx.componentItem.delete).not.toHaveBeenCalled();
    expect(tx.binAssignment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ binNumber: 118, itemId: "c118", status: "OPEN" }) });
  });

  it.each([
    ["the inserts are in another body too", insert({ insertOf: [{ seat: "" }] })],
    ["the inserts took over another bin", insert({ _count: { supersedes: 1 } })],
    ["the inserts aren't stocked any more", insert({ status: "RETIRED" })],
  ])("refuses when %s", async (_why, i) => {
    library(i);
    expect(await joinBody("c118")).toMatchObject({ ok: false, status: 409 });
    expect(tx.componentItem.delete).not.toHaveBeenCalled();
  });

  it("doesn't throw away its old inserts when its RTA has others now", async () => {
    library(insert());
    tx.rtaDefinition.findMany.mockResolvedValue([{ id: "r197", inserts: [{ insertId: "i2" }] }]);
    expect(await joinBody("c118")).toMatchObject({ ok: false, error: expect.stringContaining("CT #118") });
    expect(tx.componentItem.delete).not.toHaveBeenCalled();
  });

  it("refuses when its RTAs have different inserts", async () => {
    library(insert());
    tx.rtaDefinition.findMany.mockResolvedValue([{ id: "r197", inserts: [{ insertId: "i1" }] }, { id: "r190", inserts: [{ insertId: "i2" }] }]);
    expect(await joinBody("c118")).toMatchObject({ ok: false, error: expect.stringContaining("different inserts") });
    expect(tx.rtaInsert.deleteMany).not.toHaveBeenCalled();
  });
});
