import type { CutterGeometry } from "@/lib/geometry";
import { formatNative, type LengthUnit } from "@/lib/units";

/** A cutter's sizes the way Fusion lists them, one to a line. Only the ones it has. */
export function cutterSizes(g: CutterGeometry, unit: LengthUnit, lbsMm: number | null): [label: string, value: string][] {
  const drill = g.fusionType === "drill";
  const length = (mm: number | null | undefined) => (mm ? formatNative(mm, unit) : null);
  const angle = (deg: number | null | undefined) => (deg ? `${deg}°` : null);
  const rows: [string, string | null][] = [
    ["Type", g.fusionType ? g.fusionType.charAt(0).toUpperCase() + g.fusionType.slice(1) : null],
    ["Diameter", length(g.diameterMm)],
    ["Flutes", g.flutes ? String(g.flutes) : null],
    ["Corner radius", length(g.cornerRadiusMm)],
    ["Tip angle", angle(g.tipAngleDeg)],
    ["Included angle", angle(g.taperAngleDeg && g.taperAngleDeg * 2)],
    // Modelling convention: Fusion's flute length is the maker's usable
    // length and its shoulder length the maker's flute length.
    [drill ? "Usable length" : "Flute length", length(g.fluteLengthMm)],
    [drill ? "Flute length" : "Shoulder length", length(g.shoulderLengthMm)],
    ["LBS (neck length)", length(lbsMm)],
    ["Shank diameter", length(g.shankMm)],
    ["Overall length", length(g.oalMm)],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null);
}
