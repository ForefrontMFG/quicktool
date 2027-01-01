import { normalizeDocumentTool, type FusionTool } from "@/lib/fusion/snapshot";
import { IMPORT_CONFIG } from "@/lib/import/sources";

type Correction = (typeof IMPORT_CONFIG.toolCorrections)[string];

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const near = (a: number | null, b: number, tol: number) => a !== null && Math.abs(a - b) <= tol;

/**
 * A tool from a program, with its part # put right when Fusion had a wrong one.
 * Fusion never updates old programs (each keeps its own copy of the tool), and
 * a tool whose part # differs isn't taken for the library's: without this a
 * program's T60 would be planned as T57, whose part # Fusion gave it.
 *
 * A copy keeps the guid even when it's edited into another tool, so the part #
 * is only changed while the tool is still that size (and tip angle or corner
 * radius, where the wrong part # is a real tool of the same diameter). A corner
 * radius also finds the tool in a copy with another guid. `writtenProductId` lets
 * matchTool prefer an RTA the original part # fits exactly.
 */
export function readDocumentTool(input: unknown): FusionTool {
  const raw = normalizeDocumentTool(input);
  const { toolCorrections, guidAliases, vendorAliases } = IMPORT_CONFIG;
  // The library has the maker spelled right, whatever Fusion says.
  const tool = raw.vendor && vendorAliases[raw.vendor] ? { ...raw, vendor: vendorAliases[raw.vendor] } : raw;
  const isIt = (c: Correction | undefined): boolean => {
    const was = c?.inPrograms;
    if (!c?.productId || !was || norm(tool.productId) !== norm(was.productId)) return false;
    if (!near(tool.geometry.diameterMm, was.diameterMm, 0.01)) return false;
    if (was.tipAngleDeg !== undefined && !near(tool.geometry.tipAngleDeg, was.tipAngleDeg, 0.5)) return false;
    return was.cornerRadiusMm === undefined || near(tool.geometry.cornerRadiusMm, was.cornerRadiusMm, 0.02);
  };
  const own = toolCorrections[guidAliases[tool.guid] ?? tool.guid];
  const fix = isIt(own) ? own : Object.values(toolCorrections).find((c) => c.inPrograms?.cornerRadiusMm !== undefined && isIt(c));
  if (!fix) return tool;
  const right = { ...tool, productId: fix.productId!, vendor: fix.vendor ?? tool.vendor };
  // The angle or the radius already showed it isn't the tool the wrong part # names.
  if (fix.inPrograms!.tipAngleDeg !== undefined || fix.inPrograms!.cornerRadiusMm !== undefined) return right;
  return { ...right, writtenProductId: tool.productId! };
}

/** Fusion's length for the whole assembly, from the spindle's gauge line to the tip. Null when the tool can't be read. */
export function fusionLengthMm(toolJson: unknown): number | null {
  try {
    return readDocumentTool(toolJson).assemblyGaugeLengthMm;
  } catch {
    return null;
  }
}
