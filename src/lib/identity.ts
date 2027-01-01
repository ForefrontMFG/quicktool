import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { rtaSignature } from "@/lib/signature";

// What makes an RTA or a cutter itself, in the database: signatures and CT #s.

type Tx = Prisma.TransactionClient;

/** The highest CT # ever given out, including the ones bodies had before their inserts were split off. */
export async function lastCuttingToolNumber(tx: Tx): Promise<number> {
  const last = await tx.componentItem.aggregate({ _max: { cuttingToolNumber: true, formerCuttingToolNumber: true } });
  return Math.max(last._max.cuttingToolNumber ?? 0, last._max.formerCuttingToolNumber ?? 0);
}

export type Twin = { rtaNumber: number | null; name: string; stockingStatus: string };
const twinSelect = { rtaNumber: true, name: true, stockingStatus: true } as const;

/**
 * An RTA that's already this holder, cutter and stickout. Fusion can't say which
 * extension or inserts a tool has, so one that has an extension still counts. A
 * body doesn't: with other inserts it's another RTA.
 */
export async function findTwin(
  tx: Tx,
  parts: { holderId: string; cutterId: string; stickoutMm: number; variant?: string | null; extensions?: { extensionId: string; stickoutMm: number }[] },
): Promise<Twin | null> {
  const exact = await tx.rtaDefinition.findUnique({ where: { signature: rtaSignature({ ...parts, colletId: null }) }, select: twinSelect });
  if (exact) return exact;
  return tx.rtaDefinition.findFirst({
    where: {
      holderId: parts.holderId,
      cutterId: parts.cutterId,
      variant: parts.variant ?? null,
      stickoutMm: { gte: parts.stickoutMm - 0.0005, lte: parts.stickoutMm + 0.0005 },
      cutter: { kind: { not: "BODY" } },
      extensions: { some: {} },
    },
    select: twinSelect,
  });
}

/** Thrown to undo a transaction; the message is for the person. */
export class Refused extends Error {}

/** Works an RTA's signature out again after its extension or inserts changed. Refuses when another RTA is already that. */
export async function resign(tx: Tx, rtaId: string): Promise<void> {
  const r = await tx.rtaDefinition.findUniqueOrThrow({
    where: { id: rtaId },
    select: {
      holderId: true,
      colletId: true,
      cutterId: true,
      stickoutMm: true,
      variant: true,
      extensions: { select: { extensionId: true, stickoutMm: true }, orderBy: { sequence: "asc" } },
      inserts: { select: { seat: true, insertId: true } },
    },
  });
  const signature = rtaSignature({
    ...r,
    stickoutMm: r.stickoutMm.toNumber(),
    extensions: r.extensions.map((e) => ({ extensionId: e.extensionId, stickoutMm: e.stickoutMm.toNumber() })),
  });
  const twin = await tx.rtaDefinition.findFirst({ where: { signature, NOT: { id: rtaId } }, select: twinSelect });
  if (twin) throw new Refused(`Then it would be the same tool as RTA #${twin.rtaNumber ?? "?"} ${twin.name}${twin.stockingStatus === "RETIRED" ? ", which is retired" : ""}.`);
  await tx.rtaDefinition.update({ where: { id: rtaId }, data: { signature } });
}

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; status: 404 | 409; error: string };

/** Runs a change in one transaction; a `Refused` or a clash with someone else's change saves nothing. */
export async function runChange<T>(start: (work: (tx: Tx) => Promise<T>) => Promise<T>, work: (tx: Tx) => Promise<T>): Promise<T | { ok: false; status: 409; error: string }> {
  try {
    return await start(work);
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: 409, error: e.message };
    const code = (e as { code?: unknown }).code;
    if (code === "P2002" || code === "P2034") return { ok: false, status: 409, error: "Something changed at the same moment, so nothing was saved. Reload the page and try again." };
    throw e;
  }
}

/** Refuses a maker and part # the library already has, in any capitals, and says which part it is. */
export async function samePart(tx: Tx, p: { manufacturer: string; partNumber: string | null }, except?: string) {
  if (!p.partNumber) return;
  const twin = await tx.componentItem.findFirst({
    where: {
      manufacturer: { equals: p.manufacturer, mode: "insensitive" },
      partNumber: { equals: p.partNumber, mode: "insensitive" },
      ...(except && { NOT: { id: except } }),
    },
    select: { description: true },
  });
  if (twin) throw new Refused(`${p.manufacturer} ${p.partNumber} is in the library already: ${twin.description}.`);
}
