import { describe, expect, it } from "vitest";
import { formOf } from "./form";
import { presetNameFor, readPresetName } from "./names";
import { forPockets, insideShare, isSmallPocket, pocketLine, threadLine } from "./pocket";
import { suggest } from "./suggest";

const line = {
  rpm: null,
  surfaceMPerMin: 180,
  feedPerToothMm: 0.04,
  feedMmPerMin: null,
  plungePerRevMm: null,
  plungeMmPerMin: 300,
  rampMmPerMin: 400,
  retractMmPerMin: null,
  coolant: "flood",
  material: "Non-Ferrous",
  operation: "Finishing",
  depthMm: 12,
  widthMm: 0.1,
  notes: "Starting point, not cut yet.",
};
const form = formOf(line, "flat end mill");

describe("insideShare", () => {
  it.each([
    [10, 20, 0.5],
    [6, 8, 0.25],
    [6, 60, 0.9],
  ])("a %d mm cutter inside %d mm runs at %d", (d, inside, share) => {
    expect(insideShare(d, inside)).toBeCloseTo(share, 9);
  });

  it("has nothing where the cutter doesn't fit, or only just does", () => {
    expect(insideShare(10, 10)).toBeNull();
    expect(insideShare(10, 8)).toBeNull();
  });
});

describe("pocketLine", () => {
  it("halves the cutting feed only, and says what it's for", () => {
    expect(pocketLine(form)).toEqual({ ...form, operation: "Finishing Small Pocket", feed: { by: "tooth", value: "0.02" }, notes: "For inside pockets under 200% of the tool's diameter: 50% of the Finishing feed." });
    expect(pocketLine({ ...form, feed: { by: "min", value: "1000" } })!.feed).toEqual({ by: "min", value: "500" });
  });

  it("keeps its name within what the form takes", () => {
    expect(pocketLine({ ...form, operation: "Side Finishing - Standard" })!.operation).toBe("Side Finishing - Standard Small Pocket");
    expect(pocketLine({ ...form, operation: "Side Finishing - Standard and more" })!.operation).toBe("Finishing Small Pocket");
    expect(pocketLine({ ...form, operation: "" })).toMatchObject({ operation: "Finishing Small Pocket", notes: expect.stringContaining("50% of the normal feed") });
  });

  it("makes none when there's no feed left", () => {
    expect(pocketLine({ ...form, feed: { by: "tooth", value: "" } })).toBeNull();
    expect(pocketLine({ ...form, feed: { by: "tooth", value: "0.00001" } })).toBeNull();
  });

  it("is read back from its name in Fusion, and gets no suggestion of its own", () => {
    for (const material of ["Non-Ferrous", "Ferrous", "Pre-Hard", "Stainless"] as const) {
      expect(readPresetName(presetNameFor(material, "Finishing Small Pocket"), "")).toEqual({ material, operation: "Finishing Small Pocket" });
    }
    expect(isSmallPocket("Finishing Small Pocket")).toBe(true);
    const tool = { type: "flat end mill", diameterMm: 10, flutes: 3, fluteLengthMm: 20, name: "EM Finish" };
    expect(suggest(tool, "Non-Ferrous", "Finishing Small Pocket", null)).toHaveProperty("missing");
    expect(suggest(tool, "Non-Ferrous", "Finishing", null)).toMatchObject({ surfaceMPerMin: 120 });
  });
});

describe("threadLine", () => {
  const inch = (n: number) => ({ mm: n * 25.4, inch: true });
  // A .370" cutter at 0.0508 mm/tooth in a 1.25-20 thread.
  const mill = { ...form, operation: "5C Output Gear", feed: { by: "tooth" as const, value: "0.0508" } };

  it("brings the feed down for a smaller thread, with the same feed at the edge", () => {
    const r = threadLine(mill, 9.398, inch(1.25), inch(0.5))!;
    expect(r.line).toMatchObject({ operation: '0.5" Thread', feed: { by: "tooth", value: "0.01876" }, notes: 'For a 0.5" internal thread, worked out from the feed for 1.25".' });
    expect(r.share).toBeCloseTo(0.369, 3);
    expect(r.edge).toBe("0.072");
  });

  it("goes up for a bigger one, and takes metric threads", () => {
    expect(threadLine(mill, 9.398, inch(0.5), inch(1.25))!.share).toBeGreaterThan(1);
    expect(threadLine(mill, 9.398, inch(1.25), { mm: 12, inch: false })!.line.operation).toBe("12 mm Thread");
  });

  it("has nothing where the cutter doesn't fit", () => {
    expect(threadLine(mill, 9.398, inch(0.25), inch(1.25))).toBeNull();
    expect(threadLine(mill, 9.398, inch(1.25), inch(0.25))).toBeNull();
  });

  it("is read back from its name in Fusion", () => {
    expect(readPresetName(presetNameFor("Ferrous", '0.5" Thread'), "")).toEqual({ material: "Ferrous", operation: '0.5" Thread' });
  });
});

describe("forPockets", () => {
  it.each([
    ["flat end mill", "Finishing", "EM", true],
    ["bull nose end mill", "Reach Finishing", "EM", true],
    ["flat end mill", null, "1/4\" 3FL NF Finish", true],
    ["flat end mill", null, "1/4\" 3FL NF Rough", false],
    ["flat end mill", "Roughing", "1/4\" 3FL NF Finish", false],
    ["flat end mill", "Floor Finishing", "EM", false],
    ["flat end mill", "Finishing Small Pocket", "EM", false],
    ["flat end mill", "Finishing", "1/2\" 3FL R.03 NF Face", true],
    ["ball end mill", "Finishing", "Ball", false],
    ["face mill", "Finishing", "2\" Face Mill", false],
  ])("%s, %s on %s: %s", (type, op, name, is) => {
    expect(forPockets(type, op, name)).toBe(is);
  });
});
