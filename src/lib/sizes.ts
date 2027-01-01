import { cleanMm, type LengthUnit } from "@/lib/units";

/**
 * A size as a person types it: `1/4"`, `1-1/8`, `.25 in`, `6mm`, `6`. A fraction
 * or a leading point is inches; a plain number is mm unless it says otherwise.
 * Null when it isn't one.
 */
export function parseSize(text: string): { mm: number; unit: LengthUnit } | null {
  const size = read(text);
  return size && size.mm <= MAX_MM ? size : null;
}

/** Longer than anything that goes in a holder: a slip of the finger. */
const MAX_MM = 1000;

function read(text: string): { mm: number; unit: LengthUnit } | null {
  const m = /^\s*(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)\s*("|in|inch|inches)?\s*$/i.exec(text);
  if (m) {
    const den = Number(m[3]);
    const inch = Number(m[1] ?? 0) + Number(m[2]) / den;
    return den > 0 && inch > 0 ? { mm: cleanMm(inch * 25.4), unit: "INCH" } : null;
  }
  const d = /^\s*(\d+\.?\d*|\.\d+)\s*("|in|inch|inches|mm)?\s*$/i.exec(text);
  if (!d) return null;
  const value = Number(d[1]);
  if (!(value > 0)) return null;
  const said = (d[2] ?? "").toLowerCase();
  const inch = said ? said !== "mm" : d[1].startsWith(".");
  return { mm: cleanMm(inch ? value * 25.4 : value), unit: inch ? "INCH" : "MM" };
}
