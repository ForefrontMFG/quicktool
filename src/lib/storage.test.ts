import { describe, expect, it } from "vitest";
import { oversizeBin, smallBin } from "@/lib/small-bins";
import { cutterLocationLabel, drawerForBin } from "@/lib/storage";

describe("cutter location", () => {
  const drawers = [
    { number: 1, firstBin: 1, lastBin: 40 },
    { number: 4, firstBin: 151, lastBin: 180 },
  ];

  it("works the drawer out from the bin range, edges included", () => {
    expect(drawerForBin(1, drawers)).toBe(1);
    expect(drawerForBin(40, drawers)).toBe(1);
    expect(drawerForBin(171, drawers)).toBe(4);
    expect(drawerForBin(41, drawers)).toBeNull();
    expect(drawerForBin(5, [])).toBeNull();
  });

  it("knows a small bin's drawer without the ranges, and never takes S3 for bin 3", () => {
    expect(drawerForBin(smallBin(3), [])).toBe(1);
    expect(drawerForBin(smallBin(6), drawers)).toBe(2);
    expect(cutterLocationLabel(2, smallBin(3), [])).toBe("CT #2 · Bin S3 · Drawer 1");
  });

  it("says an O bin is in the oversize drawer, with or without the ranges", () => {
    expect(cutterLocationLabel(113, oversizeBin(1), [])).toBe("CT #113 · Bin O1 · Oversize drawer");
    expect(cutterLocationLabel(113, oversizeBin(1), drawers)).toBe("CT #113 · Bin O1 · Oversize drawer");
  });

  it("labels CT #, bin and drawer", () => {
    expect(cutterLocationLabel(305, 171, drawers)).toBe("CT #305 · Bin 171 · Drawer 4");
    expect(cutterLocationLabel(84, 84, drawers)).toBe("CT #84 · Bin 84 · no drawer yet");
    expect(cutterLocationLabel(84, null, drawers)).toBe("CT #84 · no bin");
    expect(cutterLocationLabel(84, 84, [])).toBe("CT #84 · Bin 84");
    expect(cutterLocationLabel(113, 113, [], "Oversize bin")).toBe("CT #113 · Bin 113 · Tool in Oversize bin");
  });
});
