import { describe, expect, it } from "vitest";
import { sameLength } from "@/lib/changeover/length";

describe("sameLength", () => {
  it.each([
    [112.347, 112.347, true],
    [112.3474, 112.347, true],
    [112.347, 112.3475, true], // exactly 0.0005 apart, with floating-point noise either way
    [112.3475, 112.347, true],
    [0.3, 0.3000000001, true],
    [112.347, 112.3476, false],
    [112.347, 112.348, false],
    [0, 0.001, false],
  ])("%s vs %s → %s", (a, b, same) => {
    expect(sameLength(a, b)).toBe(same);
    expect(sameLength(b, a)).toBe(same);
  });
});
