import "server-only";
import { db } from "@/lib/db";
import type { ColletType, Prisma } from "@/generated/prisma/client";
import { pickedInsert, type InsertPick } from "@/lib/bodies";
import { extensionStickout } from "@/lib/extensions";
import { Refused } from "@/lib/identity";
import { formatMm } from "@/lib/units";

// What an RTA is built with beyond its holder and cutter: the collet's type, an
// extension, the inserts in a body. Fusion can't say, so you record it.
// Recording it corrects the recipe; by itself it never changes a length or a build.
// The extension and the inserts are part of "Edit" (src/lib/rta-edit.ts), which
// works the signature out again afterwards.

type Tx = Prisma.TransactionClient;
export type ExtensionInput = { extensionId: string; stickoutMm: number };

/** The collet's type, for a list of RTAs. */
export async function setColletType(rtaIds: string[], type: ColletType | null): Promise<number> {
  const { count } = await db.rtaDefinition.updateMany({ where: { id: { in: rtaIds } }, data: { colletType: type } });
  return count;
}

/** The extensions an RTA has, spindle → tip. `stickoutMm` is the whole tool's, from the holder to the tip, with the extensions in it. */
export async function putExtensions(tx: Tx, rtaId: string, stickoutMm: number, extensions: ExtensionInput[]): Promise<void> {
  const out = extensionStickout(extensions);
  if (extensions.length > 0 && out >= stickoutMm) {
    throw new Refused(
      `The whole tool sticks out ${formatMm(stickoutMm)} from the holder, so the extension can't stick out ${formatMm(out)}. The stickout runs from the holder to the tip, with the extension in it.`,
    );
  }
  const ids = [...new Set(extensions.map((e) => e.extensionId))];
  if ((await tx.componentItem.count({ where: { id: { in: ids }, kind: "EXTENSION" } })) !== ids.length) {
    throw new Refused("That extension isn't in the library any more. Reload the page.");
  }
  await tx.rtaExtension.deleteMany({ where: { rtaDefinitionId: rtaId } });
  if (extensions.length > 0) await tx.rtaExtension.createMany({ data: extensions.map((e, i) => ({ rtaDefinitionId: rtaId, sequence: i + 1, ...e })) });
}

/** Which inserts an RTA has: one kind in each of the body's seats, from the library or new to it. */
export async function putInserts(tx: Tx, rta: { id: string; cutterId: string; cutter: { kind: string } }, picks: InsertPick[], now: Date): Promise<void> {
  if (rta.cutter.kind !== "BODY") throw new Refused("It isn't a body with inserts.");
  const seats = new Set((await tx.bodySeat.findMany({ where: { bodyId: rta.cutterId }, select: { seat: true } })).map((s) => s.seat));
  const asked = new Set(picks.map((p) => p.seat));
  if (picks.length !== seats.size || asked.size !== seats.size || picks.some((p) => !seats.has(p.seat))) throw new Refused("Choose the inserts for every seat.");
  const has = (await tx.rtaInsert.findMany({ where: { rtaDefinitionId: rta.id }, select: { insertId: true } })).map((i) => i.insertId);
  const inserts: { seat: string; insertId: string }[] = [];
  for (const p of picks) inserts.push({ seat: p.seat, insertId: await pickedInsert(tx, p, now, has) });
  await tx.rtaInsert.deleteMany({ where: { rtaDefinitionId: rta.id } });
  await tx.rtaInsert.createMany({ data: inserts.map((i) => ({ rtaDefinitionId: rta.id, ...i })) });
}
