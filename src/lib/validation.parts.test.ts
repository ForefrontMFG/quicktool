import { describe, expect, it } from "vitest";
import { addPartSchema, bodyActionSchema, firstIssue, rtaEditSchema } from "@/lib/validation";

const add = (over: object) => addPartSchema.safeParse({ kind: "COLLET", ...over });
const split = (inserts: object[]) => bodyActionSchema.safeParse({ action: "split", location: "", inserts });
const fresh = (seat: string, over: object = {}) => ({ seat, qty: 1, insert: { partNumber: "ABC", ...over } });

describe("the part form", () => {
  it("reads a collet's size and series as typed", () => {
    const r = add({ series: "er-16", size: '1/4"', colletType: "SEALED", unitCost: "$12.50" });
    expect(r.data?.part).toMatchObject({ nativeUnit: "INCH", geometry: { series: "ER16", sizeMm: 6.35, colletType: "SEALED" }, unitCost: 12.5, manufacturer: "", location: null });
  });
  it.each([
    [{ size: "quarter" }, "isn't a size"],
    [{ unitCost: "12,50" }, "isn't a price"],
  ])("says what's wrong with %j", (over, message) => {
    const r = add(over);
    expect(r.success).toBe(false);
    expect(firstIssue(r.error!)).toContain(message);
  });
  it("doesn't add holders or cutters, which come from Fusion", () => {
    for (const kind of ["HOLDER", "CUTTER", "BODY"]) expect(add({ kind }).success).toBe(false);
  });
});

describe("splitting a body", () => {
  it("takes one kind without a seat, or a center and an outer one", () => {
    expect(split([fresh("")]).success).toBe(true);
    expect(split([fresh("Center"), fresh("Outer")]).success).toBe(true);
    for (const bad of [[], [fresh("Center")], [fresh(""), fresh("")], [fresh("Center"), fresh("Center")], [fresh(""), fresh("Outer")]]) expect(split(bad).success).toBe(false);
  });
  it("doesn't put one insert in both seats", () => {
    const same = (seat: string) => ({ seat, qty: 1, existingId: "i1" });
    expect(split([same("Center"), same("Outer")]).success).toBe(false);
  });
  it("names inserts after their part # and grade, and needs one of them", () => {
    const r = split([fresh("", { grade: "IN2005" })]);
    expect(r.data).toMatchObject({ inserts: [{ insert: { description: "ABC IN2005" } }] });
    const none = split([fresh("", { partNumber: "" })]);
    expect(none.success).toBe(false);
  });
});

describe("the Edit form of an RTA", () => {
  const form = (over: object = {}) =>
    rtaEditSchema.safeParse({ seen: "2026-12-15T00:00:00.000Z", name: " Drill ", materials: ["Ferrous"], holderId: "h", stickoutMm: 50, extensions: [], touchOff: "AUTO", kept: { how: "slot", toolNumber: 45 }, home: null, ...over });

  it("takes the form as typed", () => {
    expect(form({ collet: { type: null, size: '1/4"' } }).data).toMatchObject({ name: "Drill", materials: ["Ferrous"], collet: { type: null, size: { mm: 6.35 } } });
  });
  it.each([21, 200])("takes T%d as a tool's own number", (toolNumber) => expect(form({ kept: { how: "slot", toolNumber } }).success).toBe(true));
  it.each([1, 20, 201, 45.5, null, "45"])("doesn't take T%s", (toolNumber) => expect(form({ kept: { how: "slot", toolNumber } }).success).toBe(false));
  it.each([0, -5, 0.5, 501, null, "50"])("doesn't take a stickout of %s", (stickoutMm) => expect(form({ stickoutMm }).success).toBe(false));
  it.each([0, -1, null, "60", NaN])("takes no extension that sticks out %s", (stickoutMm) => expect(form({ extensions: [{ extensionId: "e", stickoutMm }] }).success).toBe(false));
  it("takes no rack without a position", () => {
    expect(form({ home: { rack: "Cart", position: null } }).success).toBe(false);
    expect(form({ home: { rack: "Cart", position: 4 } }).success).toBe(true);
  });
});
