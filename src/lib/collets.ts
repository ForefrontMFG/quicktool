import { diameterLabel } from "@/lib/naming";
import { fromMm, type LengthUnit } from "@/lib/units";

// The collet an RTA takes: an ER16 holder and a 1/4" tool is
// a 1/4" ER16 collet, so nobody types it in. Only the type (standard, sealed,
// coolant port, tap) has to be said. Pure.

export const COLLET_TYPES = ["STANDARD", "SEALED", "COOLANT_PORT", "TAP"] as const;
export type ColletTypeName = (typeof COLLET_TYPES)[number];
export const COLLET_TYPE_LABEL: Record<ColletTypeName, string> = {
  STANDARD: "Standard",
  SEALED: "Sealed",
  COOLANT_PORT: "Coolant port",
  TAP: "Tap",
};

/** "ER16 100MM GL" → "ER16". SK16 is a collet chuck; SK40 is a taper. */
export function colletSeries(holder: string): string | null {
  const er = /\bER-?\s?(\d{1,2})\b/i.exec(holder);
  if (er) return `ER${er[1]}`;
  const sk = /\bSK-?\s?(\d{1,2})\b/i.exec(holder);
  return sk && Number(sk[1]) <= 25 ? `SK${sk[1]}` : null;
}

/** A size collets come in: 1/32" steps, or whole and half mm. */
function standardUnit(mm: number, unit: LengthUnit): LengthUnit | null {
  const n32 = fromMm(mm, "INCH") * 32;
  if (mm >= 1 && Math.abs(n32 - Math.round(n32)) * (25.4 / 32) < 0.005) return "INCH";
  if (mm >= 1 && Math.abs(mm * 2 - Math.round(mm * 2)) / 2 < (unit === "MM" ? 0.005 : 0.001)) return "MM";
  return null;
}

type Cutter = { fusionType?: string; shankMm?: number | null; diameterMm?: number | null };
export type ColletSize = { mm: number; unit: LengthUnit; /** The shank isn't a collet size: pick the collet that closes on it. */ odd: boolean };

/**
 * The shank a collet grips. Fusion's shaft diameter is the neck on a reach tool,
 * so when that's thinner than the cutter and no collet size, the shank is taken
 * to be the cutter's. A tap's shank is odd by design and kept as it is.
 */
export function shankSize(c: Cutter, unit: LengthUnit): ColletSize | null {
  const shank = c.shankMm ?? null;
  if (!shank) return null;
  const std = standardUnit(shank, unit);
  if (std) return { mm: shank, unit: std, odd: false };
  if (/^tap/.test(c.fusionType ?? "")) return { mm: shank, unit, odd: true };
  const dia = c.diameterMm ?? null;
  if (dia && shank < dia - 0.01) {
    const of = standardUnit(dia, unit);
    return of ? { mm: dia, unit: of, odd: false } : null;
  }
  return { mm: shank, unit, odd: true };
}

export type ColletUse = {
  series: string;
  size: ColletSize | null;
  /** What it holds: the cutter, or the extension before it. */
  holds: "cutter" | "extension";
  /** Which extension it holds, from the spindle; null for the cutter. */
  extension: number | null;
  type: ColletTypeName | null;
};

export type ColletInput = {
  holder: string;
  extensions: { shankMm: number | null; shankUnit: LengthUnit; series: string | null }[];
  cutter: Cutter;
  cutterUnit: LengthUnit;
  type: ColletTypeName | null;
  /** Set by hand when the shank doesn't say. */
  sizeMm: number | null;
};

/** The collets an RTA is built with, spindle → tip. Empty when nothing in it takes one. */
export function colletsFor(rta: ColletInput): ColletUse[] {
  const uses: ColletUse[] = [];
  let series = colletSeries(rta.holder);
  for (const [i, e] of rta.extensions.entries()) {
    if (series) {
      const unit = e.shankMm ? (standardUnit(e.shankMm, e.shankUnit) ?? e.shankUnit) : e.shankUnit;
      uses.push({ series, size: e.shankMm ? { mm: e.shankMm, unit, odd: false } : null, holds: "extension", extension: i, type: null });
    }
    series = e.series;
  }
  if (series) {
    const set = rta.sizeMm ? { mm: rta.sizeMm, unit: standardUnit(rta.sizeMm, rta.cutterUnit) ?? rta.cutterUnit, odd: false } : null;
    uses.push({ series, size: set ?? shankSize(rta.cutter, rta.cutterUnit), holds: "cutter", extension: null, type: rta.type });
  }
  return uses;
}

/** `1/4" ER16 sealed collet`, `ER16 collet for a .141" shank`. */
export function colletLabel(u: ColletUse): string {
  const kind = `${u.type ? `${COLLET_TYPE_LABEL[u.type].toLowerCase()} ` : ""}collet`;
  if (!u.size) return `${u.series} ${kind}`;
  const size = diameterLabel(u.size.mm, u.size.unit);
  return u.size.odd ? `${u.series} ${kind} for a ${size} shank` : `${size} ${u.series} ${kind}`;
}

/** The collet in the parts list that fits: same series and size, and the same type when both say one. */
export function matchCollet<T extends { series?: string | null; sizeMm?: number | null; colletType?: ColletTypeName | null }>(u: ColletUse, stocked: T[]): T | null {
  const size = u.size;
  if (!size) return null;
  const fits = stocked.filter((c) => c.series?.toUpperCase() === u.series && !!c.sizeMm && Math.abs(c.sizeMm - size.mm) < 0.02);
  if (u.type) return fits.find((c) => c.colletType === u.type) ?? null;
  return fits.length === 1 ? fits[0] : null;
}
