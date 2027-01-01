import { describe, expect, it } from "vitest";
import { rtaSignature } from "@/lib/signature";

const base = { holderId: "h1", colletId: null, cutterId: "c1", stickoutMm: 25.4 };

describe("rtaSignature", () => {
  it("is the same for the same parts and stickout", () => {
    expect(rtaSignature(base)).toBe(rtaSignature({ ...base }));
  });

  it("ignores float noise below a micron (inch conversion)", () => {
    expect(rtaSignature({ ...base, stickoutMm: 25.4000000001 })).toBe(rtaSignature(base));
  });

  it("changes when any part, the extension order or the stickout changes", () => {
    const sig = rtaSignature(base);
    expect(rtaSignature({ ...base, stickoutMm: 25.5 })).not.toBe(sig);
    expect(rtaSignature({ ...base, holderId: "h2" })).not.toBe(sig);
    expect(rtaSignature({ ...base, cutterId: "c2" })).not.toBe(sig);
    expect(rtaSignature({ ...base, colletId: "k1" })).not.toBe(sig);
    const ext = (...ids: string[]) => rtaSignature({ ...base, extensions: ids.map((extensionId) => ({ extensionId, stickoutMm: 60 })) });
    expect(ext("e1", "e2")).not.toBe(ext("e2", "e1"));
    expect(ext("e1")).not.toBe(sig);
    expect(ext("e1")).not.toBe(rtaSignature({ ...base, extensions: [{ extensionId: "e1", stickoutMm: 50 }] }));
  });

  it("never changed for an RTA without extensions or inserts: the library's signatures are stored", () => {
    expect(rtaSignature(base)).toBe("2d8b7d2c29f3184c8a716cd0410cb9a4fa171d915ba7c1c4e69c5bc4cc81f729");
    expect(rtaSignature({ ...base, extensions: [], inserts: [] })).toBe(rtaSignature(base));
  });

  it("separates one body with two kinds of inserts, whatever order the seats come in", () => {
    const center = { seat: "Center", insertId: "i1" };
    const outer = { seat: "Outer", insertId: "i2" };
    const sig = rtaSignature({ ...base, inserts: [center, outer] });
    expect(rtaSignature({ ...base, inserts: [outer, center] })).toBe(sig);
    expect(rtaSignature({ ...base, inserts: [center, { seat: "Outer", insertId: "i3" }] })).not.toBe(sig);
    expect(sig).not.toBe(rtaSignature(base));
  });

  it("keeps a signature without a variant unchanged, and separates RTAs that have one", () => {
    expect(rtaSignature({ ...base, variant: null })).toBe(rtaSignature(base));
    const rougher = rtaSignature({ ...base, variant: "1/16 Non-Ferrous Rougher" });
    const finisher = rtaSignature({ ...base, variant: "1/16 Non-Ferrous Finisher" });
    expect(rougher).not.toBe(finisher);
    expect(rougher).not.toBe(rtaSignature(base));
  });
});
