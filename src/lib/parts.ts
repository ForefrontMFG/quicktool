import "server-only";
import { isAppHolderKey, isWithdrawn } from "@/lib/app-made";
import { createInsert } from "@/lib/bodies";
import { COLLET_TYPE_LABEL, colletsFor, type ColletInput, type ColletTypeName } from "@/lib/collets";
import { db } from "@/lib/db";
import type { ComponentKind, LengthUnit, Prisma } from "@/generated/prisma/client";
import { parseCutterGeometry, parsePartGeometry, type PartGeometry } from "@/lib/geometry";
import { lastCuttingToolNumber, Refused, runChange, samePart, type ActionResult } from "@/lib/identity";
import { isCompanionKind, isCompanionOwner, isHandKind, type HandKind } from "@/lib/kinds";
import { diameterLabel } from "@/lib/naming";
import { isProbeRta } from "@/lib/probe";

// Parts added and edited by hand: collets, extensions,
// inserts, nuts, pull studs, screws, wrenches. Holders and cutters come from
// Fusion, which stays the source for what they are.

type Tx = Prisma.TransactionClient;

export type PartInput = {
  manufacturer: string;
  partNumber: string | null;
  description: string | null;
  nativeUnit: LengthUnit;
  geometry: PartGeometry;
  location: string | null;
  supplierName: string | null;
  supplierPartNumber: string | null;
  unitCost: number | null;
  notes: string | null;
};

const change = <T = object>(work: (tx: Tx) => Promise<ActionResult<T>>) =>
  runChange<ActionResult<T>>((w) => db.$transaction(w, { isolationLevel: "Serializable" }), work);

/** `1/4" ER16 Sealed Collet` when nobody typed a name. */
function nameFor(kind: ComponentKind, p: PartInput): string | null {
  if (p.description) return p.description;
  const g = p.geometry;
  if (kind === "COLLET" && g.series && g.sizeMm) {
    return `${diameterLabel(g.sizeMm, p.nativeUnit)} ${g.series} ${g.colletType ? `${COLLET_TYPE_LABEL[g.colletType]} ` : ""}Collet`;
  }
  if (kind === "INSERT") return [p.partNumber, g.grade].filter(Boolean).join(" ") || null;
  return null;
}

const buying = (p: PartInput) => ({ supplierName: p.supplierName, supplierPartNumber: p.supplierPartNumber, unitCost: p.unitCost, notes: p.notes });

export function addPart(kind: HandKind, p: PartInput): Promise<ActionResult<{ id: string }>> {
  return change<{ id: string }>(async (tx) => {
    const description = nameFor(kind, p);
    if (!description) throw new Refused("Give it a name.");
    if (kind === "INSERT") {
      const insert = { description, manufacturer: p.manufacturer, partNumber: p.partNumber, grade: p.geometry.grade ?? null, workMaterial: p.geometry.workMaterial ?? null };
      const id = await createInsert(tx, insert, (await lastCuttingToolNumber(tx)) + 1, new Date());
      await tx.componentItem.update({ where: { id }, data: buying(p) });
      return { ok: true, id };
    }
    await samePart(tx, p);
    const item = await tx.componentItem.create({
      data: { kind, description, manufacturer: p.manufacturer, partNumber: p.partNumber, nativeUnit: p.nativeUnit, geometry: p.geometry, storageLocation: p.location, ...buying(p) },
      select: { id: true },
    });
    return { ok: true, id: item.id };
  });
}

/**
 * Corrects a part. What Fusion says about a holder, body or cutter isn't changed
 * here: programs are matched on it. A holder or body without a part # can get one.
 */
export function editPart(id: string, kind: string, p: PartInput): Promise<ActionResult> {
  return change<object>(async (tx) => {
    const item = await tx.componentItem.findUnique({ where: { id }, select: { kind: true, importKey: true, manufacturer: true, partNumber: true } });
    if (!item) return { ok: false, status: 404, error: "Not found" };
    // The form's sizes were read for this kind.
    if (item.kind !== kind) throw new Refused("It changed since you opened it. Reload the page.");
    if (!isHandKind(item.kind) || item.importKey !== null) {
      const named = p.partNumber && item.partNumber === null && (item.kind === "BODY" || item.kind === "HOLDER") ? p.partNumber : null;
      if (named) await samePart(tx, { ...p, manufacturer: item.manufacturer }, id);
      await tx.componentItem.update({
        where: { id },
        // A cutter's location is its bin, and "Too big for its bin" on its page.
        data: { ...buying(p), ...(named && { partNumber: named }), ...(item.kind !== "CUTTER" && { storageLocation: p.location }) },
      });
      return { ok: true };
    }
    const description = nameFor(item.kind, p);
    if (!description) throw new Refused("Give it a name.");
    await samePart(tx, p, id);
    await tx.componentItem.update({
      where: { id },
      data: {
        description,
        manufacturer: p.manufacturer,
        partNumber: p.partNumber,
        nativeUnit: p.nativeUnit,
        geometry: p.geometry,
        ...(item.kind !== "INSERT" && { storageLocation: p.location }),
        ...buying(p),
      },
    });
    return { ok: true };
  });
}

/** Deletes a part that was added by mistake. An insert has a CT #, which is never reused, so it's retired instead. */
export function deletePart(id: string): Promise<ActionResult> {
  return change<object>(async (tx) => {
    const item = await tx.componentItem.findUnique({
      where: { id },
      select: { kind: true, importKey: true, holderOf: { select: { signature: true } }, _count: { select: { extensionOf: true, partOf: true, holderOf: true, cutterOf: true, colletOf: true, inventoryTxns: true } } },
    });
    if (!item) return { ok: false, status: 404, error: "Not found" };
    if (item.kind === "INSERT") throw new Refused(`It has a CT #, so it can't be deleted. Press "Stop stocking it" instead.`);
    const madeHere = item.kind === "HOLDER" && isAppHolderKey(item.importKey);
    if (!madeHere && (!isHandKind(item.kind) || item.importKey !== null)) throw new Refused("It came from Fusion, so it can't be deleted here.");
    // Only tools that were made by mistake had it. Those keep their record, so it does too, out of every list.
    const { holderOf, ...uses } = item._count;
    if (madeHere && holderOf > 0 && item.holderOf.every((r) => isWithdrawn(r.signature)) && Object.values(uses).every((n) => n === 0)) {
      await tx.componentItem.update({ where: { id }, data: { status: "RETIRED", partNumber: null } });
      return { ok: true };
    }
    if (Object.values(item._count).some((n) => n > 0)) throw new Refused("Something still uses it. Take it off there first.");
    await tx.componentItem.delete({ where: { id } });
    return { ok: true };
  });
}

/** The small parts that go with a holder, extension or body: on every RTA that has it. `qty` 0 takes one off. */
export function setCompanion(ownerId: string, partId: string, qty: number): Promise<ActionResult> {
  return change<object>(async (tx) => {
    const [owner, part] = await Promise.all([ownerId, partId].map((id) => tx.componentItem.findUnique({ where: { id }, select: { kind: true } })));
    if (!owner || !part) return { ok: false, status: 404, error: "Not found" };
    if (!isCompanionOwner(owner.kind)) throw new Refused("Parts go with a holder, an extension or a body.");
    if (!isCompanionKind(part.kind)) throw new Refused("Only nuts, pull studs, screws, wrenches and other parts go here.");
    if (qty === 0) await tx.componentPart.deleteMany({ where: { ownerId, partId } });
    else await tx.componentPart.upsert({ where: { ownerId_partId: { ownerId, partId } }, create: { ownerId, partId, qty }, update: { qty } });
    return { ok: true };
  });
}

// ─── Collets ──────────────────────────────────────────────────────────────

export type StockedCollet = { id: string; description: string; manufacturer: string; partNumber: string | null; storageLocation: string | null } & PartGeometry;

export async function listStockedCollets(): Promise<StockedCollet[]> {
  const rows = await db.componentItem.findMany({
    where: { kind: "COLLET", status: "ACTIVE" },
    select: { id: true, description: true, manufacturer: true, partNumber: true, storageLocation: true, geometry: true },
    orderBy: { description: "asc" },
  });
  return rows.map(({ geometry, ...r }) => ({ ...r, ...parsePartGeometry(geometry) }));
}

/** What `colletInput` needs from an RTA. */
export const colletSelect = {
  colletType: true,
  colletSizeMm: true,
  holder: { select: { description: true } },
  cutter: { select: { nativeUnit: true, geometry: true } },
  extensions: { orderBy: { sequence: "asc" }, select: { extension: { select: { nativeUnit: true, geometry: true } } } },
} satisfies Prisma.RtaDefinitionSelect;
type ColletRow = Prisma.RtaDefinitionGetPayload<{ select: typeof colletSelect }>;

export function colletInput(r: ColletRow): ColletInput {
  return {
    holder: r.holder.description,
    extensions: r.extensions.map(({ extension }) => {
      const g = parsePartGeometry(extension.geometry);
      return { shankMm: g.shankMm ?? null, shankUnit: extension.nativeUnit, series: g.series ?? null };
    }),
    cutter: parseCutterGeometry(r.cutter.geometry),
    cutterUnit: r.cutter.nativeUnit,
    type: r.colletType as ColletTypeName | null,
    sizeMm: r.colletSizeMm?.toNumber() ?? null,
  };
}

/** Every RTA in use that has a collet, with the collet its cutter sits in. */
export async function listColletUses() {
  const rtas = await db.rtaDefinition.findMany({
    where: { stockingStatus: { not: "RETIRED" } },
    select: { id: true, rtaNumber: true, name: true, residentToolNumber: true, ...colletSelect, cutter: { select: { ...colletSelect.cutter.select, kind: true } } },
    orderBy: { rtaNumber: { sort: "asc", nulls: "last" } },
  });
  return rtas.flatMap((r) => {
    if (isProbeRta(r) || parseCutterGeometry(r.cutter.geometry).fusionType === "probe") return [];
    const use = colletsFor(colletInput(r)).find((u) => u.holds === "cutter");
    return use ? [{ id: r.id, rtaNumber: r.rtaNumber, name: r.name, use }] : [];
  });
}
