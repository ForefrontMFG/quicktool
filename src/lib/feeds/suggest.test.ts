import { describe, expect, it } from "vitest";
import { cutOfForm, formOf } from "./form";
import { cutProblem } from "./limits";
import { canSuggest, STARTING_POINT, suggest, withSuggestion, type Suggestion, type SuggestTool } from "./suggest";

// The numbers are made up (src/test/quicktool.config.json).
const tool = (over: Partial<SuggestTool> = {}): SuggestTool => ({ type: "flat end mill", diameterMm: 10, flutes: 4, fluteLengthMm: 22, name: "10MM 4FL Rough", ...over });
const of = (t: SuggestTool, material: "Non-Ferrous" | "Ferrous" | "Low Carbon" | "Pre-Hard", op: string, max: number | null = 10000): Suggestion => {
  const s = suggest(t, material, op, max);
  if ("missing" in s) throw new Error(s.missing);
  return s;
};

describe("suggest", () => {
  it("works the shop's starting point out for the tool's size", () => {
    expect(of(tool(), "Non-Ferrous", "Roughing")).toMatchObject({ surfaceMPerMin: 100, feedPerToothMm: 0.1, depthMm: 22, widthMm: 5, notes: ["For a 50% stepover."] });
    expect(of(tool({ diameterMm: 5 }), "Non-Ferrous", "Roughing").feedPerToothMm).toBe(0.05);
    expect(of(tool(), "Non-Ferrous", "Finishing")).toMatchObject({ surfaceMPerMin: 120, depthMm: null, widthMm: null, notes: [] });
  });

  it("goes by the steel numbers for any steel", () => {
    for (const m of ["Ferrous", "Low Carbon", "Pre-Hard"] as const) expect(of(tool(), m, "Roughing").surfaceMPerMin).toBe(50);
  });

  it("ramps for the rpm the machine can reach", () => {
    const small = tool({ diameterMm: 2 });
    expect(of(small, "Non-Ferrous", "Roughing").rpm).toBe(10000);
    expect(of(small, "Non-Ferrous", "Roughing").rampMmPerMin).toBeLessThan(of(small, "Non-Ferrous", "Roughing", null).rampMmPerMin);
  });

  it("goes by the tool's name when the operation is blank, and asks when neither says", () => {
    expect(of(tool(), "Ferrous", "")).toEqual(of(tool(), "Ferrous", "Roughing"));
    expect(suggest(tool({ name: "10MM 4FL" }), "Ferrous", "", null)).toEqual({ missing: expect.stringContaining("Roughing, Slotting or Finishing") });
    expect(suggest(tool(), "Ferrous", "Floor Finishing", null)).toEqual({ missing: "There's no suggestion for that operation." });
  });

  it("says when the shop has no number for it", () => {
    expect(suggest(tool(), "Stainless", "Roughing", null)).toEqual({ missing: expect.stringContaining("Stainless") });
    expect(suggest(tool(), "Ferrous", "Slotting", null)).toEqual({ missing: expect.stringContaining("Ferrous") });
  });

  it("only knows end mills with a size and flutes", () => {
    expect([tool(), tool({ type: "ball end mill" }), tool({ flutes: null }), tool({ diameterMm: null })].map(canSuggest)).toEqual([true, false, false, false]);
  });

  it("gives a form that can be saved, marked as not cut yet, and keeps a note", () => {
    const f = withSuggestion({ ...formOf(null, "flat end mill"), material: "Ferrous", operation: "Roughing" }, of(tool(), "Ferrous", "Roughing"));
    const n = (s: string) => (s === "" ? null : Number(s));
    const cut = cutOfForm({ speed: { by: "surface", value: Number(f.speed.value) }, feed: { by: "tooth", value: Number(f.feed.value) }, plunge: { by: "min", value: Number(f.plunge.value) }, ramp: n(f.ramp), retract: null, depth: n(f.depth), width: n(f.width), coolant: f.coolant });
    expect(cutProblem(cut, { type: "flat end mill", diameterMm: 10, flutes: 4 }, 10000)).toBeNull();
    expect(f.notes).toBe(STARTING_POINT);
    expect(withSuggestion({ ...formOf(null, "flat end mill"), notes: "Job 12" }, of(tool(), "Ferrous", "Roughing")).notes).toBe("Job 12");
  });
});
