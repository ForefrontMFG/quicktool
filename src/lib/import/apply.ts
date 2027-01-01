import "server-only";
import { startingChangerSize } from "@/lib/changer-size";
import { waitingWhere } from "@/lib/app-made";
import { touchOffAfter } from "@/lib/cutter-form";
import { db } from "@/lib/db";
import { parseCutterGeometry } from "@/lib/geometry";
import { IMPORT_CONFIG } from "@/lib/import/sources";
import type { Prisma } from "@/generated/prisma/client";
import { cuttersNeeded, holdersNeeded, slotRange, summarize } from "@/lib/import/plan";
import type { ImportPlan, PlannedCutter, PlannedHolder } from "@/lib/import/types";
import { ensureMachine } from "@/lib/machines";
import { findTwin } from "@/lib/identity";
import { startingMaterials } from "@/lib/materials";
import { rtaSignature } from "@/lib/signature";

// Commit an import plan. Creates only what's missing:
// existing items, RTAs and builds are never changed, so a re-run is safe and
// holder definitions already in the library are never touched. Nothing is
// written to Fusion and nothing is sent to the machine.

export type CommitResult = {
  importRunId: string;
  holdersCreated: number;
  cuttersCreated: number;
  rtasCreated: number;
  buildsCreated: number;
  slotsAssigned: number;
  binsOpened: number;
  /** RTAs made in the app that are in Fusion now. */
  rtasLinked: number;
  /** Ready RTAs whose parts + stickout match an RTA already in the library. */
  signatureClashes: string[];
  stillInReview: number;
};

export function createHolder(tx: Prisma.TransactionClient, h: PlannedHolder) {
  return tx.componentItem.create({
    data: {
      kind: "HOLDER",
      manufacturer: h.manufacturer,
      partNumber: h.partNumber,
      description: h.description,
      nativeUnit: h.nativeUnit,
      geometry: { gaugeLengthMm: h.gaugeLengthMm, profile: h.profile, fusionGuid: h.fusionGuid },
      importKey: h.key,
    },
    select: { id: true },
  });
}

/** Adds a planned cutter, in the bin with its own number unless something already holds that bin. `bin`: another free one, checked by the caller. */
export async function createCutter(tx: Prisma.TransactionClient, c: PlannedCutter, cuttingToolNumber: number | null, now: Date, bin: number | null = null) {
  const item = await tx.componentItem.create({
    data: {
      kind: c.kind,
      manufacturer: c.manufacturer,
      partNumber: c.partNumber,
      description: c.description,
      fusionName: c.fusionName,
      lengthStyle: c.lengthStyle,
      lbsMm: c.lbsMm,
      nativeUnit: c.nativeUnit,
      geometry: { ...c.geometry, fusionGuids: c.sourceGuids } as Prisma.InputJsonValue,
      cuttingToolNumber,
      supplierName: c.supplierName,
      unitCost: c.unitCost,
      leadTimeDays: c.leadTimeDays,
      importKey: c.key,
      status: c.status,
      retiredAt: c.status === "RETIRED" ? now : null,
    },
  });
  // A retired cutter keeps its CT # but gets no bin.
  if (cuttingToolNumber === null || c.status !== "ACTIVE") return { id: item.id, binOpened: false };
  const taken = await tx.binAssignment.findFirst({
    where: { binNumber: bin ?? cuttingToolNumber, status: { in: ["OPEN", "RESERVED"] } },
  });
  if (taken) return { id: item.id, binOpened: false };
  await tx.binAssignment.create({ data: { binNumber: bin ?? cuttingToolNumber, itemId: item.id, status: "OPEN", startedAt: now } });
  return { id: item.id, binOpened: true };
}

/** A cutter that turns out to be too big for the setter: its tools are touched off by hand from now on, in an open plan too, and one that was rotated on the setter once more. */
export async function fixTouchOff(tx: Prisma.TransactionClient, cutterId: string, before: unknown, after: unknown): Promise<void> {
  if (touchOffAfter("AUTO", parseCutterGeometry(before), parseCutterGeometry(after), IMPORT_CONFIG.programMeasuresUpToMm) === "AUTO") return;
  await tx.rtaBuild.updateMany({ where: { rtaDefinition: { cutterId, touchOff: "AUTO" }, status: "BUILT" }, data: { needsTouchOff: true } });
  await tx.rtaDefinition.updateMany({ where: { cutterId, touchOff: "AUTO" }, data: { touchOff: "MANUAL" } });
  await tx.changeoverLine.updateMany({ where: { rtaDefinition: { cutterId }, status: "OPEN", plan: { status: { in: ["DRAFT", "LOADING", "VERIFIED"] } } }, data: { manualTouchOff: true } });
}

/** Notes which holder, cutter or tool in Fusion is one that was made in the app. The RTA stays as it is; its parts get Fusion's sizes. */
async function linkAppMade(tx: Prisma.TransactionClient, { links }: ImportPlan): Promise<number> {
  for (const { from, holder } of links.holders) {
    const own = await tx.componentItem.findUnique({ where: { importKey: from }, select: { id: true, holderOf: { select: { id: true, stickoutMm: true } } } });
    if (!own) continue;
    const { gaugeLengthMm, profile, fusionGuid } = holder;
    await tx.componentItem.update({ where: { id: own.id }, data: { importKey: holder.key, nativeUnit: holder.nativeUnit, geometry: { gaugeLengthMm, profile, fusionGuid } } });
    // Worked out from the holder. A length that was touched off isn't here: it's on the build.
    for (const r of own.holderOf) {
      await tx.rtaDefinition.update({ where: { id: r.id }, data: { nominalGaugeLengthMm: Math.round((gaugeLengthMm + r.stickoutMm.toNumber()) * 1e4) / 1e4 } });
    }
  }
  for (const c of links.cutters) {
    const own = await tx.componentItem.findUnique({ where: { importKey: c.key }, select: { id: true, geometry: true } });
    if (!own) continue;
    const said = Object.fromEntries(Object.entries(c.geometry).filter(([, v]) => v !== null));
    await tx.componentItem.update({
      where: { importKey: c.key },
      data: { fusionName: c.fusionName, nativeUnit: c.nativeUnit, geometry: { ...(own.geometry as object), ...said, fusionGuids: c.sourceGuids } as Prisma.InputJsonValue },
    });
    await fixTouchOff(tx, own.id, own.geometry, c.geometry);
  }
  let linked = 0;
  for (const r of links.rtas) {
    const { count } = await tx.rtaDefinition.updateMany({
      where: { id: r.id, ...waitingWhere },
      data: { fusionGuid: r.fusionGuid, fusionToolNumber: r.fusionToolNumber, fusionName: r.fusionName },
    });
    linked += count;
  }
  return linked;
}

export async function commitPlan(plan: ImportPlan): Promise<CommitResult> {
  const holderKeys = holdersNeeded(plan);
  const cutterKeys = cuttersNeeded(plan);
  const ready = plan.rtas.filter((r) => r.status === "ready");
  const now = new Date();

  return db.$transaction(
    async (tx) => {
      const machine = await ensureMachine(tx);
      const idByKey = new Map<string, string>();
      const bodies = new Set<string>();
      let holdersCreated = 0;
      let cuttersCreated = 0;
      let binsOpened = 0;

      const rtasLinked = await linkAppMade(tx, plan);

      for (const h of plan.holders.filter((x) => holderKeys.has(x.key) && !x.exists)) {
        await createHolder(tx, h);
        holdersCreated++;
      }

      for (const c of plan.cutters.filter((x) => cutterKeys.has(x.key) && !x.exists)) {
        const { binOpened } = await createCutter(tx, c, c.cuttingToolNumber, now);
        if (binOpened) binsOpened++;
        cuttersCreated++;
      }

      // A retired cutter points at the one that replaces it.
      for (const c of plan.cutters.filter((x) => cutterKeys.has(x.key) && !x.exists && x.supersededByKey)) {
        const next = await tx.componentItem.findUnique({ where: { importKey: c.supersededByKey! }, select: { id: true } });
        if (next) await tx.componentItem.update({ where: { importKey: c.key }, data: { supersededById: next.id } });
      }

      const keys = [...new Set(ready.flatMap((r) => [r.holderKey!, r.cutterKey]))];
      for (const i of await tx.componentItem.findMany({
        where: { importKey: { in: keys } },
        select: { id: true, importKey: true, kind: true },
      })) {
        idByKey.set(i.importKey!, i.id);
        if (i.kind === "BODY") bodies.add(i.id);
      }

      let rtasCreated = 0;
      let buildsCreated = 0;
      let slotsAssigned = 0;
      const signatureClashes: string[] = [];
      // Retired RTAs last, so the RTA that replaces each one already exists.
      const ordered = [...ready].sort((a, b) => Number(a.stockingStatus === "RETIRED") - Number(b.stockingStatus === "RETIRED"));
      for (const r of ordered) {
        const holderId = idByKey.get(r.holderKey!)!;
        const cutterId = idByKey.get(r.cutterKey)!;
        const signature = rtaSignature({
          holderId,
          colletId: null,
          cutterId,
          stickoutMm: r.stickoutMm,
          variant: r.variant,
        });
        // With an extension recorded it isn't the same signature, but it's still the same tool to Fusion.
        if (await findTwin(tx, { holderId, cutterId, stickoutMm: r.stickoutMm, variant: r.variant })) {
          signatureClashes.push(`T${r.fusionToolNumber} ${r.description}`);
          continue;
        }
        const rta = await tx.rtaDefinition.create({
          data: {
            rtaNumber: r.rtaNumber,
            name: r.name,
            materials: startingMaterials(r.purpose, plan.cutters.find((c) => c.key === r.cutterKey)?.geometry.fusionType),
            lbsMm: r.lbsMm,
            fusionName: r.fusionName,
            holderId,
            cutterId,
            stickoutMm: r.stickoutMm,
            variant: r.variant,
            signature,
            stockingStatus: r.stockingStatus,
            nominalGaugeLengthMm: r.nominalGaugeLengthMm,
            touchOff: r.touchOff,
            changerSize: startingChangerSize(plan.cutters.find((c) => c.key === r.cutterKey)?.geometry.diameterMm),
            fusionGuid: r.fusionGuid,
            fusionToolNumber: r.fusionToolNumber,
            residentToolNumber: r.slotToolNumber,
            supersededById: r.supersededByGuid
              ? ((await tx.rtaDefinition.findUnique({ where: { fusionGuid: r.supersededByGuid }, select: { id: true } }))?.id ?? null)
              : null,
          },
        });
        rtasCreated++;
        // A prebuilt RTA is assembled: one BUILT build carrying Fusion's
        // length as NOMINAL, untrusted until the first OTS capture.
        // Not on a body: which inserts it has comes first, and the body may be in another RTA.
        if (r.stockingStatus !== "PREBUILT" || bodies.has(cutterId)) continue;
        const build = await tx.rtaBuild.create({
          data: {
            rtaDefinitionId: rta.id,
            buildSeq: 1,
            status: "BUILT",
            builtAt: now,
            measuredLengthMm: r.fusionGaugeLengthMm ?? r.nominalGaugeLengthMm,
            measuredAt: now,
            measureSource: "NOMINAL",
            lengthTrusted: false,
            // The control's length belongs to whatever was in the slot before.
            // The probe's comes from its calibration, never a touch-off.
            needsTouchOff: r.slotToolNumber === null || slotRange(r.slotToolNumber) !== "probe",
          },
        });
        buildsCreated++;
        if (r.slotToolNumber !== null) {
          const slot = await tx.toolSlot.updateMany({
            where: { machineId: machine.id, toolNumber: r.slotToolNumber, rtaBuildId: null },
            data: { rtaBuildId: build.id, assignedAt: now },
          });
          slotsAssigned += slot.count;
        }
      }

      const summary = summarize(plan);
      const result = {
        holdersCreated,
        cuttersCreated,
        rtasCreated,
        buildsCreated,
        slotsAssigned,
        binsOpened,
        rtasLinked,
        signatureClashes,
        stillInReview: summary.rtas.blocked,
      };
      const run = await tx.importRun.create({
        data: {
          source: plan.source,
          snapshotTakenAt: plan.capturedAt ? new Date(plan.capturedAt) : null,
          summary: { ...result, plan: summary },
        },
      });
      return { importRunId: run.id, ...result };
    },
    { timeout: 120_000 },
  );
}
