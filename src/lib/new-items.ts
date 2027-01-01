import "server-only";
import { MACHINE } from "@/lib/config";
import { type ChangerSize } from "@/lib/changer-size";
import { appHolderKey, isAppCutter, isAppHolderKey, isWaiting, waitingWhere, withdrawnSignature } from "@/lib/app-made";
import type { LengthUnit, Prisma, TouchOffMethod } from "@/generated/prisma/client";
import { freeBinProblem } from "@/lib/bins";
import { FIRST_GUEST_NUMBER } from "@/lib/changeover/keep";
import { cutterShape, type CutterDraft } from "@/lib/cutter-form";
import { db } from "@/lib/db";
import { parseHolderGeometry } from "@/lib/geometry";
import { findTwin, lastCuttingToolNumber, Refused, runChange, samePart, type ActionResult } from "@/lib/identity";
import { createCutter, fixTouchOff } from "@/lib/import/apply";
import { partKey } from "@/lib/import/plan-cutters";
import { IMPORT_CONFIG } from "@/lib/import/sources";
import { inOrder, type Material } from "@/lib/materials";
import { freeSlot, type Kept } from "@/lib/rta-edit";
import { rtaSignature } from "@/lib/signature";

// New cutters, holders and RTAs, made in the app before they're in Fusion
// Nothing is written to Fusion. Once the tool is there, an
// import recognises it and links the two (src/lib/import/plan-links.ts).

type Tx = Prisma.TransactionClient;
const change = <T = object>(work: (tx: Tx) => Promise<ActionResult<T>>) =>
  runChange<ActionResult<T>>((w) => db.$transaction(w, { isolationLevel: "Serializable", timeout: 30_000 }), work);
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const NOT_FOUND = { ok: false, status: 404, error: "Not found" } as const;

/** The maker as the library spells it, with the spellings Fusion is known to get wrong put right. */
async function makerName(tx: Tx, typed: string): Promise<string> {
  const name = typed.trim().replace(/\s+/g, " ");
  const right = Object.entries(IMPORT_CONFIG.vendorAliases).find(([wrong]) => wrong.toLowerCase() === name.toLowerCase())?.[1] ?? name;
  const known = await tx.componentItem.findFirst({ where: { manufacturer: { equals: right, mode: "insensitive" } }, select: { manufacturer: true }, orderBy: { createdAt: "asc" } });
  return known?.manufacturer ?? right;
}

/** `bin`: the free one it was given; null is the bin with its own number. */
export type NewCutter = { draft: CutterDraft; unitCost: number | null; bin: number | null };

function cutterValues({ draft, unitCost }: NewCutter, manufacturer: string) {
  const shape = cutterShape(draft);
  const description = draft.name || shape?.name;
  if (!shape || !description) throw new Refused("Give it a name.");
  return {
    shape,
    data: {
      manufacturer,
      partNumber: draft.partNumber,
      description,
      nativeUnit: shape.unit,
      lengthStyle: shape.lengthStyle,
      lbsMm: shape.lbsMm,
      importKey: partKey(manufacturer, draft.partNumber),
      supplierName: draft.supplierName || null,
      supplierPartNumber: draft.supplierPartNumber || null,
      unitCost,
      notes: draft.notes || null,
    },
  };
}

/** Adds a cutter with the next CT #, in the bin it was given, or the one with that number unless another cutter has it. */
export function addCutter(input: NewCutter): Promise<ActionResult<{ id: string }>> {
  return change<{ id: string }>(async (tx) => {
    const manufacturer = await makerName(tx, input.draft.manufacturer);
    await samePart(tx, { manufacturer, partNumber: input.draft.partNumber });
    const { shape, data } = cutterValues(input, manufacturer);
    const ct = (await lastCuttingToolNumber(tx)) + 1;
    const problem = input.bin === null ? null : await freeBinProblem(tx, input.bin);
    if (problem) throw new Refused(problem);
    const { id } = await createCutter(
      tx,
      {
        key: data.importKey,
        kind: "CUTTER",
        manufacturer,
        partNumber: data.partNumber,
        description: data.description,
        nativeUnit: data.nativeUnit,
        geometry: shape.geometry,
        cuttingToolNumber: ct,
        supplierName: data.supplierName,
        unitCost: data.unitCost,
        leadTimeDays: null,
        sourceGuids: [],
        fusionName: "",
        lengthStyle: data.lengthStyle,
        lbsMm: data.lbsMm,
        status: "ACTIVE",
        supersededByKey: null,
        exists: false,
      },
      ct,
      new Date(),
      input.bin,
    );
    await tx.componentItem.update({ where: { id }, data: { fusionName: null, supplierPartNumber: data.supplierPartNumber, notes: data.notes } });
    return { ok: true, id };
  });
}

/** Corrects a cutter while only the app has it. Afterwards programs are matched on what Fusion says. */
export function editCutter(id: string, input: NewCutter): Promise<ActionResult> {
  return change<object>(async (tx) => {
    const item = await tx.componentItem.findUnique({ where: { id }, select: { kind: true, importKey: true, geometry: true, description: true } });
    if (!item) return NOT_FOUND;
    if (item.kind !== "CUTTER" || !isAppCutter(item)) throw new Refused("It's in Fusion now. Reload the page.");
    const manufacturer = await makerName(tx, input.draft.manufacturer);
    await samePart(tx, { manufacturer, partNumber: input.draft.partNumber }, id);
    // A plan was made with the cutter as it was: its sizes, how it's touched off.
    const line = await tx.changeoverLine.findFirst({
      where: { rtaDefinition: { cutterId: id }, plan: { status: { in: ["DRAFT", "LOADING", "VERIFIED"] } } },
      select: { plan: { select: { title: true } } },
    });
    if (line) throw new Refused(`It's in an open changeover (${line.plan.title}). Finish or cancel that first.`);
    const { shape, data } = cutterValues(input, manufacturer);
    await tx.componentItem.update({ where: { id }, data: { ...data, geometry: { ...shape.geometry, fusionGuids: [] } as Prisma.InputJsonValue } });
    await fixTouchOff(tx, id, item.geometry, shape.geometry);
    // Its RTAs are called after it.
    for (const r of await tx.rtaDefinition.findMany({ where: { cutterId: id, name: { startsWith: item.description }, ...waitingWhere }, select: { id: true, name: true } })) {
      await tx.rtaDefinition.update({ where: { id: r.id }, data: { name: data.description + r.name.slice(item.description.length) } });
    }
    return { ok: true };
  });
}

export type NewHolder = {
  name: string;
  manufacturer: string;
  partNumber: string | null;
  gaugeLength: { mm: number; unit: LengthUnit } | null;
  location: string | null;
  supplierName: string | null;
  supplierPartNumber: string | null;
  unitCost: number | null;
  notes: string | null;
};

async function holderValues(tx: Tx, h: NewHolder, except?: string) {
  const manufacturer = await makerName(tx, h.manufacturer);
  await samePart(tx, { manufacturer, partNumber: h.partNumber }, except);
  // Fusion's copy of a holder is recognised by its name.
  const twin = await tx.componentItem.findFirst({
    where: { kind: "HOLDER", status: { not: "RETIRED" }, description: { equals: h.name, mode: "insensitive" }, ...(except && { NOT: { id: except } }) },
    select: { id: true },
  });
  if (twin) throw new Refused(`There's a holder called ${h.name} already. Give this one another name.`);
  return {
    manufacturer,
    partNumber: h.partNumber,
    description: h.name,
    nativeUnit: h.gaugeLength!.unit,
    geometry: { gaugeLengthMm: round4(h.gaugeLength!.mm), profile: [], fusionGuid: null },
    storageLocation: h.location,
    supplierName: h.supplierName,
    supplierPartNumber: h.supplierPartNumber,
    unitCost: h.unitCost,
    notes: h.notes,
  };
}

export function addHolder(input: NewHolder): Promise<ActionResult<{ id: string }>> {
  return change<{ id: string }>(async (tx) => {
    const data = await holderValues(tx, input);
    const { id } = await tx.componentItem.create({ data: { kind: "HOLDER", ...data, importKey: appHolderKey(crypto.randomUUID()) }, select: { id: true } });
    return { ok: true, id };
  });
}

/** Corrects a holder while only the app has it. Its tools' worked-out lengths follow; what was touched off stays. */
export function editHolder(id: string, input: NewHolder): Promise<ActionResult> {
  return change<object>(async (tx) => {
    const item = await tx.componentItem.findUnique({
      where: { id },
      select: { kind: true, status: true, importKey: true, geometry: true, holderOf: { where: { stockingStatus: { not: "RETIRED" } }, select: { id: true, stickoutMm: true } } },
    });
    if (!item) return NOT_FOUND;
    if (item.kind !== "HOLDER" || !isAppHolderKey(item.importKey)) throw new Refused("It's in Fusion now. Reload the page.");
    if (item.status === "RETIRED") throw new Refused("It's retired.");
    const data = await holderValues(tx, input, id);
    await tx.componentItem.update({ where: { id }, data });
    for (const r of item.holderOf) {
      await tx.rtaDefinition.update({ where: { id: r.id }, data: { nominalGaugeLengthMm: round4(data.geometry.gaugeLengthMm + r.stickoutMm.toNumber()) } });
    }
    return { ok: true };
  });
}

export type NewRta = {
  name: string;
  materials: Material[];
  cutterId: string;
  holderId: string;
  stickoutMm: number;
  touchOff: TouchOffMethod;
  /** Large or heavy in the tool changer. */
  changerSize?: ChangerSize | null;
  kept: Kept;
};

/** Never one that was used before. */
export async function nextRtaNumber(tx: Tx | typeof db = db): Promise<number> {
  const last = await tx.rtaDefinition.aggregate({ _max: { rtaNumber: true } });
  return Math.max(FIRST_GUEST_NUMBER, (last._max.rtaNumber ?? 0) + 1);
}

/** Adds an RTA with the next RTA #. It isn't built: its length starts with its own touch-off. */
export function addRta(input: NewRta): Promise<ActionResult<{ id: string; rtaNumber: number }>> {
  return change<{ id: string; rtaNumber: number }>(async (tx) => {
    const [cutter, holder] = await Promise.all(
      [input.cutterId, input.holderId].map((id) => tx.componentItem.findUnique({ where: { id }, select: { kind: true, status: true, description: true, geometry: true } })),
    );
    if (!cutter || !["CUTTER", "BODY"].includes(cutter.kind) || cutter.status !== "ACTIVE") throw new Refused("That cutter isn't stocked any more. Reload the page.");
    if (holder?.kind !== "HOLDER" || holder.status !== "ACTIVE") throw new Refused("That holder isn't in the library any more. Reload the page.");
    const stickoutMm = round4(input.stickoutMm);
    const parts = { holderId: input.holderId, cutterId: input.cutterId, stickoutMm };
    const twin = await findTwin(tx, parts);
    if (twin) {
      const what = `That cutter in that holder at that stickout is RTA #${twin.rtaNumber ?? "?"} ${twin.name}`;
      throw new Refused(twin.stockingStatus === "RETIRED" ? `${what}, which is retired. The app can't bring a retired one back yet.` : `${what} already.`);
    }
    const toolNumber = input.kept.how === "slot" ? input.kept.toolNumber : null;
    if (toolNumber !== null) await freeSlot(tx, "", toolNumber);
    const rtaNumber = await nextRtaNumber(tx);
    const gauge = parseHolderGeometry(holder.geometry)?.gaugeLengthMm ?? null;
    const { id } = await tx.rtaDefinition.create({
      data: {
        rtaNumber,
        name: input.name,
        materials: inOrder(input.materials),
        ...parts,
        signature: rtaSignature({ ...parts, colletId: null }),
        stockingStatus: input.kept.how === "on-demand" ? "BUILD_ON_DEMAND" : "PREBUILT",
        nominalGaugeLengthMm: gauge === null ? null : round4(gauge + stickoutMm),
        touchOff: input.touchOff,
        changerSize: input.changerSize ?? null,
        residentToolNumber: toolNumber,
      },
      select: { id: true },
    });
    return { ok: true, id, rtaNumber };
  });
}

/**
 * "It was a mistake": retires an RTA that was made here, isn't in Fusion and was
 * never built. Its number stays used, but the same parts can be made again.
 */
export function withdrawRta(id: string): Promise<ActionResult> {
  return change<object>(async (tx) => {
    const r = await tx.rtaDefinition.findUnique({
      where: { id },
      select: { fusionGuid: true, formerFusionGuid: true, fusionToolNumber: true, jobLabel: true, rtaNumber: true, stockingStatus: true, _count: { select: { builds: true, changeoverLines: true } } },
    });
    if (!r) return NOT_FOUND;
    if (!isWaiting(r)) throw new Refused("It's in Fusion or already retired. Reload the page.");
    if (r._count.builds > 0) throw new Refused("It has been built, so it stays in the library.");
    if (r._count.changeoverLines > 0) throw new Refused("A changeover plan uses it.");
    await tx.rtaExtension.deleteMany({ where: { rtaDefinitionId: id } });
    await tx.rtaInsert.deleteMany({ where: { rtaDefinitionId: id } });
    await tx.rtaDefinition.update({
      where: { id },
      data: { stockingStatus: "RETIRED", residentToolNumber: null, rackId: null, rackPosition: null, signature: withdrawnSignature(id) },
    });
    return { ok: true };
  });
}

/** The T numbers nothing lives in, lowest first. */
export async function freeToolNumbers(): Promise<number[]> {
  const [slots, homes] = await Promise.all([
    db.toolSlot.findMany({ where: { kind: "RESIDENT", rtaBuildId: null, machine: { name: MACHINE.name } }, select: { toolNumber: true }, orderBy: { toolNumber: "asc" } }),
    db.rtaDefinition.findMany({ where: { residentToolNumber: { not: null } }, select: { residentToolNumber: true } }),
  ]);
  const taken = new Set(homes.map((h) => h.residentToolNumber));
  return slots.map((s) => s.toolNumber).filter((n) => !taken.has(n));
}

/** The cutters a new RTA can have, with what the form works out from them. */
export async function listCuttersForRta() {
  return db.componentItem.findMany({
    where: { kind: { in: ["CUTTER", "BODY"] }, status: "ACTIVE" },
    select: { id: true, kind: true, description: true, manufacturer: true, partNumber: true, cuttingToolNumber: true, geometry: true },
    orderBy: [{ cuttingToolNumber: { sort: "asc", nulls: "last" } }, { description: "asc" }],
  });
}

/** What has been made in the app and Fusion doesn't have yet. */
export async function listMadeInApp() {
  const [rtas, holders] = await Promise.all([
    db.rtaDefinition.findMany({
      where: waitingWhere,
      select: { id: true, rtaNumber: true, name: true },
      orderBy: { rtaNumber: "asc" },
    }),
    db.componentItem.findMany({ where: { kind: "HOLDER", importKey: { startsWith: appHolderKey("") }, status: "ACTIVE" }, select: { id: true, importKey: true, description: true } }),
  ]);
  return { rtas, holders };
}

/** The makers in the library, for suggestions. */
export async function listMakers(): Promise<string[]> {
  const rows = await db.componentItem.findMany({ where: { manufacturer: { not: "" } }, distinct: ["manufacturer"], select: { manufacturer: true }, orderBy: { manufacturer: "asc" } });
  return rows.map((r) => r.manufacturer);
}

export const nextCuttingToolNumber = () => db.$transaction(async (tx) => (await lastCuttingToolNumber(tx)) + 1);
