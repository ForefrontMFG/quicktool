import "server-only";
import { db } from "@/lib/db";
import { partKey } from "@/lib/import/plan-cutters";
import { planImport, summarize, type PlanSummary } from "@/lib/import/plan";
import { IMPORT_CONFIG, readNamingSpecs, readOldList, readSnapshot } from "@/lib/import/sources";
import { isAppCutter, isAppHolderKey, waitingWhere } from "@/lib/app-made";
import { parseCutterGeometry, parseHolderGeometry } from "@/lib/geometry";
import type { ExistingLibrary, ImportPlan } from "@/lib/import/types";

// Reads what the planner needs from the database: saved review decisions and
// what the library already holds.

export async function loadExistingLibrary(): Promise<ExistingLibrary> {
  const [items, rtas, waiting] = await Promise.all([
    db.componentItem.findMany({ select: { kind: true, status: true, description: true, geometry: true, importKey: true, manufacturer: true, partNumber: true, cuttingToolNumber: true, formerCuttingToolNumber: true } }),
    db.rtaDefinition.findMany({
      select: {
        rtaNumber: true,
        fusionGuid: true,
        formerFusionGuid: true,
        stickoutMm: true,
        stockingStatus: true,
        residentToolNumber: true,
        fusionToolNumber: true,
        name: true,
        holder: { select: { importKey: true } },
        cutter: { select: { importKey: true, manufacturer: true } },
      },
    }),
    db.rtaDefinition.findMany({
      where: waitingWhere,
      select: { id: true, rtaNumber: true, name: true, stickoutMm: true, residentToolNumber: true, holder: { select: { importKey: true } }, cutter: { select: { importKey: true, kind: true } } },
      orderBy: { rtaNumber: "asc" },
    }),
  ]);
  const existing: ExistingLibrary = {
    itemKeys: new Set(),
    keyByPart: new Map(),
    ctByItemKey: new Map(),
    usedCts: new Set(),
    usedRtaNumbers: new Set(),
    rtasByGuid: new Map(),
    homes: new Map(),
    replacedGuids: new Set(),
    waiting: waiting.map((w) => ({
      id: w.id,
      isBody: w.cutter.kind === "BODY",
      rtaNumber: w.rtaNumber!,
      name: w.name,
      holderKey: w.holder.importKey,
      cutterKey: w.cutter.importKey,
      stickoutMm: w.stickoutMm.toNumber(),
      residentToolNumber: w.residentToolNumber,
    })),
    appHolders: [],
    appCutters: new Map(),
  };
  for (const i of items) {
    if (i.importKey) existing.itemKeys.add(i.importKey);
    if (isAppHolderKey(i.importKey) && i.status !== "RETIRED") {
      existing.appHolders!.push({
        key: i.importKey,
        manufacturer: i.manufacturer,
        partNumber: i.partNumber,
        description: i.description,
        gaugeLengthMm: parseHolderGeometry(i.geometry)?.gaugeLengthMm ?? 0,
      });
    }
    if (isAppCutter(i)) {
      const { diameterMm = null, flutes = null, cornerRadiusMm = null } = parseCutterGeometry(i.geometry);
      existing.appCutters!.set(i.importKey!, { description: i.description, diameterMm, flutes, cornerRadiusMm });
    }
    // Imported without a part #, which somebody typed in the app since: Fusion's tool with that part # is it.
    if (i.importKey?.startsWith("cutter:tool:") && i.partNumber) existing.keyByPart!.set(partKey(i.manufacturer, i.partNumber), i.importKey);
    // A body's old number is its inserts' now, or nobody's: never given out again.
    if (i.formerCuttingToolNumber !== null) existing.usedCts.add(i.formerCuttingToolNumber);
    if (i.cuttingToolNumber !== null) {
      existing.usedCts.add(i.cuttingToolNumber);
      if (i.importKey) existing.ctByItemKey.set(i.importKey, i.cuttingToolNumber);
    }
  }
  for (const r of rtas) {
    if (r.rtaNumber !== null) existing.usedRtaNumbers.add(r.rtaNumber);
    if (r.residentToolNumber !== null) existing.homes!.set(r.residentToolNumber, { rtaNumber: r.rtaNumber, name: r.name });
    if (r.formerFusionGuid) existing.replacedGuids.add(r.formerFusionGuid);
    if (r.fusionGuid) {
      existing.rtasByGuid.set(r.fusionGuid, {
        rtaNumber: r.rtaNumber,
        holderKey: r.holder.importKey,
        cutterKey: r.cutter.importKey,
        stickoutMm: r.stickoutMm.toNumber(),
        manufacturer: r.cutter.manufacturer,
        retired: r.stockingStatus === "RETIRED",
        residentToolNumber: r.residentToolNumber,
        fusionToolNumber: r.fusionToolNumber,
      });
    }
  }
  return existing;
}

export async function loadResolutions(): Promise<Record<string, string>> {
  const rows = await db.importResolution.findMany({ select: { reviewKey: true, choice: true } });
  return Object.fromEntries(rows.map((r) => [r.reviewKey, r.choice]));
}

/** The current import plan: data/ snapshot + old list numbers + decisions + library state. */
export async function loadPlan(): Promise<{ plan: ImportPlan; summary: PlanSummary }> {
  const [existing, resolutions] = await Promise.all([loadExistingLibrary(), loadResolutions()]);
  const plan = planImport({
    snapshot: readSnapshot(),
    oldList: readOldList(),
    namingSpecs: readNamingSpecs(),
    resolutions,
    existing,
    config: IMPORT_CONFIG,
  });
  return { plan, summary: summarize(plan) };
}
