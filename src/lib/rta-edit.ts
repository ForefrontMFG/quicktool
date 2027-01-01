import "server-only";
import { FIRST_PERMANENT, MACHINE } from "@/lib/config";
import { type ChangerSize } from "@/lib/changer-size";
import type { ColletType, Prisma, TouchOffMethod } from "@/generated/prisma/client";
import type { InsertPick } from "@/lib/bodies";
import { rebuildIn } from "@/lib/builds";
import { sameLength } from "@/lib/changeover/length";
import { residentSlotNumber } from "@/lib/changeover/slots";
import { db } from "@/lib/db";
import { parseHolderGeometry } from "@/lib/geometry";
import { Refused, resign, runChange, type ActionResult } from "@/lib/identity";
import { loadPlan } from "@/lib/import/load";
import { inOrder, materialsOf, type Material } from "@/lib/materials";
import { isProbeRta, PROBE_NOT_MANAGED } from "@/lib/probe";
import { putExtensions, putInserts, type ExtensionInput } from "@/lib/rta-parts";

// "Edit" on an RTA's page: everything about it except its
// cutter, which goes through Replace cutter. It only changes the app's library.
//
// Another holder or stickout is another length, so a tool that's together gets a
// new build: no length and no wear until it's touched off. A tool that moves to
// another T# is the same assembly, but the offset there isn't its own, so it waits
// for a touch-off too.

type Tx = Prisma.TransactionClient;

/** Where it's kept: built with a T# of its own, built on the shelf, or built when a job needs it. */
export type Kept = { how: "slot"; toolNumber: number } | { how: "shelf" } | { how: "on-demand" };

export type RtaEdit = {
  /** The RTA as the person saw it (its updatedAt). */
  seen: string;
  name: string;
  /** The material groups it's for. */
  materials: Material[];
  holderId: string;
  stickoutMm: number;
  /** Left out when the RTA has none. */
  lbsMm?: number;
  extensions: ExtensionInput[];
  /** Left out when it isn't a body with inserts. */
  inserts?: InsertPick[];
  /**
   * Asked when the extension or inserts of a built tool are other ones: was the tool
   * itself changed (another length), or only the app's record wrong (the same length)?
   */
  toolChanged?: boolean;
  /** Left out when it has no collet. */
  collet?: { type: ColletType | null; sizeMm: number | null };
  touchOff: TouchOffMethod;
  /** Large or heavy in the tool changer. Left out by a page opened before there was one. */
  changerSize?: ChangerSize | null;
  /** Left out for a job tool, which is kept or not after the job. */
  kept?: Kept;
  home: { rack: string; position: number } | null;
};

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Why the slot can't be this RTA's home; its id when it can. */
export async function freeSlot(tx: Tx, rtaId: string, toolNumber: number): Promise<string> {
  const other = await tx.rtaDefinition.findFirst({ where: { residentToolNumber: toolNumber, NOT: { id: rtaId } }, select: { rtaNumber: true, name: true } });
  if (other) throw new Refused(`RTA #${other.rtaNumber ?? "?"} ${other.name} lives in T${toolNumber}. Give that one another place first.`);
  const slot = await tx.toolSlot.findFirst({ where: { toolNumber, kind: "RESIDENT", machine: { name: MACHINE.name } }, select: { id: true, rtaBuild: { select: { rtaDefinitionId: true } } } });
  if (!slot) throw new Refused(`T${toolNumber} can't be a tool's own number. Those are T${FIRST_PERMANENT} to T${MACHINE.highestTool}.`);
  if (slot.rtaBuild && slot.rtaBuild.rtaDefinitionId !== rtaId) throw new Refused(`There's another tool in T${toolNumber}.`);
  return slot.id;
}

async function homeOf(tx: Tx, rtaId: string, home: RtaEdit["home"]): Promise<{ rackId: string | null; rackPosition: number | null }> {
  if (!home) return { rackId: null, rackPosition: null };
  const rack =
    (await tx.toolRack.findFirst({ where: { name: { equals: home.rack, mode: "insensitive" } }, select: { id: true, name: true } })) ??
    (await tx.toolRack.create({ data: { name: home.rack }, select: { id: true, name: true } }));
  const there = await tx.rtaDefinition.findFirst({ where: { rackId: rack.id, rackPosition: home.position, NOT: { id: rtaId } }, select: { rtaNumber: true, name: true } });
  if (there) throw new Refused(`RTA #${there.rtaNumber ?? "?"} ${there.name} is at ${rack.name} ${home.position} already.`);
  return { rackId: rack.id, rackPosition: home.position };
}

type Parts = { extensions: { extensionId: string; stickoutMm: { toNumber(): number } }[]; inserts: { seat: string; insertId: string }[] };

/** Other extensions or inserts than the library has for it now. */
function otherParts(had: Parts, input: RtaEdit): boolean {
  const ext = had.extensions.length !== input.extensions.length || had.extensions.some((e, i) => e.extensionId !== input.extensions[i].extensionId || !sameLength(e.stickoutMm.toNumber(), input.extensions[i].stickoutMm));
  const inserts = (input.inserts ?? []).some((p) => !("existingId" in p) || !had.inserts.some((i) => i.seat === p.seat && i.insertId === p.existingId));
  return ext || inserts;
}

export function editRta(rtaId: string, input: RtaEdit): Promise<ActionResult> {
  return runChange<ActionResult>((w) => db.$transaction(w, { isolationLevel: "Serializable", timeout: 30_000 }), async (tx) => {
    const now = new Date();
    const rta = await tx.rtaDefinition.findUnique({
      where: { id: rtaId },
      include: {
        cutter: { select: { kind: true } },
        extensions: { select: { extensionId: true, stickoutMm: true }, orderBy: { sequence: "asc" } },
        inserts: { select: { seat: true, insertId: true } },
        cuttingData: { select: { material: true, removedAt: true } },
        builds: { where: { status: "BUILT" }, include: { slots: { select: { id: true, toolNumber: true } } } },
      },
    });
    if (!rta) return { ok: false, status: 404, error: "Not found" };
    if (isProbeRta(rta)) throw new Refused(PROBE_NOT_MANAGED);
    if (rta.stockingStatus === "RETIRED") throw new Refused("It's retired.");
    const job = rta.stockingStatus === "JOB_TEMP";
    if (job !== (input.kept === undefined)) throw new Refused("It changed since you opened this, so nothing was saved. Reload the page and look again.");
    if (rta.updatedAt.toISOString() !== input.seen) throw new Refused("It changed since you opened this, so nothing was saved. Reload the page and look again.");

    const left = materialsOf({ materials: [], cuttingData: rta.cuttingData }).filter((m) => !input.materials.includes(m));
    if (left.length > 0) throw new Refused(`It has feeds and speeds for ${left.join(" and ")}. Delete those lines before you untick it.`);

    const was = { stickoutMm: rta.stickoutMm.toNumber(), home: residentSlotNumber(rta) };
    const sameStickout = sameLength(was.stickoutMm, input.stickoutMm);
    const stickoutMm = sameStickout ? was.stickoutMm : round4(input.stickoutMm);
    const otherHolder = input.holderId !== rta.holderId;
    const otherLength = otherHolder || !sameStickout;
    const build = rta.builds[0];
    const asks = !!build && !otherLength && otherParts(rta, input);
    if (asks && input.toolChanged === undefined) throw new Refused("Say whether the tool itself was changed, or only the app's record was wrong.");
    /** The assembly isn't what was measured. */
    const rebuilt = otherLength || (asks && input.toolChanged === true);
    const home = input.kept?.how === "slot" ? input.kept.toolNumber : null;
    const moves = home !== was.home;
    const stockingStatus = job ? "JOB_TEMP" : input.kept?.how === "on-demand" ? "BUILD_ON_DEMAND" : "PREBUILT";

    if (rebuilt || moves || stockingStatus !== rta.stockingStatus || input.touchOff !== rta.touchOff) {
      // A plan was made with how it was: its number, its length, how it's touched off.
      const line = await tx.changeoverLine.findFirst({
        where: { OR: [{ rtaDefinitionId: rtaId }, { evictsRtaId: rtaId }], plan: { status: { in: ["DRAFT", "LOADING", "VERIFIED"] } } },
        select: { plan: { select: { title: true } } },
      });
      if (line) throw new Refused(`It's in an open changeover (${line.plan.title}). Finish or cancel that first.`);
    }
    if (otherLength && rta.cutter.kind !== "BODY") {
      // Fusion can't say which extension a tool has, so two that differ only there would be mixed up.
      const twin = await tx.rtaDefinition.findFirst({
        where: {
          NOT: { id: rtaId },
          holderId: input.holderId,
          cutterId: rta.cutterId,
          variant: rta.variant,
          stickoutMm: { gte: stickoutMm - 0.0005, lte: stickoutMm + 0.0005 },
          stockingStatus: { not: "RETIRED" },
        },
        select: { rtaNumber: true, name: true },
      });
      if (twin) throw new Refused(`Then it would be the same tool as RTA #${twin.rtaNumber ?? "?"} ${twin.name}.`);
    }
    const holder = await tx.componentItem.findUnique({ where: { id: input.holderId }, select: { kind: true, status: true, geometry: true } });
    if (holder?.kind !== "HOLDER" || (otherHolder && holder.status !== "ACTIVE")) throw new Refused("That holder isn't in the library any more. Reload the page.");
    const slotId = moves && home !== null ? await freeSlot(tx, rtaId, home) : null;
    const gaugeLengthMm = parseHolderGeometry(holder.geometry)?.gaugeLengthMm ?? null;

    await tx.rtaDefinition.update({
      where: { id: rtaId },
      data: {
        name: input.name,
        materials: inOrder(input.materials),
        ...(input.lbsMm !== undefined && rta.lbsMm !== null && { lbsMm: round4(input.lbsMm) }),
        ...(input.collet && { colletType: input.collet.type, colletSizeMm: input.collet.sizeMm }),
        touchOff: input.touchOff,
        ...(input.changerSize !== undefined && { changerSize: input.changerSize }),
        stockingStatus,
        residentToolNumber: home,
        ...(await homeOf(tx, rtaId, input.home)),
        ...(otherLength && { holderId: input.holderId, stickoutMm, nominalGaugeLengthMm: gaugeLengthMm === null ? null : round4(gaugeLengthMm + stickoutMm) }),
      },
    });
    await putExtensions(tx, rtaId, stickoutMm, input.extensions);
    if (input.inserts) await putInserts(tx, rta, input.inserts, now);
    await resign(tx, rtaId);

    if (!build) return { ok: true };
    if (rebuilt) {
      // Into its own T# if it has one, else back in the flex slot it was in.
      await rebuildIn(tx, rtaId, now);
    } else if (moves) {
      for (const s of build.slots) {
        await tx.toolSlot.update({ where: { id: s.id }, data: { rtaBuildId: null, assignedAt: null } });
        await tx.slotEvent.create({ data: { slotId: s.id, type: "RELEASE", rtaBuildId: build.id, source: "user", createdAt: now } });
      }
      if (slotId) {
        await tx.toolSlot.update({ where: { id: slotId }, data: { rtaBuildId: build.id, assignedAt: now } });
        await tx.slotEvent.create({ data: { slotId, type: "ASSIGN", rtaBuildId: build.id, source: "user", createdAt: now } });
        await tx.rtaBuild.update({ where: { id: build.id }, data: { needsTouchOff: true } });
      }
    }
    return { ok: true };
  });
}

/** What Standard Tools has for an RTA, where that isn't what the library has. */
export type FusionSays = { stickoutMm: number | null; holder: { name: string } | null; toolNumber: number | null };

/**
 * Null when they agree, when the tool isn't in Standard Tools, or when Fusion has
 * another cutter in it (Replace cutter takes care of that one).
 */
export async function fusionSays(rta: { rtaNumber: number | null; fusionGuid: string | null; stickoutMm: { toNumber(): number }; residentToolNumber: number | null; holder: { importKey: string | null } }): Promise<FusionSays | null> {
  if (rta.fusionGuid === null) return null;
  try {
    const { plan } = await loadPlan();
    const r = plan.rtas.find((x) => x.fusionGuid === rta.fusionGuid);
    if (!r || plan.replacements.some((x) => x.rtaNumber === rta.rtaNumber)) return null;
    const stickoutMm = r.stickoutMm > 0 && !sameLength(r.stickoutMm, rta.stickoutMm.toNumber()) ? r.stickoutMm : null;
    const toolNumber = rta.residentToolNumber !== null && r.fusionToolNumber !== rta.residentToolNumber ? r.fusionToolNumber : null;
    let holder: FusionSays["holder"] = null;
    if (r.holderKey && r.holderKey !== rta.holder.importKey) {
      const known = await db.componentItem.findUnique({ where: { importKey: r.holderKey }, select: { description: true } });
      holder = { name: known?.description ?? plan.holders.find((h) => h.key === r.holderKey)?.description ?? "another holder" };
    }
    return stickoutMm === null && toolNumber === null && holder === null ? null : { stickoutMm, holder, toolNumber };
  } catch (e) {
    // The page is about the library; Fusion's copy is only for comparing.
    console.error("RTA page: Fusion's last reading can't be used", e);
    return null;
  }
}
