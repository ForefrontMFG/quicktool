import { describe, expect, it } from "vitest";
import { normalizeSnapshot } from "@/lib/fusion/snapshot";
import { rawHolder, rawSnapshot, rawTool } from "@/test/fusion-fixtures";

describe("normalizeSnapshot", () => {
  it("splits holders from tools and converts an inch tool to mm, keeping its native unit", () => {
    const holder = rawHolder({ unit: "inches", gaugeLength: 4, description: "ER16 4\" GL" });
    const tool = rawTool({ unit: "inches", diameter: 0.25, bodyLength: 1, number: 121, holder });
    const snap = normalizeSnapshot(rawSnapshot([holder], [tool]));

    expect(snap.holders).toHaveLength(1);
    expect(snap.holders[0].gaugeLengthMm).toBe(101.6);
    expect(snap.tools).toHaveLength(1);
    const t = snap.tools[0];
    expect(t.unit).toBe("INCH");
    expect(t.toolNumber).toBe(121);
    expect(t.stickoutMm).toBe(25.4);
    expect(t.geometry.diameterMm).toBe(6.35);
    expect(t.assemblyGaugeLengthMm).toBe(127);
    expect(t.holder?.gaugeLengthMm).toBe(101.6);
    expect(t.library).toBe("Milling");
  });

  it("takes the assembly length as Fusion's holder + body length, not its stale assembly field", () => {
    const raw = rawTool({ bodyLength: 22.225 });
    (raw.geometry as Record<string, number>).assemblyGaugeLength = 122.225; // 1.6 mm off, as on T46
    expect(normalizeSnapshot(rawSnapshot([], [raw])).tools[0].assemblyGaugeLengthMm).toBe(123.825);
  });

  it("keeps metric values as they are", () => {
    const snap = normalizeSnapshot(rawSnapshot([], [rawTool({ diameter: 4.6, bodyLength: 37.5 })]));
    expect(snap.tools[0].geometry.diameterMm).toBe(4.6);
    expect(snap.tools[0].stickoutMm).toBe(37.5);
    expect(snap.tools[0].unit).toBe("MM");
  });

  it("falls back to the expression when geometry lacks a value", () => {
    const raw = rawTool({ unit: "inches" });
    delete (raw.geometry as Record<string, unknown>).LB;
    (raw.expressions as Record<string, string>).tool_bodyLength = "1.38 in";
    expect(normalizeSnapshot(rawSnapshot([], [raw])).tools[0].stickoutMm).toBe(35.052);
  });

  it("treats a blank product-id as no part number", () => {
    const snap = normalizeSnapshot(rawSnapshot([], [rawTool({ productId: "  " })]));
    expect(snap.tools[0].productId).toBeNull();
  });

  it("names the entry that fails to parse", () => {
    const bad = { type: "holder", description: "Broken holder" };
    expect(() => normalizeSnapshot(rawSnapshot([bad], []))).toThrow(/Holders: Broken holder/);
  });

  it("handles an empty snapshot", () => {
    expect(normalizeSnapshot(rawSnapshot([], []))).toEqual({
      source: "fusion:Standard Tools",
      capturedAt: "2026-11-01T22:00:00.000Z",
      holders: [],
      tools: [],
    });
  });
});
