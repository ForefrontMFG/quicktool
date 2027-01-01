import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { CONFIG, MACHINE } from "@/lib/config";
import { normalizeSnapshot, type FusionLibrarySnapshot } from "@/lib/fusion/snapshot";
import { NO_NAMING_SPECS, type ImportConfig, type NamingSpecs, type OldListTool } from "@/lib/import/types";

// What the import reads. data/ is yours and git ignores it: "Read Fusion again" on the import
// page writes data/standard-tools.json. Until then the import shows the sample tools.

/** `toolCorrections` is for a shop that adds its own: a part # that's wrong in old programs (src/lib/import/types.ts). */
export const IMPORT_CONFIG: ImportConfig = {
  numberKeepers: CONFIG.fusion.numberKeepers,
  programMeasuresUpToMm: MACHINE.programMeasuresUpToMm,
  vendorAliases: CONFIG.fusion.vendorAliases,
  toolCorrections: {},
  guidAliases: CONFIG.fusion.guidAliases,
  vendorInfoConfirmed: [],
  excludedTools: CONFIG.fusion.leaveOut,
  retirements: {},
};

const data = (...file: string[]) => path.join(process.cwd(), "data", ...file);

const SAMPLE = data("sample", "standard-tools.json");

/** Still the sample tools: nothing has been read from Fusion yet. */
export const isSample = (): boolean => !existsSync(path.join(process.cwd(), "data", "standard-tools.json"));

/** The library as it was last read from Fusion, or the sample tools, as Fusion wrote it. */
export const readRawSnapshot = (): unknown => JSON.parse(readFileSync(isSample() ? SAMPLE : data("standard-tools.json"), "utf8"));
export const readSample = (): FusionLibrarySnapshot => normalizeSnapshot(JSON.parse(readFileSync(SAMPLE, "utf8")));

export function readSnapshot(): FusionLibrarySnapshot {
  return normalizeSnapshot(readRawSnapshot());
}

const oldListSchema = z.object({
  tools: z.array(
    z.object({
      fusionGuid: z.string(),
      cuttingToolNumber: z.number().int().nullable(),
      manufacturer: z.string().nullable(),
      partNumber: z.string().nullable(),
      supplier: z.string().nullable(),
      unitCost: z.number().nullable(),
      leadTimeDays: z.number().int().nullable(),
    }),
  ),
});

/** The CT numbers, suppliers and prices of a tool list you had before, to carry over. Optional. */
export function readOldList(): OldListTool[] {
  return existsSync(data("old-tools.json")) ? oldListSchema.parse(JSON.parse(readFileSync(data("old-tools.json"), "utf8"))).tools : [];
}

const specSchema = z.object({
  lbsIn: z.number().optional(),
  lbsMm: z.number().optional(),
  xD: z.number().optional(),
  tsc: z.boolean().optional(),
  luIn: z.number().optional(),
  luMm: z.number().optional(),
  sizeLabel: z.string().optional(),
  cornerChamferIn: z.number().optional(),
  cornerRadiusIn: z.number().optional(),
  cornerChamferMm: z.number().optional(),
  purpose: z.string().optional(),
  note: z.string().optional(),
  source: z.string().optional(),
});

/** Facts Fusion doesn't have, such as a maker's usable length. Optional. */
export function readNamingSpecs(): NamingSpecs {
  if (!existsSync(data("naming-specs.json"))) return NO_NAMING_SPECS;
  const raw = JSON.parse(readFileSync(data("naming-specs.json"), "utf8"));
  return z
    .object({ cutters: z.record(z.string(), specSchema), rtas: z.record(z.string(), specSchema) })
    .parse(raw);
}
