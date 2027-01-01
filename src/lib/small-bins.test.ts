import { describe, expect, it } from "vitest";
import { allOversizeBins, allSmallBins, binName, isNumberedBin, isOversizeBin, isSmallBin, oversizeBin, parseBin, smallBin, smallBinDrawer, smallFit } from "@/lib/small-bins";

describe("small bins", () => {
  it("reads and writes S3, and never as bin 3", () => {
    for (const t of ["S3", "s3", " s 3 "]) expect(parseBin(t)).toBe(smallBin(3));
    expect(parseBin("3")).toBe(3);
    expect(binName(smallBin(3))).toBe("S3");
    expect(binName(171)).toBe("171");
    for (const t of ["", "S", "S0", "0", "3S", "1.5", "100003"]) expect(parseBin(t)).toBeNull();
  });

  it("keeps O2, S2 and bin 2 apart", () => {
    for (const t of ["O2", "o2", " o 2 "]) expect(parseBin(t)).toBe(oversizeBin(2));
    const kinds = [2, smallBin(2), oversizeBin(2)].map((b) => [binName(b), isNumberedBin(b), isSmallBin(b), isOversizeBin(b)]);
    expect(kinds).toEqual([["2", true, false, false], ["S2", false, true, false], ["O2", false, false, true]]);
    for (const t of ["O", "O0", "2O", "200002"]) expect(parseBin(t)).toBeNull();
  });

  it("has ten oversize bins and adds five when they're full, whatever is in the small ones", () => {
    const names = (used: number[]) => allOversizeBins(used).map(binName);
    expect(names([3, 171, smallBin(15)])).toHaveLength(10);
    const full = allOversizeBins([]);
    expect(names(full).at(-1)).toBe("O15");
    expect(names(full.slice(1)).at(-1)).toBe("O10");
    expect(names([oversizeBin(12)]).at(-1)).toBe("O15");
    expect(allSmallBins(full).map(binName).at(-1)).toBe("S15");
  });

  it("has five to a drawer", () => {
    expect([1, 5, 6, 15].map((n) => smallBinDrawer(smallBin(n)))).toEqual([1, 1, 2, 3]);
  });

  it("starts with three drawers and adds one when they're full", () => {
    const names = (used: number[]) => allSmallBins(used).map(binName);
    expect(names([3, 171])).toHaveLength(15);
    expect(names([]).at(-1)).toBe("S15");
    const full = allSmallBins([]);
    expect(names(full).at(-1)).toBe("S20");
    expect(names(full.slice(1)).at(-1)).toBe("S15");
    expect(names([smallBin(17)]).at(-1)).toBe("S20");
  });

  it("counts the tube, not just the cutter", () => {
    const g = (diameterMm: number | null, shankMm: number | null, oalMm: number | null) => smallFit({ diameterMm, shankMm, oalMm });
    expect(g(6.35, 6.35, 76.2)).toBe("fits");
    expect(g(6.35, 6.35, 90)).toBe("fits");
    expect(g(6.35, 6.35, 91)).toBe("too-big");
    expect(g(3.175, 8, 50)).toBe("too-big");
    expect(g(9.525, 9.525, 63.5)).toBe("too-big");
    expect(g(6.35, 6.35, null)).toBe("unknown");
    expect(g(3, null, 50)).toBe("unknown");
    expect(g(9.525, null, null)).toBe("too-big");
  });
});
