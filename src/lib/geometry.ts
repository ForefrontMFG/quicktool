import { z } from "zod";
import { COLLET_TYPES } from "@/lib/collets";

// The shapes stored in ComponentItem.geometry (always mm). Parsed with
// safeParse on read so a hand-edited row shows "—" instead of crashing a page.

const segment = z.object({ heightMm: z.number(), lowerDiameterMm: z.number(), upperDiameterMm: z.number() });

export const holderGeometrySchema = z.object({
  gaugeLengthMm: z.number(),
  profile: z.array(segment).default([]),
  fusionGuid: z.string().nullable().optional(),
});
export type HolderGeometry = z.infer<typeof holderGeometrySchema>;

const optNum = z.number().nullable().optional();

export const cutterGeometrySchema = z.object({
  fusionType: z.string().optional(),
  diameterMm: optNum,
  flutes: optNum,
  fluteLengthMm: optNum,
  shoulderLengthMm: optNum,
  oalMm: optNum,
  shankMm: optNum,
  cornerRadiusMm: optNum,
  tipAngleDeg: optNum,
  taperAngleDeg: optNum,
  toolMaterial: z.string().nullable().optional(),
  grade: z.string().nullable().optional(),
  fusionGuids: z.array(z.string()).optional(),
});
export type CutterGeometry = z.infer<typeof cutterGeometrySchema>;

export function parseHolderGeometry(json: unknown): HolderGeometry | null {
  const r = holderGeometrySchema.safeParse(json);
  return r.success ? r.data : null;
}

export function parseCutterGeometry(json: unknown): CutterGeometry {
  const r = cutterGeometrySchema.safeParse(json);
  return r.success ? r.data : {};
}

/** Parts added by hand: collets, extensions, inserts, nuts, studs, screws, wrenches. */
export const partGeometrySchema = z.object({
  /** COLLET: the series it is (ER16). EXTENSION: the collet series it takes; null when it holds the tool itself. */
  series: z.string().nullable().optional(),
  /** COLLET: the shank it holds. */
  sizeMm: optNum,
  colletType: z.enum(COLLET_TYPES).nullable().optional(),
  /** EXTENSION: its own shank, and its length over all. */
  shankMm: optNum,
  lengthMm: optNum,
  /** INSERT: the maker's grade, and what it's for ("Aluminum"). */
  grade: z.string().nullable().optional(),
  workMaterial: z.string().nullable().optional(),
  /** The rest: a size in words (`M3x0.5`, `T15`). */
  size: z.string().nullable().optional(),
});
export type PartGeometry = z.infer<typeof partGeometrySchema>;

export function parsePartGeometry(json: unknown): PartGeometry {
  const r = partGeometrySchema.safeParse(json);
  return r.success ? r.data : {};
}
