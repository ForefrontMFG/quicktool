import { z } from "zod";
import { cleanMm, parseLengthExpr, toMm, unitFromFusion, type LengthUnit } from "@/lib/units";

// A Fusion "Standard Tools" snapshot (scripts/capture-fusion.ts) and its
// normalisation into mm. Fusion's toJson() gives geometry numbers in the
// tool's own unit (`unit`: "inches" | "millimeters"); holders carry their own
// `unit`. Stickout = `tool_bodyLength` (geometry LB).

const segmentSchema = z.object({
  height: z.number(),
  "lower-diameter": z.number(),
  "upper-diameter": z.number(),
});

const holderSchema = z.object({
  guid: z.string(),
  type: z.literal("holder"),
  description: z.string().default(""),
  vendor: z.string().default(""),
  "product-id": z.string().default(""),
  unit: z.string().default("millimeters"),
  gaugeLength: z.number(),
  segments: z.array(segmentSchema).default([]),
});

const toolSchema = z.object({
  guid: z.string(),
  type: z.string(),
  description: z.string().default(""),
  vendor: z.string().default(""),
  "product-id": z.string().default(""),
  unit: z.string().default("millimeters"),
  BMC: z.string().optional(),
  GRADE: z.string().optional(),
  expressions: z.record(z.string(), z.string()).default({}),
  geometry: z.record(z.string(), z.unknown()).default({}),
  holder: holderSchema.optional(),
  "post-process": z.object({ number: z.number().default(0) }).partial().default({}),
});

export const snapshotSchema = z.object({
  source: z.string().default("fusion:Standard Tools"),
  capturedAt: z.string().optional(),
  libraries: z.array(
    z.object({
      url: z.string(),
      /** Fusion's library format. A copy has to say the same one: under an older one Fusion works holder lengths out again. */
      version: z.number().optional(),
      tools: z.array(z.unknown()),
    }),
  ),
});
export type RawSnapshot = z.infer<typeof snapshotSchema>;

export type HolderSegment = { heightMm: number; lowerDiameterMm: number; upperDiameterMm: number };

export type FusionHolder = {
  guid: string;
  description: string;
  vendor: string;
  productId: string | null;
  unit: LengthUnit;
  gaugeLengthMm: number;
  profile: HolderSegment[];
};

// Modelling convention: Fusion's flute length holds the
// maker's usable length, and Fusion's shoulder length the maker's flute length.
export type CutterGeometry = {
  fusionType: string;
  diameterMm: number | null;
  flutes: number | null;
  fluteLengthMm: number | null;
  shoulderLengthMm: number | null;
  oalMm: number | null;
  shankMm: number | null;
  cornerRadiusMm: number | null;
  tipAngleDeg: number | null;
  // Fusion's taper (half) angle, for chamfer and dovetail mills.
  taperAngleDeg: number | null;
  toolMaterial: string | null;
  grade: string | null;
};

export type FusionTool = {
  guid: string;
  // Library path under the folder, e.g. "Drills", "Ferrous/Ferrous Ball".
  library: string;
  description: string;
  vendor: string;
  productId: string | null;
  /** A program's tool whose part # was put right: the one it still carries (document-tool.ts). */
  writtenProductId?: string;
  unit: LengthUnit;
  // post-process.number; 0 when unset.
  toolNumber: number;
  stickoutMm: number | null;
  // Fusion's holder copy gauge length + stickout: what Fusion simulates.
  assemblyGaugeLengthMm: number | null;
  holder: FusionHolder | null;
  geometry: CutterGeometry;
};

export type FusionLibrarySnapshot = {
  source: string;
  capturedAt: string | null;
  holders: FusionHolder[];
  tools: FusionTool[];
};

function libraryName(url: string): string {
  return url.replace(/^cloud:\/\/[^/]+\//, "");
}

function normalizeHolder(raw: z.infer<typeof holderSchema>): FusionHolder {
  const unit = unitFromFusion(raw.unit);
  return {
    guid: raw.guid,
    description: raw.description.trim(),
    vendor: raw.vendor.trim(),
    productId: raw["product-id"].trim() || null,
    unit,
    gaugeLengthMm: toMm(raw.gaugeLength, unit),
    profile: raw.segments.map((s) => ({
      heightMm: toMm(s.height, unit),
      lowerDiameterMm: toMm(s["lower-diameter"], unit),
      upperDiameterMm: toMm(s["upper-diameter"], unit),
    })),
  };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function normalizeTool(raw: z.infer<typeof toolSchema>, library: string): FusionTool {
  const unit = unitFromFusion(raw.unit);
  const g = raw.geometry;
  const e = raw.expressions;
  // Geometry numbers first (always present in toJson), expressions as fallback.
  const len = (geomKey: string, exprKey: string): number | null => {
    const v = num(g[geomKey]);
    return v !== null ? toMm(v, unit) : parseLengthExpr(e[exprKey], unit);
  };
  const assembly = num(g.assemblyGaugeLength);
  const stickout = len("LB", "tool_bodyLength");
  const holderGl = raw.holder ? toMm(raw.holder.gaugeLength, unitFromFusion(raw.holder.unit)) : null;
  const flutes = num(g.NOF);
  return {
    guid: raw.guid,
    library,
    description: raw.description.trim(),
    vendor: raw.vendor.trim(),
    productId: raw["product-id"].trim() || null,
    unit,
    toolNumber: raw["post-process"].number ?? 0,
    stickoutMm: stickout,
    // What Fusion simulates: its holder copy's gauge length + body length.
    // Fusion's own assemblyGaugeLength field disagrees with that on a few
    // tools (T46, T52, T37: 1.6 mm, a stale holder), so it's only a fallback.
    assemblyGaugeLengthMm: holderGl !== null && stickout !== null
      ? cleanMm(holderGl + stickout)
      : assembly === null ? null : toMm(assembly, unit),
    holder: raw.holder ? normalizeHolder(raw.holder) : null,
    geometry: {
      fusionType: raw.type,
      diameterMm: len("DC", "tool_diameter"),
      flutes: flutes && flutes > 0 ? flutes : null,
      fluteLengthMm: len("LCF", "tool_fluteLength"),
      shoulderLengthMm: len("shoulder-length", "tool_shoulderLength"),
      oalMm: len("OAL", "tool_overallLength"),
      shankMm: len("SFDM", "tool_shaftDiameter"),
      cornerRadiusMm: (() => {
        const re = num(g.RE);
        return re && re > 0 ? toMm(re, unit) : null;
      })(),
      tipAngleDeg: (() => {
        const sig = num(g.SIG);
        return sig && sig > 0 ? cleanMm(sig) : null;
      })(),
      taperAngleDeg: (() => {
        const ta = num(g.TA);
        return ta && ta > 0 ? ta : null;
      })(),
      toolMaterial: raw.BMC ?? null,
      grade: raw.GRADE ?? null,
    },
  };
}

/** Parse and normalise a snapshot. Throws on a malformed entry, naming it. */
export function normalizeSnapshot(input: unknown): FusionLibrarySnapshot {
  const snap = snapshotSchema.parse(input);
  const holders: FusionHolder[] = [];
  const tools: FusionTool[] = [];
  for (const lib of snap.libraries) {
    const library = libraryName(lib.url);
    for (const entry of lib.tools) {
      const type = (entry as { type?: unknown }).type;
      const where = `${library}: ${(entry as { description?: unknown }).description ?? "?"}`;
      if (type === "holder") {
        const parsed = holderSchema.safeParse(entry);
        if (!parsed.success) throw new Error(`Bad holder (${where}): ${parsed.error.message}`);
        holders.push(normalizeHolder(parsed.data));
      } else {
        const parsed = toolSchema.safeParse(entry);
        if (!parsed.success) throw new Error(`Bad tool (${where}): ${parsed.error.message}`);
        tools.push(normalizeTool(parsed.data, library));
      }
    }
  }
  return { source: snap.source, capturedAt: snap.capturedAt ?? null, holders, tools };
}

/**
 * One tool from a Fusion document (the Tool Swap add-in sends tool.toJson()
 * per distinct tool), normalised like a library tool. Throws on a malformed one.
 */
export function normalizeDocumentTool(input: unknown, library = "document"): FusionTool {
  const parsed = toolSchema.safeParse(input);
  if (!parsed.success) throw new Error(`Bad document tool: ${parsed.error.message}`);
  return normalizeTool(parsed.data, library);
}
