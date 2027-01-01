import type { FusionTool } from "@/lib/fusion/snapshot";
import { ack } from "@/lib/import/review";
import type { NamingSpec, NamingSpecs, PlannedCutter, PlannedRta, ReviewItem } from "@/lib/import/types";
import { inferPurpose, proposeCutterName, rtaName, type ProposedName } from "@/lib/naming";

// Standard names on import. The cutter is named
// for what it is; the RTA is the cutter name + its purpose (option B). LBS
// comes from data/naming-specs.json: per cutter for reach end mills, per RTA
// for a face mill on an arbor. Anything the namer isn't sure of becomes one
// warning in the review queue; the Fusion name is kept on every row.

function lbsMmOf(spec: NamingSpec | undefined): number | null {
  if (spec?.lbsMm) return spec.lbsMm;
  if (spec?.lbsIn) return Math.round(spec.lbsIn * 25.4 * 1e4) / 1e4;
  return null;
}

// Not cutters: a probe and the chip fan keep their own names (OMP-40, Chip Fan).
function keepsOwnName(tool: FusionTool): boolean {
  return tool.geometry.fusionType === "probe" || /^chip fan$/i.test(tool.library);
}

function nameTool(tool: FusionTool, lbsMm: number | null, spec?: NamingSpec): ProposedName {
  if (keepsOwnName(tool)) return { name: tool.description, lengthStyle: null, doubts: [] };
  return proposeCutterName({
    fusionType: tool.geometry.fusionType,
    unit: tool.unit,
    diameterMm: tool.geometry.diameterMm,
    flutes: tool.geometry.flutes,
    cornerRadiusMm: tool.geometry.cornerRadiusMm || (spec?.cornerRadiusIn ? Math.round(spec.cornerRadiusIn * 25.4 * 1e4) / 1e4 : null),
    tipAngleDeg: tool.geometry.tipAngleDeg,
    taperAngleDeg: tool.geometry.taperAngleDeg,
    fluteLengthMm: tool.geometry.fluteLengthMm,
    description: tool.description,
    lbsMm,
    xD: spec?.xD ?? null,
    tsc: spec?.tsc ?? null,
    usableLengthMm: spec?.luMm ?? (spec?.luIn ? Math.round(spec.luIn * 25.4 * 1e4) / 1e4 : null),
    sizeLabel: spec?.sizeLabel ?? null,
    cornerChamferMm: spec?.cornerChamferMm ?? (spec?.cornerChamferIn ? Math.round(spec.cornerChamferIn * 25.4 * 1e4) / 1e4 : null),
    // Maker data on file means the size and unit were checked against the maker.
    makerChecked: !!spec,
  });
}

export function applyStandardNames(
  tools: FusionTool[],
  cutters: PlannedCutter[],
  rtas: PlannedRta[],
  specs: NamingSpecs,
  resolutions: Record<string, string>,
): { cutters: PlannedCutter[]; rtas: PlannedRta[]; review: ReviewItem[] } {
  const byGuid = new Map(tools.map((t) => [t.guid, t]));
  const cutterLbs = new Map<string, number | null>();
  const doubts: string[] = [];
  const doubtTools: FusionTool[] = [];

  const namedCutters = cutters.map((c) => {
    const tool = byGuid.get(c.sourceGuids[0])!;
    const spec = c.partNumber ? specs.cutters[`${c.manufacturer.toLowerCase()}|${c.partNumber.toLowerCase()}`] : undefined;
    const lbs = lbsMmOf(spec);
    cutterLbs.set(c.key, lbs);
    const p = nameTool(tool, lbs, spec);
    return { ...c, description: p.name, fusionName: tool.description, lengthStyle: p.lengthStyle, lbsMm: lbs };
  });

  const namedRtas = rtas.map((r) => {
    const tool = byGuid.get(r.fusionGuid)!;
    const spec = specs.rtas[r.fusionGuid];
    const cutterSpec = tool.productId ? specs.cutters[`${tool.vendor.toLowerCase()}|${tool.productId.toLowerCase()}`] : undefined;
    const assemblyLbs = lbsMmOf(spec);
    const p = nameTool(tool, assemblyLbs ?? cutterLbs.get(r.cutterKey) ?? null, cutterSpec);
    const notes = [...p.doubts, ...[cutterSpec?.note, spec?.note].filter((n): n is string => !!n)];
    if (notes.length > 0) {
      doubts.push(`T${r.fusionToolNumber} ${tool.description} → ${p.name}: ${notes.join("; ")}`);
      doubtTools.push(tool);
    }
    const purpose = spec?.purpose ?? inferPurpose(tool.library, tool.description);
    return { ...r, name: rtaName(p.name, purpose), purpose, lbsMm: assemblyLbs, fusionName: tool.description, nameDoubts: notes };
  });

  const review: ReviewItem[] = [];
  if (doubts.length > 0) {
    const key = "names-to-check";
    review.push({
      key,
      kind: "names-to-check",
      blocking: false,
      title: `${doubts.length} standard name${doubts.length === 1 ? "" : "s"} rest on something to check`,
      detail: ["Imported with the standard name; Fusion's name is kept on the row and still searchable.", ...doubts],
      tools: doubtTools.map((t) => ({ guid: t.guid, toolNumber: t.toolNumber, description: t.description })),
      ...ack(resolutions, key),
    });
  }
  return { cutters: namedCutters, rtas: namedRtas, review };
}
