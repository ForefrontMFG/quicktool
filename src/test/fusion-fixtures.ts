// Builders for raw Fusion tool-library JSON (the shape tool.toJson() gives
// and scripts/capture-fusion.ts saves), so tests go through the same
// normalisation as the real snapshot in data/standard-tools.json.

type Raw = Record<string, unknown>;

let seq = 0;
function guid(prefix: string): string {
  seq += 1;
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

export function rawHolder(overrides: Partial<{
  guid: string;
  description: string;
  vendor: string;
  productId: string;
  unit: "inches" | "millimeters";
  gaugeLength: number;
  segments: { height: number; "lower-diameter": number; "upper-diameter": number }[];
}> = {}): Raw {
  return {
    guid: overrides.guid ?? guid("holder"),
    type: "holder",
    description: overrides.description ?? "ER16 4\" GL",
    vendor: overrides.vendor ?? "Haas",
    "product-id": overrides.productId ?? "",
    unit: overrides.unit ?? "millimeters",
    gaugeLength: overrides.gaugeLength ?? 101.6,
    segments: overrides.segments ?? [
      { height: 82.55, "lower-diameter": 28, "upper-diameter": 28 },
      { height: 19.05, "lower-diameter": 63.5, "upper-diameter": 63.5 },
    ],
  };
}

/** The Holders-library holder every rawTool() sits in unless told otherwise. */
export const DEFAULT_HOLDER: Raw = rawHolder({ guid: "H-DEFAULT", productId: "ER16-4GL" });

export function rawTool(overrides: Partial<{
  guid: string;
  type: string;
  description: string;
  vendor: string;
  productId: string;
  unit: "inches" | "millimeters";
  number: number;
  diameter: number;
  flutes: number;
  bodyLength: number;
  holder: Raw | null;
}> = {}): Raw {
  const unit = overrides.unit ?? "millimeters";
  const holder = overrides.holder === undefined ? DEFAULT_HOLDER : overrides.holder;
  const body = overrides.bodyLength ?? (unit === "inches" ? 1 : 25);
  const holderGl = holder ? (holder.gaugeLength as number) * (holder.unit === "inches" ? 25.4 : 1) : 0;
  const assembly = unit === "inches" ? holderGl / 25.4 + body : holderGl + body;
  return {
    guid: overrides.guid ?? guid("tool"),
    type: overrides.type ?? "flat end mill",
    description: overrides.description ?? "6MM 3FL EM",
    vendor: overrides.vendor ?? "Acmetal",
    "product-id": overrides.productId ?? "",
    unit,
    BMC: "carbide",
    GRADE: "generic",
    expressions: { tool_unit: `'${unit}'` },
    geometry: {
      DC: overrides.diameter ?? (unit === "inches" ? 0.25 : 6),
      NOF: overrides.flutes ?? 3,
      LB: body,
      LCF: unit === "inches" ? 0.75 : 18,
      OAL: unit === "inches" ? 2.5 : 57,
      SFDM: unit === "inches" ? 0.25 : 6,
      RE: 0,
      assemblyGaugeLength: assembly,
    },
    ...(holder ? { holder } : {}),
    "post-process": { number: overrides.number ?? 50 },
  };
}

/** A snapshot in the capture script's format. */
export function rawSnapshot(holders: Raw[], tools: Raw[]): Raw {
  return {
    source: "fusion:Standard Tools",
    capturedAt: "2026-11-01T22:00:00.000Z",
    libraries: [
      { url: "cloud://Standard Tools/Holders", tools: holders },
      { url: "cloud://Standard Tools/Milling", tools },
    ],
  };
}
