import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { lastCuttingToolNumber, Refused, resign, runChange, samePart, type ActionResult } from "@/lib/identity";

// Insert tools. Fusion has one cutter: the drill or mill
// with its inserts in. The shop stocks the inserts and keeps the body, so the
// cutter splits in two. The item Fusion knows stays and becomes the BODY, with its
// maker, part # and geometry, so programs match as before. The inserts are new
// INSERT items that take over its CT # and bin.

type Tx = Prisma.TransactionClient;

export type NewInsert = { description: string; manufacturer: string; partNumber: string | null; grade: string | null; workMaterial: string | null };
/** Inserts for one seat: ones in the library, or new ones. */
export type InsertPick = { seat: string } & ({ existingId: string } | { insert: NewInsert });

const change = (work: (tx: Tx) => Promise<ActionResult>) =>
  runChange<ActionResult>((w) => db.$transaction(w, { isolationLevel: "Serializable", timeout: 30_000 }), work);

/** Adds an insert with a CT #, in the bin with that number unless something is in it. */
export async function createInsert(tx: Tx, i: NewInsert, ct: number, now: Date, openBin = true): Promise<string> {
  await samePart(tx, i);
  const item = await tx.componentItem.create({
    data: {
      kind: "INSERT",
      manufacturer: i.manufacturer,
      partNumber: i.partNumber,
      description: i.description,
      geometry: { grade: i.grade, workMaterial: i.workMaterial },
      cuttingToolNumber: ct,
    },
    select: { id: true },
  });
  if (openBin && !(await tx.binAssignment.findFirst({ where: { binNumber: ct, status: { in: ["OPEN", "RESERVED"] } }, select: { id: true } }))) {
    await tx.binAssignment.create({ data: { binNumber: ct, itemId: item.id, status: "OPEN", startedAt: now } });
  }
  return item.id;
}

/** The inserts a person picked. A new kind gets the next CT #. `has`: the ones the RTA has already, stocked or not. */
export async function pickedInsert(tx: Tx, p: InsertPick, now: Date, has: string[] = []): Promise<string> {
  if ("existingId" in p && has.includes(p.existingId)) return p.existingId;
  return "existingId" in p ? stockedInsert(tx, p.existingId) : createInsert(tx, p.insert, (await lastCuttingToolNumber(tx)) + 1, now);
}

async function stockedInsert(tx: Tx, id: string): Promise<string> {
  const item = await tx.componentItem.findUnique({ where: { id }, select: { kind: true, status: true } });
  if (item?.kind !== "INSERT") throw new Refused("That insert isn't in the library any more. Reload the page.");
  if (item.status !== "ACTIVE") throw new Refused("That insert isn't stocked any more. Put it back in a bin on its page first.");
  return id;
}

/** "It's a body with inserts": splits a cutter. The first new insert takes over its CT # and bin. */
export function splitBody(id: string, input: { inserts: (InsertPick & { qty: number })[]; location: string | null }): Promise<ActionResult> {
  return change(async (tx) => {
    const now = new Date();
    const c = await tx.componentItem.findUnique({
      where: { id },
      select: { kind: true, status: true, cuttingToolNumber: true, storageLocation: true, supersedes: { where: { status: "PHASING_OUT" }, select: { id: true } } },
    });
    if (!c) return { ok: false, status: 404, error: "No such cutter." };
    if (c.kind !== "CUTTER" || c.cuttingToolNumber === null) throw new Refused("Only a cutter can be split into a body and inserts.");
    if (c.status !== "ACTIVE" || c.supersedes.length > 0) throw new Refused("Its bin is changing hands or it's retired. Finish that first.");
    const ct = c.cuttingToolNumber;
    await tx.componentItem.update({
      where: { id },
      data: { kind: "BODY", cuttingToolNumber: null, formerCuttingToolNumber: ct, storageLocation: input.location ?? c.storageLocation },
    });

    let ctGiven = false;
    const picked: { seat: string; insertId: string }[] = [];
    for (const p of input.inserts) {
      let insertId: string;
      if ("insert" in p && !ctGiven) {
        ctGiven = true;
        insertId = await createInsert(tx, p.insert, ct, now, false);
        // The bin goes along, with its history: it holds the inserts already.
        await tx.binAssignment.updateMany({ where: { itemId: id }, data: { itemId: insertId } });
      } else {
        insertId = await pickedInsert(tx, p, now);
      }
      await tx.bodySeat.create({ data: { bodyId: id, seat: p.seat, qty: p.qty } });
      picked.push({ seat: p.seat, insertId });
    }
    if (!ctGiven) {
      await tx.binAssignment.updateMany({ where: { itemId: id, status: "OPEN" }, data: { status: "ENDED", endedAt: now, endReason: "its inserts have their own bin" } });
    }

    // Every RTA on the body has had these inserts all along, the retired ones too.
    for (const r of await tx.rtaDefinition.findMany({ where: { cutterId: id }, select: { id: true } })) {
      await tx.rtaInsert.createMany({ data: picked.map((p) => ({ rtaDefinitionId: r.id, ...p })) });
      await resign(tx, r.id);
    }
    return { ok: true };
  });
}

/** "It's a solid cutter after all": takes a split back, as long as nothing else uses its inserts. */
export function joinBody(id: string): Promise<ActionResult> {
  return change(async (tx) => {
    const now = new Date();
    const b = await tx.componentItem.findUnique({
      where: { id },
      select: {
        kind: true,
        status: true,
        formerCuttingToolNumber: true,
      },
    });
    if (!b || b.kind !== "BODY") return { ok: false, status: 404, error: "No such body." };
    const ct = b.formerCuttingToolNumber;
    if (ct === null || b.status !== "ACTIVE") throw new Refused("It can't be made a solid cutter again.");
    // The inserts that took over its CT #. None when the split was onto inserts that had their own.
    const own = await tx.componentItem.findUnique({
      where: { cuttingToolNumber: ct },
      select: { id: true, status: true, _count: { select: { supersedes: true } }, insertOf: { where: { rtaDefinition: { cutterId: { not: id } } }, select: { seat: true } } },
    });
    if (own && (own.status !== "ACTIVE" || own.insertOf.length > 0 || own._count.supersedes > 0)) {
      throw new Refused(`CT #${ct} is in another body or has changed bins with another cutter since, so it can't be put back.`);
    }
    const rtas = await tx.rtaDefinition.findMany({ where: { cutterId: id }, select: { id: true, inserts: { select: { insertId: true }, orderBy: { seat: "asc" } } } });
    if (new Set(rtas.map((r) => r.inserts.map((i) => i.insertId).join()).filter(Boolean)).size > 1) throw new Refused("Its RTAs have different inserts, so it can't be one solid cutter.");
    const inIt = new Set(rtas.flatMap((r) => r.inserts.map((i) => i.insertId)));
    if (own && inIt.size > 0 && !inIt.has(own.id)) throw new Refused(`It has other inserts than CT #${ct} now. Put CT #${ct} back in its RTAs first.`);
    await tx.rtaInsert.deleteMany({ where: { rtaDefinitionId: { in: rtas.map((r) => r.id) } } });
    await tx.bodySeat.deleteMany({ where: { bodyId: id } });
    if (own) {
      await tx.binAssignment.updateMany({ where: { itemId: own.id }, data: { itemId: id } });
      await tx.componentItem.delete({ where: { id: own.id } });
    }
    await tx.componentItem.update({ where: { id }, data: { kind: "CUTTER", cuttingToolNumber: ct, formerCuttingToolNumber: null } });
    if (!own && !(await tx.binAssignment.findFirst({ where: { binNumber: ct, status: { in: ["OPEN", "RESERVED"] } }, select: { id: true } }))) {
      await tx.binAssignment.create({ data: { binNumber: ct, itemId: id, status: "OPEN", startedAt: now } });
    }
    // Two RTAs that differ only by their inserts can't both go back.
    for (const r of rtas) await resign(tx, r.id);
    return { ok: true };
  });
}
