import { describe, expect, it } from "vitest";
import { planImport } from "./plan";
import { IMPORT_CONFIG, readSample } from "./sources";
import { EMPTY_LIBRARY, NO_NAMING_SPECS } from "./types";

describe("the sample tools", () => {
  it("all import, with nothing to decide first", () => {
    const plan = planImport({ snapshot: readSample(), namingSpecs: NO_NAMING_SPECS, oldList: [], resolutions: {}, existing: EMPTY_LIBRARY, config: IMPORT_CONFIG });
    expect(plan.review).toEqual([]);
    expect(plan.rtas).toHaveLength(14);
    expect(plan.rtas.every((r) => r.status === "ready")).toBe(true);
  });
});
