import "server-only";
import { startingChangerSize } from "@/lib/changer-size";
import { parseCutterGeometry } from "@/lib/geometry";
import { notWithdrawn } from "@/lib/app-made";
import { retireCutter, takeBinIn } from "@/lib/bins";
import { endBuild } from "@/lib/builds";
import { FIRST_GUEST_NUMBER } from "@/lib/changeover/keep";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { extensionStickout } from "@/lib/extensions";
import { findTwin, lastCuttingToolNumber, Refused } from "@/lib/identity";
import { createCutter, createHolder } from "@/lib/import/apply";
import type { ImportPlan, PlannedReplacement } from "@/lib/import/types";
import { materialsInPurpose, materialsOf } from "@/lib/materials";
import { isProbeRta } from "@/lib/probe";
import { binName, isSmallBin, smallFit } from "@/lib/small-bins";
import { rtaSignature } from "@/lib/signature";
import { formatMm } from "@/lib/units";

// Replace cutter: Fusion has another cutter in a tool
// the library already has. A different cutter is a different RTA, so the old one
// is retired, pointing at a new one with the next RTA # that takes over its T#.
// Nothing of the old build carries over: the new RTA isn't built, so its length
// and wear start with its own touch-off. Reads Fusion's snapshot only; nothing is
// written to Fusion or sent to the machine.

type Tx = Prisma.TransactionClient;

/**
 * What happens to the old cutter and its bin. "hand-over": retired now, the new
 * cutter gets the bin. "use-up": kept for old programs until it's gone, its bin
 * held for the new one. "retire": retired, the bin is free. "keep": nothing changes.
 */
export type OldCutterChoice = "hand-over" | "use-up" | "retire" | "keep";

const oldRtaInclude = {
  cutter: {
    include: {
      binAssignments: { where: { status: "OPEN" }, select: { binNumber: true } },
      supersedes: { where: { status: "PHASING_OUT" }, select: { cuttingToolNumber: true } },
      cutterOf: { where: { stockingStatus: { not: "RETIRED" } }, select: { id: true, rtaNumber: true } },
    },
  },
  holder: { select: { description: true } },
  extensions: { select: { extensionId: true, stickoutMm: true }, orderBy: { sequence: "asc" } },
  cuttingData: { select: { material: true, removedAt: true } },
  builds: { where: { status: "BUILT" }, include: { slots: { select: { id: true } } } },
} satisfies Prisma.RtaDefinitionInclude;

const findOldRta = (tx: Tx, rtaNumber: number) => tx.rtaDefinition.findUnique({ where: { rtaNumber }, include: oldRtaInclude });
type OldRta = NonNullable<Awaited<ReturnType<typeof findOldRta>>>;

/** The new cutter if the library already has it, by import key or maker + part #. */
async function findNewCutter(tx: Tx, r: PlannedReplacement) {
  const select = { id: true, kind: true, description: true, cuttingToolNumber: true, status: true, supersededBy: { select: { cuttingToolNumber: true } } } as const;
  return (
    (await tx.componentItem.findUnique({ where: { importKey: r.cutter.key }, select })) ??
    (r.cutter.partNumber
      ? await tx.componentItem.findFirst({
          where: {
            kind: { in: ["CUTTER", "BODY", "OTHER"] },
            manufacturer: { equals: r.cutter.manufacturer, mode: "insensitive" },
            partNumber: { equals: r.cutter.partNumber, mode: "insensitive" },
          },
          select,
        })
      : null)
  );
}
type NewCutter = Awaited<ReturnType<typeof findNewCutter>>;

/** A body has no CT #: its inserts have it. */
const nameOf = (c: { cuttingToolNumber: number | null; description: string }) => (c.cuttingToolNumber !== null ? `CT #${c.cuttingToolNumber}` : c.description);

/** What the old cutter can do, and why it can only stay when that's so. */
function oldCutterChoices(old: OldRta, next: NewCutter, geometry: PlannedReplacement["cutter"]["geometry"]): { choices: OldCutterChoice[]; why: string | null } {
  const c = old.cutter;
  const others = c.cutterOf.filter((r) => r.id !== old.id).map((r) => `#${r.rtaNumber ?? "?"}`);
  const stays = (why: string) => ({ choices: ["keep" as const], why });
  if (others.length > 0) return stays(`RTA ${others.join(", ")} still use${others.length === 1 ? "s" : ""} it.`);
  if (c.status === "RETIRED") return stays("It's already retired.");
  if (c.status === "PHASING_OUT") return stays("Its bin is already held for another cutter.");
  if (c.supersedes[0]) return stays(`It's waiting for CT #${c.supersedes[0].cuttingToolNumber}'s bin.`);
  if (c.binAssignments.length === 0) return { choices: ["retire", "keep"], why: null };
  const { binNumber } = c.binAssignments[0];
  if (!next && isSmallBin(binNumber) && smallFit(geometry) === "too-big") return { choices: ["retire", "keep"], why: `Bin ${binName(binNumber)} is too small for the new one.` };
  // A cutter that's already in the library keeps its own bin.
  return { choices: next ? ["retire", "keep"] : ["use-up", "hand-over", "keep"], why: null };
}

/** Why the new cutter can't go into an RTA now. `holderId` is undefined when the library doesn't have its holder yet. */
async function newCutterProblem(tx: Tx, r: PlannedReplacement, old: OldRta, next: NewCutter, holderId: string | undefined): Promise<string | null> {
  if (!next) return null;
  if (next.id === old.cutterId) return `It's still the same cutter (${nameOf(next)}) in the library.`;
  const twin = await twinProblem(tx, r, old, holderId, next.id);
  if (twin) return twin;
  if (next.status === "ACTIVE") return null;
  // A body has no bin to get back: replacing with it puts it in use again.
  if (next.kind === "BODY") return null;
  return next.status === "RETIRED"
    ? `The new cutter is CT #${next.cuttingToolNumber}, which is retired. Put it back in a bin on its page first.`
    : `The new cutter is CT #${next.cuttingToolNumber}, which is being used up for CT #${next.supersededBy?.cuttingToolNumber ?? "?"}. Press "Keep stocking it" on its page first.`;
}

/**
 * A retired RTA on the same body: the new one couldn't be given the inserts that one
 * has, so it could never be built, and its T# would be stuck.
 */
const retiredOnBody = (tx: Tx, r: PlannedReplacement, holderId: string, cutterId: string) =>
  tx.rtaDefinition.findFirst({
    where: {
      holderId,
      cutterId,
      cutter: { kind: "BODY" },
      stockingStatus: "RETIRED",
      ...notWithdrawn,
      variant: r.rta.variant,
      stickoutMm: { gte: r.rta.stickoutMm - 0.0005, lte: r.rta.stickoutMm + 0.0005 },
    },
    select: { rtaNumber: true, name: true, stockingStatus: true },
  });

/** The same holder, cutter and stickout is an RTA already: there's no second one to make. */
async function twinProblem(tx: Tx, r: PlannedReplacement, old: OldRta, holderId: string | undefined, cutterId: string | undefined): Promise<string | null> {
  if (!holderId || !cutterId) return null;
  const twin =
    (await findTwin(tx, { holderId, cutterId, stickoutMm: r.rta.stickoutMm, variant: r.rta.variant, extensions: extensionsOf(old) })) ??
    (await retiredOnBody(tx, r, holderId, cutterId));
  if (!twin) return null;
  const what = `That cutter in that holder at that stickout is RTA #${twin.rtaNumber ?? "?"} ${twin.name}`;
  return twin.stockingStatus === "RETIRED" ? `${what}, which is retired. The app can't bring a retired one back yet.` : `${what} already.`;
}

const findHolder = (tx: Tx, r: PlannedReplacement) =>
  r.rta.holderKey ? tx.componentItem.findUnique({ where: { importKey: r.rta.holderKey }, select: { id: true } }) : Promise.resolve(null);

const OPEN_PLANS = ["DRAFT", "LOADING", "VERIFIED"] as const;

async function openPlanProblem(tx: Tx, old: OldRta): Promise<string | null> {
  const line = await tx.changeoverLine.findFirst({
    where: { OR: [{ rtaDefinitionId: old.id }, { evictsRtaId: old.id }], plan: { status: { in: [...OPEN_PLANS] } } },
    select: { plan: { select: { title: true } } },
  });
  return line ? `RTA #${old.rtaNumber} is in an open changeover (${line.plan.title}). Finish or cancel that first.` : null;
}

const extensionsOf = (old: OldRta) => old.extensions.map((e) => ({ extensionId: e.extensionId, stickoutMm: e.stickoutMm.toNumber() }));

function rtaProblem(old: OldRta, stickoutMm: number): string | null {
  if (isProbeRta(old)) return "That's the probe, which the app doesn't manage.";
  if (old.stockingStatus !== "PREBUILT" && old.stockingStatus !== "BUILD_ON_DEMAND") return `RTA #${old.rtaNumber} isn't in use any more.`;
  // The new tool keeps the extension, so its stickout has to reach past it.
  const out = extensionStickout(extensionsOf(old));
  if (out > 0 && out >= stickoutMm) return `RTA #${old.rtaNumber} has an extension that sticks out ${formatMm(out)}, but the new tool sticks out ${formatMm(stickoutMm)} in all. Check the stickout in Fusion.`;
  return null;
}

export type ReplacementSide = {
  name: string;
  manufacturer: string;
  partNumber: string | null;
  cuttingToolNumber: number | null;
  /** The body of an insert tool, whose inserts have the CT #. */
  isBody: boolean;
  nativeUnit: "MM" | "INCH";
  holder: string;
  stickoutMm: number;
  geometry: Record<string, unknown>;
};

export type ReplacementView = {
  oldRtaId: string;
  oldRtaNumber: number;
  toolNumber: number | null;
  /** The old one is together now: replacing it takes it apart in the app. */
  built: boolean;
  old: ReplacementSide;
  next: ReplacementSide;
  oldBin: number | null;
  choices: OldCutterChoice[];
  choicesWhy: string | null;
  doubts: string[];
  problem: string | null;
  /** What the person is agreeing to; the server checks it's still what Fusion's copy says. */
  seen: { cutterKey: string; holderKey: string | null; stickoutMm: number };
};

/** The replacements the import plan found, with what the library says about the old ones. */
export async function listReplacements(plan: ImportPlan): Promise<ReplacementView[]> {
  const holderName = new Map(plan.holders.map((h) => [h.key, h.description]));
  const views: ReplacementView[] = [];
  for (const r of plan.replacements) {
    const old = await findOldRta(db, r.rtaNumber);
    if (!old) continue;
    const next = await findNewCutter(db, r);
    const { choices, why } = oldCutterChoices(old, next, r.cutter.geometry);
    views.push({
      oldRtaId: old.id,
      oldRtaNumber: r.rtaNumber,
      toolNumber: old.residentToolNumber,
      built: old.builds.length > 0,
      old: {
        name: old.name,
        manufacturer: old.cutter.manufacturer,
        partNumber: old.cutter.partNumber,
        cuttingToolNumber: old.cutter.cuttingToolNumber,
        isBody: old.cutter.kind === "BODY",
        nativeUnit: old.cutter.nativeUnit,
        holder: old.holder.description,
        stickoutMm: old.stickoutMm.toNumber(),
        geometry: old.cutter.geometry as Record<string, unknown>,
      },
      next: {
        name: r.rta.name,
        manufacturer: r.cutter.manufacturer,
        partNumber: r.cutter.partNumber,
        cuttingToolNumber: next?.cuttingToolNumber ?? null,
        isBody: next?.kind === "BODY",
        nativeUnit: r.cutter.nativeUnit,
        holder: (r.rta.holderKey && holderName.get(r.rta.holderKey)) || "—",
        stickoutMm: r.rta.stickoutMm,
        geometry: r.cutter.geometry as unknown as Record<string, unknown>,
      },
      oldBin: old.cutter.binAssignments[0]?.binNumber ?? null,
      choices,
      choicesWhy: why,
      doubts: r.rta.nameDoubts,
      problem: r.problem ?? rtaProblem(old, r.rta.stickoutMm) ?? (await newCutterProblem(db, r, old, next, (await findHolder(db, r))?.id)) ?? (await openPlanProblem(db, old)),
      seen: { cutterKey: r.cutter.key, holderKey: r.rta.holderKey, stickoutMm: r.rta.stickoutMm },
    });
  }
  return views;
}

export type ReplaceInput = { seen: ReplacementView["seen"]; oldCutter: OldCutterChoice };
export type ReplaceResult =
  | { ok: true; rtaId: string; rtaNumber: number; cuttingToolNumber: number | null; bin: number | null }
  | { ok: false; status: 404 | 409; error: string };

export async function replaceCutter(oldRtaId: string, plan: ImportPlan, input: ReplaceInput): Promise<ReplaceResult> {
  const now = new Date();
  const refuse = (error: string): never => {
    throw new Refused(error);
  };
  try {
    return await db.$transaction(
      async (tx) => {
        const number = (await tx.rtaDefinition.findUnique({ where: { id: oldRtaId }, select: { rtaNumber: true } }))?.rtaNumber;
        const r = plan.replacements.find((x) => x.rtaNumber === number);
        const old = r ? await findOldRta(tx, r.rtaNumber) : null;
        if (!r || !old) return { ok: false, status: 404, error: "Fusion's copy has no other cutter for that RTA. Reload the page." };
        const { rta } = r;
        const same = input.seen.cutterKey === r.cutter.key && input.seen.holderKey === rta.holderKey && Math.abs(input.seen.stickoutMm - rta.stickoutMm) < 0.0005;
        if (!same) refuse("Fusion's copy changed since you opened this. Reload the page and look again.");
        const next = await findNewCutter(tx, r);
        const inLibrary = await findHolder(tx, r);
        const problem = r.problem ?? rtaProblem(old, r.rta.stickoutMm) ?? (await newCutterProblem(tx, r, old, next, inLibrary?.id)) ?? (await openPlanProblem(tx, old));
        if (problem) refuse(problem);
        if (!oldCutterChoices(old, next, r.cutter.geometry).choices.includes(input.oldCutter)) refuse("That choice for the old cutter doesn't fit any more. Reload the page.");
        if (!inLibrary && !r.holder) return refuse("It has no holder in Fusion.");
        const holder = inLibrary ?? (await createHolder(tx, r.holder!));

        const extensions = extensionsOf(old);
        const madeFor = materialsInPurpose(rta.purpose);
        const oldFor = materialsOf(old);
        const forSame = madeFor.every((m) => oldFor.includes(m));

        // CT # and RTA #: the next ones, never reused.
        let cutter: { id: string; cuttingToolNumber: number | null };
        if (next) {
          cutter = next;
          if (next.kind === "BODY" && next.status !== "ACTIVE") {
            await tx.componentItem.update({ where: { id: next.id }, data: { status: "ACTIVE", retiredAt: null, supersededById: null } });
          }
        } else {
          const ct = (await lastCuttingToolNumber(tx)) + 1;
          cutter = { id: (await createCutter(tx, r.cutter, ct, now)).id, cuttingToolNumber: ct };
        }
        const signature = rtaSignature({ holderId: holder.id, colletId: null, extensions, cutterId: cutter.id, stickoutMm: rta.stickoutMm, variant: rta.variant });

        // The old one comes out of its slot first: its T#, Fusion guid and rack position are free for the new one.
        for (const build of old.builds) await endBuild(tx, build, now);
        const inPlace = old.fusionGuid === rta.fusionGuid;
        await tx.rtaDefinition.update({
          where: { id: old.id },
          data: {
            stockingStatus: "RETIRED",
            residentToolNumber: null,
            rackId: null,
            rackPosition: null,
            ...(inPlace ? { fusionGuid: null, formerFusionGuid: old.fusionGuid } : {}),
          },
        });
        const lastRta = await tx.rtaDefinition.aggregate({ _max: { rtaNumber: true } });
        const rtaNumber = Math.max(FIRST_GUEST_NUMBER, (lastRta._max.rtaNumber ?? 0) + 1);
        const created = await tx.rtaDefinition.create({
          data: {
            rtaNumber,
            name: rta.name,
            // For the same work, unless the new one is made for something else.
            materials: forSame ? oldFor : madeFor,
            lbsMm: rta.lbsMm,
            fusionName: rta.fusionName,
            holderId: holder.id,
            cutterId: cutter.id,
            stickoutMm: rta.stickoutMm,
            variant: rta.variant,
            signature,
            stockingStatus: old.stockingStatus,
            nominalGaugeLengthMm: rta.nominalGaugeLengthMm,
            touchOff: rta.touchOff,
            // Now over the limit: Large. If it was before too, somebody chose (the chip fan folds), so that stays.
            changerSize: startingChangerSize(parseCutterGeometry(old.cutter.geometry).diameterMm) ? old.changerSize : (startingChangerSize(r.cutter.geometry.diameterMm) ?? old.changerSize),
            fusionGuid: rta.fusionGuid,
            fusionToolNumber: rta.fusionToolNumber,
            residentToolNumber: old.residentToolNumber,
            rackId: old.rackId,
            rackPosition: old.rackPosition,
            // The holder's side of the tool stays: the extension, and the kind of collet.
            colletType: old.colletType,
            extensions: { create: extensions.map((e, i) => ({ sequence: i + 1, ...e })) },
          },
        });
        await tx.rtaDefinition.update({ where: { id: old.id }, data: { supersededById: created.id } });

        const oldBin = old.cutter.binAssignments[0]?.binNumber;
        if (input.oldCutter === "retire") {
          await retireCutter(tx, old.cutter, cutter, now);
        } else if ((input.oldCutter === "hand-over" || input.oldCutter === "use-up") && oldBin !== undefined) {
          const moved = await takeBinIn(tx, now, cutter.id, { bin: oldBin, holder: old.cutter.cuttingToolNumber, useUpFirst: input.oldCutter === "use-up" });
          if (!moved.ok) refuse(moved.error);
        }
        const bin = await tx.binAssignment.findFirst({ where: { itemId: cutter.id, status: "OPEN" }, select: { binNumber: true } });
        return { ok: true, rtaId: created.id, rtaNumber, cuttingToolNumber: cutter.cuttingToolNumber, bin: bin?.binNumber ?? null };
      },
      { isolationLevel: "Serializable", timeout: 30_000 },
    );
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: 409, error: e.message };
    const code = (e as { code?: unknown }).code;
    if (code === "P2002" || code === "P2034") return { ok: false, status: 409, error: "Something changed at the same moment, so nothing was saved. Try again." };
    throw e;
  }
}
