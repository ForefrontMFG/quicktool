import type { CutterGeometry } from "@/lib/geometry";

// The 1x3 bins in the front row of a cutter drawer, where a 2x3 doesn't fit
// They're marked S1, S2, … and stored as bin numbers
// above SMALL_BASE, so nothing can mix up S3 with bin 3. The oversize drawer's bins,
// O1, O2, … work the same way. Pure, for pages and the server.

const SMALL_BASE = 100_000;
const OVERSIZE_BASE = 200_000;
export const SMALL_PER_DRAWER = 5;
/** The 2x3 bins in one drawer, numbered straight through: 1-35, 36-70, … */
export const BINS_PER_DRAWER = 35;
/** S1 to S15 are in the first three drawers. */
const SMALL_DRAWERS = 3;

export const isSmallBin = (bin: number) => bin > SMALL_BASE && bin < OVERSIZE_BASE;
export const isOversizeBin = (bin: number) => bin > OVERSIZE_BASE;
/** A standard 2x3, numbered like the CT #s. */
export const isNumberedBin = (bin: number) => bin <= SMALL_BASE;
export const smallBin = (n: number) => SMALL_BASE + n;
export const oversizeBin = (n: number) => OVERSIZE_BASE + n;

/** What's written on the bin: "S3", "O2" or "171". */
export const binName = (bin: number) => (isOversizeBin(bin) ? `O${bin - OVERSIZE_BASE}` : isSmallBin(bin) ? `S${bin - SMALL_BASE}` : String(bin));

/** A bin as a person types it; null when it isn't one. */
export function parseBin(text: string): number | null {
  const m = /^([so]?)\s*(\d{1,4})$/i.exec(text.trim());
  if (!m || Number(m[2]) < 1) return null;
  const n = Number(m[2]);
  return m[1] ? (m[1].toLowerCase() === "s" ? smallBin(n) : oversizeBin(n)) : n;
}

export const smallBinDrawer = (bin: number) => Math.ceil((bin - SMALL_BASE) / SMALL_PER_DRAWER);

/** Every small bin there is: the first three drawers' and, once those are full, the next drawer's. */
export function allSmallBins(used: Iterable<number>): number[] {
  const taken = new Set([...used].filter(isSmallBin));
  const highest = Math.max(0, ...[...taken].map((b) => b - SMALL_BASE));
  let count = Math.max(SMALL_DRAWERS, Math.ceil(highest / SMALL_PER_DRAWER)) * SMALL_PER_DRAWER;
  if (taken.size >= count) count += SMALL_PER_DRAWER;
  return Array.from({ length: count }, (_, i) => smallBin(i + 1));
}

/** The oversize drawer's bins: ten, and five more whenever they're full. */
export function allOversizeBins(used: Iterable<number>): number[] {
  const taken = new Set([...used].filter(isOversizeBin));
  let count = Math.max(10, Math.ceil(Math.max(0, ...[...taken].map((b) => b - OVERSIZE_BASE)) / 5) * 5);
  if (taken.size >= count) count += 5;
  return Array.from({ length: count }, (_, i) => oversizeBin(i + 1));
}

// A cutter is kept in its tube, so the tube has to fit. Tubes aren't in the library:
// this counts on one 20 mm longer than its cutter. With its label edge on the end, a 1x3 is open for
// about 110 mm, and it's 39 mm wide: two tubes for a 1/4" shank side by side.
const TUBE_EXTRA_MM = 20;
const OPENING_MM = 110;
const MAX_THICK_MM = 6.5;
export const SMALL_LIMIT = `1/4" thick and ${OPENING_MM - TUBE_EXTRA_MM} mm long`;

export type SmallFit = "fits" | "too-big" | "unknown";
type Sizes = Pick<CutterGeometry, "diameterMm" | "shankMm" | "oalMm">;

export const tubeLengthMm = (g: Sizes) => (g.oalMm ? g.oalMm + TUBE_EXTRA_MM : null);

/** Whether the cutter fits a small bin in its tube, with room for a second one. */
export function smallFit(g: Sizes): SmallFit {
  const tube = tubeLengthMm(g);
  if ((tube ?? 0) > OPENING_MM + 0.05 || Math.max(g.diameterMm ?? 0, g.shankMm ?? 0) > MAX_THICK_MM) return "too-big";
  return tube && g.diameterMm && g.shankMm ? "fits" : "unknown";
}
