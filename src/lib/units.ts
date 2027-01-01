// Length units. Everything is
// stored in mm; a cutter's native unit only changes how its own dimensions
// are shown. Machine-side values (gauge length, stickout, wear) always show mm.

export type LengthUnit = "MM" | "INCH";

export const MM_PER_INCH = 25.4;

/** Round off float noise from unit conversion (0.1 + 0.2, 0.25 × 25.4). */
export function cleanMm(mm: number): number {
  return Math.round(mm * 1e6) / 1e6;
}

/** Fusion's tool `unit` field ("inches" / "millimeters") → our unit. */
export function unitFromFusion(unit: string | undefined): LengthUnit {
  const u = (unit ?? "").replace(/'/g, "").trim().toLowerCase();
  return u.startsWith("in") ? "INCH" : "MM";
}

export function toMm(value: number, unit: LengthUnit): number {
  return cleanMm(unit === "INCH" ? value * MM_PER_INCH : value);
}

export function fromMm(mm: number, unit: LengthUnit): number {
  return unit === "INCH" ? mm / MM_PER_INCH : mm;
}

/**
 * Parse a Fusion parameter expression ("0.25 in", "37.5 mm", ".75in",
 * "3.17 cm", "1/4 in" is NOT supported) to mm. Fusion's internal unit is cm,
 * so a bare number with no unit is read in the tool's own unit, the way the
 * tool library shows it. Returns null for formulas and anything else.
 */
export function parseLengthExpr(expr: string | undefined, toolUnit: LengthUnit): number | null {
  if (!expr) return null;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(in|inch|inches|"|mm|cm)?\s*$/i.exec(expr);
  if (!m) return null;
  const value = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase();
  if (unit === "mm") return cleanMm(value);
  if (unit === "cm") return cleanMm(value * 10);
  if (unit === "") return toMm(value, toolUnit);
  return toMm(value, "INCH");
}

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** A cutter dimension in its native unit: 6.35 mm, INCH → `0.250"`; MM → `6.35 mm`. */
export function formatNative(mm: number | null | undefined, unit: LengthUnit): string {
  if (mm === null || mm === undefined) return "—";
  if (unit === "INCH") return `${fromMm(mm, "INCH").toFixed(3)}"`;
  return `${trimZeros(mm.toFixed(3))} mm`;
}

/** A machine-side length (gauge length, stickout, wear): always mm. */
export function formatMm(mm: number | null | undefined, decimals = 3): string {
  if (mm === null || mm === undefined) return "—";
  return `${mm.toFixed(decimals)} mm`;
}

/** Stickout for an RTA name: "SO 25.4" (mm, up to 2 decimals). */
export function stickoutLabel(mm: number): string {
  return `SO ${trimZeros(mm.toFixed(2))}`;
}
