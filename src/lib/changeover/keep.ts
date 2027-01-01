import "server-only";
import { MACHINE } from "@/lib/config";
import { startingChangerSize } from "@/lib/changer-size";
import type { JobToolDisposition, Prisma } from "@/generated/prisma/client";
import { describeTool } from "@/lib/changeover/plan";
import { programMeasures } from "@/lib/changeover/program-measures";
import { IMPORT_CONFIG } from "@/lib/import/sources";
import { db } from "@/lib/db";
import { readDocumentTool } from "@/lib/fusion/document-tool";
import type { FusionTool } from "@/lib/fusion/snapshot";
import { findTwin, lastCuttingToolNumber } from "@/lib/identity";
import { cutterKeyFor } from "@/lib/import/plan-cutters";
import { holderKey } from "@/lib/import/plan-holders";
import { proposeCutterName } from "@/lib/naming";
import { rtaSignature } from "@/lib/signature";

// A job tool after the job: keep it as a new RTA,
// assembled (PREBUILT, keeping the length the control measured) or as a
// recipe (BUILD_ON_DEMAND, taken apart), or discard it. Kept tools get the
// next RTA # above the machine's highest T# (a guest; numbers are never reused). The holder must
// already be in the library; the cutter is found by part # or added with
// the next CT #, the way the import does it.

type Tx = Prisma.TransactionClient;
export type KeepResult = { ok: true; rtaNumber: number | null } | { ok: false; status: 404 | 409; error: string };

export const FIRST_GUEST_NUMBER = MACHINE.highestTool + 1;
const refuse = (error: string, status: 404 | 409 = 409): KeepResult => ({ ok: false, status, error });

export async function decideJobTool(planId: string, lineId: string, choice: JobToolDisposition): Promise<KeepResult> {
  return db.$transaction(async (tx) => {
    const line = await tx.changeoverLine.findUnique({ where: { id: lineId }, include: { plan: true } });
    if (!line || line.planId !== planId) return refuse("Not found", 404);
    if (line.action !== "JOB_BUILD") return refuse("Only job tools are kept or discarded.");
    if (line.disposition) return refuse("This job tool has already been decided.");
    if (line.plan.status !== "LOADING" && line.plan.status !== "VERIFIED") {
      return refuse("Decide job tools once the job is loaded (Start loading), before closing the plan.");
    }
    if (choice === "DISCARDED") {
      await tx.changeoverLine.update({ where: { id: lineId }, data: { disposition: choice } });
      return { ok: true, rtaNumber: null };
    }
    if (!line.toolJson) return refuse("This plan was made before Check kept the Fusion tool. Run Check again to keep it.");
    const tool = readDocumentTool(line.toolJson);
    if (tool.stickoutMm === null) return refuse("The Fusion tool has no stickout (body length).");

    const holder = await findHolder(tx, tool);
    if (!holder) return refuse(`Its holder (${tool.holder?.description ?? "none"}) isn't in the library. Add the holder first.`);
    const cutter = await findOrAddCutter(tx, tool);

    // Nothing was written yet: a body is always one the library has.
    if (cutter.kind === "BODY") {
      return refuse(`${cutter.description} is a body with inserts, and the app can't tell which ones are in it. To keep it, add it to Standard Tools in Fusion, import it and choose its inserts. Choose Discard here.`);
    }

    const signature = rtaSignature({ holderId: holder.id, colletId: null, cutterId: cutter.id, stickoutMm: tool.stickoutMm });
    const twin = await findTwin(tx, { holderId: holder.id, cutterId: cutter.id, stickoutMm: tool.stickoutMm });
    if (twin?.stockingStatus === "RETIRED") return refuse(`It's RTA #${twin.rtaNumber} ${twin.name}, which is retired. Choose Discard once the job is done.`);
    if (twin) return refuse(`Same holder, cutter and stickout as RTA #${twin.rtaNumber} ${twin.name}. Use that RTA instead.`);

    const last = await tx.rtaDefinition.aggregate({ _max: { rtaNumber: true } });
    const rtaNumber = Math.max(FIRST_GUEST_NUMBER, (last._max.rtaNumber ?? 0) + 1);
    const guidTaken = await tx.rtaDefinition.findUnique({ where: { fusionGuid: tool.guid }, select: { id: true } });
    const rta = await tx.rtaDefinition.create({
      data: {
        rtaNumber,
        jobLabel: line.plan.title,
        name: cutter.description,
        fusionName: tool.description || null,
        holderId: holder.id,
        cutterId: cutter.id,
        stickoutMm: tool.stickoutMm,
        signature,
        stockingStatus: choice === "KEPT_BUILT" ? "PREBUILT" : "BUILD_ON_DEMAND",
        nominalGaugeLengthMm: tool.assemblyGaugeLengthMm,
        touchOff: programMeasures({ ...tool, source: line.toolJson }, IMPORT_CONFIG.programMeasuresUpToMm) ? "AUTO" : "MANUAL",
        changerSize: startingChangerSize(tool.geometry.diameterMm),
        fusionGuid: guidTaken ? null : tool.guid,
      },
    });

    if (choice === "KEPT_BUILT" && line.toolNumber !== null) await keepAssembled(tx, line.plan, line.toolNumber, rta.id, line.status === "DONE");
    await tx.changeoverLine.update({ where: { id: lineId }, data: { disposition: choice, rtaDefinitionId: rta.id } });
    return { ok: true, rtaNumber };
  });
}

async function findHolder(tx: Tx, tool: FusionTool) {
  if (!tool.holder) return null;
  const byGuid = await tx.componentItem.findUnique({ where: { importKey: holderKey(tool.holder.guid) }, select: { id: true } });
  if (byGuid) return byGuid;
  const byName = await tx.componentItem.findMany({
    where: { kind: "HOLDER", description: { equals: tool.holder.description.trim(), mode: "insensitive" } },
    select: { id: true },
  });
  return byName.length === 1 ? byName[0] : null;
}

async function findOrAddCutter(tx: Tx, tool: FusionTool) {
  const key = cutterKeyFor(tool);
  const select = { id: true, kind: true, description: true } as const;
  const byKey = await tx.componentItem.findUnique({ where: { importKey: key }, select });
  if (byKey) return byKey;
  if (tool.productId) {
    const byPart = await tx.componentItem.findFirst({
      where: {
        kind: { in: ["CUTTER", "BODY"] },
        partNumber: { equals: tool.productId, mode: "insensitive" },
        manufacturer: { equals: tool.vendor.trim(), mode: "insensitive" },
      },
      select,
    });
    if (byPart) return byPart;
  }
  const g = tool.geometry;
  const proposed = proposeCutterName({
    fusionType: g.fusionType,
    unit: tool.unit,
    diameterMm: g.diameterMm,
    flutes: g.flutes,
    cornerRadiusMm: g.cornerRadiusMm,
    tipAngleDeg: g.tipAngleDeg,
    taperAngleDeg: g.taperAngleDeg,
    fluteLengthMm: g.fluteLengthMm,
    description: tool.description,
  });
  const ct = (await lastCuttingToolNumber(tx)) + 1;
  const now = new Date();
  const item = await tx.componentItem.create({
    data: {
      kind: "CUTTER",
      manufacturer: tool.vendor.trim() || "—",
      partNumber: tool.productId,
      description: proposed.name.includes("?") ? describeTool(tool) : proposed.name,
      fusionName: tool.description || null,
      lengthStyle: proposed.lengthStyle,
      nativeUnit: tool.unit,
      geometry: { ...g, fusionGuids: [tool.guid] } as Prisma.InputJsonValue,
      cuttingToolNumber: ct,
      importKey: key,
    },
    select,
  });
  // Initial bin # = CT #, unless something already holds that bin.
  const taken = await tx.binAssignment.findFirst({ where: { binNumber: ct, status: { in: ["OPEN", "RESERVED"] } } });
  if (!taken) await tx.binAssignment.create({ data: { binNumber: ct, itemId: item.id, status: "OPEN", startedAt: now } });
  return item;
}

/**
 * Kept built: the build stays in its flex slot as a guest. It carries the
 * length the control measured only when the line was touched off during this
 * plan (DONE); otherwise the control's length may be another tool's, so the
 * build has no length and needs a touch-off.
 */
async function keepAssembled(
  tx: Tx,
  plan: { machineId: string; loadingAt: Date | null },
  toolNumber: number,
  rtaId: string,
  touchedOff: boolean,
) {
  const now = new Date();
  const reading = touchedOff
    ? await tx.machineReading.findUnique({ where: { machineId_toolNumber: { machineId: plan.machineId, toolNumber } } })
    : null;
  const length = reading?.lengthMm && reading.lengthMm.toNumber() > 0 ? reading.lengthMm : null;
  const build = await tx.rtaBuild.create({
    data: {
      rtaDefinitionId: rtaId,
      buildSeq: 1,
      status: "BUILT",
      builtAt: plan.loadingAt ?? now,
      measuredLengthMm: length,
      measuredAt: length ? reading!.readAt : null,
      measuredOnMachineId: length ? plan.machineId : null,
      measureSource: length ? "CONTROL" : null,
      lengthTrusted: !!length,
      needsTouchOff: !length,
      lengthWearMm: reading?.lengthWearMm ?? 0,
      diameterWearMm: reading?.diameterWearMm ?? 0,
      wearCapturedAt: reading ? reading.readAt : null,
    },
  });
  const slot = await tx.toolSlot.findUnique({ where: { machineId_toolNumber: { machineId: plan.machineId, toolNumber } } });
  if (slot && !slot.rtaBuildId) {
    await tx.toolSlot.update({ where: { id: slot.id }, data: { rtaBuildId: build.id, assignedAt: now } });
    await tx.slotEvent.create({ data: { slotId: slot.id, type: "ASSIGN", rtaBuildId: build.id, source: "plan" } });
  }
}
