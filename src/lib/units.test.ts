import { describe, expect, it } from "vitest";
import { formatMm, formatNative, fromMm, parseLengthExpr, stickoutLabel, toMm, unitFromFusion } from "@/lib/units";

describe("parseLengthExpr", () => {
  it.each([
    ["1 in", 25.4],
    [".25 in", 6.35],
    ["0.3125\"", 7.9375],
    ["37.5 mm", 37.5],
    ["3.17 cm", 31.7],
  ])("reads %s as %s mm", (expr, mm) => {
    expect(parseLengthExpr(expr, "MM")).toBe(mm);
  });

  it("reads a bare number in the tool's own unit", () => {
    expect(parseLengthExpr("2", "INCH")).toBe(50.8);
    expect(parseLengthExpr("2", "MM")).toBe(2);
  });

  it("returns null for formulas and blanks instead of guessing", () => {
    expect(parseLengthExpr("tool_diameter / 2", "MM")).toBeNull();
    expect(parseLengthExpr("", "MM")).toBeNull();
    expect(parseLengthExpr(undefined, "MM")).toBeNull();
  });
});

describe("unit conversion", () => {
  it("round-trips inches through mm", () => {
    for (const inch of [0.0625, 0.25, 1.38, 7.15]) {
      expect(fromMm(toMm(inch, "INCH"), "INCH")).toBeCloseTo(inch, 9);
    }
  });

  it("cleans float noise from conversion", () => {
    expect(toMm(0.1 + 0.2, "MM")).toBe(0.3);
  });

  it("maps Fusion's unit strings", () => {
    expect(unitFromFusion("inches")).toBe("INCH");
    expect(unitFromFusion("'inches'")).toBe("INCH");
    expect(unitFromFusion("millimeters")).toBe("MM");
    expect(unitFromFusion(undefined)).toBe("MM");
  });
});

describe("display", () => {
  it("shows inch cutters in inches and metric cutters in mm", () => {
    expect(formatNative(6.35, "INCH")).toBe('0.250"');
    expect(formatNative(6.35, "MM")).toBe("6.35 mm");
    expect(formatNative(10, "MM")).toBe("10 mm");
    expect(formatNative(null, "MM")).toBe("—");
  });

  it("always shows machine-side lengths in mm", () => {
    expect(formatMm(125.3998)).toBe("125.400 mm");
    expect(formatMm(25.4, 2)).toBe("25.40 mm");
    expect(stickoutLabel(25.4)).toBe("SO 25.4");
    expect(stickoutLabel(44.45)).toBe("SO 44.45");
    expect(stickoutLabel(30)).toBe("SO 30");
  });
});
