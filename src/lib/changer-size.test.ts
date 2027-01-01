import { describe, expect, it } from "vitest";
import { changerNotes, keepEmpty, pocketsBeside, startingChangerSize, toolsBeside } from "@/lib/changer-size";

describe("large and heavy tools", () => {
  it('starts a cutter over 2.5" as large, and nothing as heavy', () => {
    expect([63, 63.5, 63.6, null, undefined].map(startingChangerSize)).toEqual([null, null, "LARGE", null, null]);
  });

  it("knows the pockets on both sides, around the ring", () => {
    expect([1, 2, 30].map((p) => pocketsBeside(p, 30))).toEqual([[30, 2], [1, 3], [29, 1]]);
  });

  it("finds the tools beside it", () => {
    const tools = [{ toolNumber: 9, pocket: 6 }, { toolNumber: 3, pocket: 8 }, { toolNumber: 200, pocket: 7 }, { toolNumber: 5, pocket: "SPINDLE" as const }];
    expect(toolsBeside(7, tools, 30)).toEqual([3, 9]);
    expect(toolsBeside("SPINDLE", tools, 30)).toEqual([]);
    expect(toolsBeside(null, tools, 30)).toEqual([]);
  });

  it("says to mark the pocket only while it's still to load", () => {
    expect(changerNotes({ size: null, toLoad: true, beside: [3] })).toEqual([]);
    expect(changerNotes({ size: "HEAVY", toLoad: true, beside: [3] })).toEqual([expect.stringContaining("press H")]);
    expect(changerNotes({ size: "HEAVY", toLoad: false, beside: [] })).toEqual([]);
    expect(changerNotes({ size: "LARGE", toLoad: true, beside: [] })).toEqual([expect.stringMatching(/press L.*both sides/)]);
  });

  it("names what's beside a large one, done or not", () => {
    expect(changerNotes({ size: "LARGE", toLoad: false, beside: [3] })[0]).toContain("T3 is right beside it");
    expect(changerNotes({ size: "LARGE", toLoad: false, beside: [3, 9] })[0]).toContain("T3 and T9 are right beside it");
  });

  it("says which pockets to keep empty", () => {
    expect(keepEmpty([{ toolNumber: 200, pocket: 1 }, { toolNumber: 199, pocket: "SPINDLE" }], [], 30)).toEqual(["Keep pockets 2 and 30 empty: T200 is large, in pocket 1.", expect.stringMatching(/T199 .*spindle now.*both sides/)]);
    expect(keepEmpty([{ toolNumber: 200, pocket: 1 }], [{ toolNumber: 5, pocket: 30 }], 30)[0]).toContain("T5 is in one now.");
  });
});
