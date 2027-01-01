import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { lastCuttingToolNumber } from "@/lib/identity";
import { parseCutterGeometry } from "@/lib/geometry";
import { allOversizeBins, allSmallBins, binName, BINS_PER_DRAWER, isNumberedBin, isOversizeBin, isSmallBin, smallBinDrawer, smallFit, tubeLengthMm } from "@/lib/small-bins";

// Moving bins between cutters. A CT # is never
// reused, but a bin is: its label stays and another cutter takes it over. The
// old cutter is retired then, or used up first, which holds the bin for the
// replacement (old one PHASING_OUT, pointing at it) until someone says it's gone.

type Tx = Prisma.TransactionClient;

export type BinActionResult = { ok: true; bin: number | null } | { ok: false; status: 404 | 409; error: string };

const no = (error: string): BinActionResult => ({ ok: false, status: 409, error });

async function loadCutter(tx: Tx, id: string) {
  return tx.componentItem.findFirst({
    where: { id, kind: { in: ["CUTTER", "INSERT"] }, cuttingToolNumber: { not: null } },
    select: {
      id: true,
      cuttingToolNumber: true,
      status: true,
      supersededBy: { select: { id: true, cuttingToolNumber: true } },
      // Cutters being used up whose bin is held for this one.
      supersedes: {
        where: { status: "PHASING_OUT" },
        select: { cuttingToolNumber: true, binAssignments: { where: { status: "OPEN" }, select: { binNumber: true } } },
      },
      binAssignments: { where: { status: "OPEN" }, select: { id: true, binNumber: true } },
    },
  });
}
type Cutter = NonNullable<Awaited<ReturnType<typeof loadCutter>>>;

const endBin = (tx: Tx, itemId: string, endReason: string, now: Date) =>
  tx.binAssignment.updateMany({ where: { itemId, status: "OPEN" }, data: { status: "ENDED", endedAt: now, endReason } });

/** Takes a cutter out of use and frees its bin. */
export async function retireCutter(tx: Tx, old: { id: string }, next: { id: string; cuttingToolNumber: number | null } | null, now: Date) {
  await endBin(tx, old.id, next ? `replaced by CT #${next.cuttingToolNumber}` : "retired", now);
  await tx.componentItem.update({
    where: { id: old.id },
    data: { status: "RETIRED", retiredAt: now, supersededById: next?.id ?? null, storageLocation: null },
  });
}

async function moveInto(tx: Tx, cutter: Cutter, bin: number, now: Date) {
  await endBin(tx, cutter.id, `moved to bin ${binName(bin)}`, now);
  await tx.binAssignment.create({ data: { binNumber: bin, itemId: cutter.id, status: "OPEN", startedAt: now } });
  await tx.componentItem.update({ where: { id: cutter.id }, data: { status: "ACTIVE", retiredAt: null, supersededById: null, storageLocation: null } });
}

const usedBins = async (tx: Pick<Tx, "binAssignment">) =>
  (await tx.binAssignment.findMany({ where: { status: { in: ["OPEN", "RESERVED"] } }, select: { binNumber: true } })).map((b) => b.binNumber);

async function binExists(tx: Tx, bin: number): Promise<boolean> {
  if (isNumberedBin(bin)) return bin <= (await lastCuttingToolNumber(tx));
  return (isOversizeBin(bin) ? allOversizeBins : allSmallBins)(await usedBins(tx)).includes(bin);
}

/** Why a new cutter can't go in this bin; null when it's there and free. */
export async function freeBinProblem(tx: Tx, bin: number): Promise<string | null> {
  const taken = await tx.binAssignment.findFirst({ where: { binNumber: bin, status: { in: ["OPEN", "RESERVED"] } }, select: { id: true } });
  if (taken) return `Bin ${binName(bin)} was just taken. Reload the page and pick another.`;
  return (await binExists(tx, bin)) ? null : `There's no bin ${binName(bin)} yet.`;
}

/** Runs one change; two at once on the same bin can't both win (unique indexes on BinAssignment). */
async function change(work: (tx: Tx, now: Date) => Promise<BinActionResult>): Promise<BinActionResult> {
  try {
    return await db.$transaction((tx) => work(tx, new Date()), { isolationLevel: "Serializable" });
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "P2002" || code === "P2034") return no("That bin just changed. Reload the page and try again.");
    throw e;
  }
}

/**
 * Puts a cutter in a bin that's free or held by another cutter. `holder` is the
 * CT # the person saw in the bin (null = free), so nobody retires a cutter they
 * didn't see. `useUpFirst` keeps the old cutter there until `handOver`.
 */
export function takeBin(id: string, input: TakeBin): Promise<BinActionResult> {
  return change((tx, now) => takeBinIn(tx, now, id, input));
}

export type TakeBin = { bin: number; holder: number | null; useUpFirst: boolean };

/** `takeBin` as part of a bigger change (src/lib/replace.ts); the caller undoes everything when it's refused. */
export async function takeBinIn(tx: Tx, now: Date, id: string, input: TakeBin): Promise<BinActionResult> {
  const cutter = await loadCutter(tx, id);
  if (!cutter) return { ok: false, status: 404, error: "No such cutter." };
  const { bin } = input;
  if (cutter.binAssignments[0]?.binNumber === bin) return no(`It's already in bin ${binName(bin)}.`);
  if (cutter.status === "PHASING_OUT") return no(`CT #${cutter.cuttingToolNumber} is being used up. Press "Keep stocking it" first.`);
  const waiting = cutter.supersedes[0];
  if (waiting) return no(`It's already waiting for CT #${waiting.cuttingToolNumber}'s bin. Open CT #${waiting.cuttingToolNumber} to finish or cancel that.`);

  if (!(await binExists(tx, bin))) return no(`There's no bin ${binName(bin)} yet${isNumberedBin(bin) ? "; it's for a future cutter" : ""}.`);

  const current = await tx.binAssignment.findFirst({
    where: { binNumber: bin, status: { in: ["OPEN", "RESERVED"] } },
    select: { item: { select: { id: true, cuttingToolNumber: true, status: true, supersededBy: { select: { cuttingToolNumber: true } } } } },
  });
  const old = current?.item ?? null;
  if ((old?.cuttingToolNumber ?? null) !== input.holder) {
    return no(old ? `Bin ${binName(bin)} now has CT #${old.cuttingToolNumber} in it. Reload the page.` : `Bin ${binName(bin)} is free now. Reload the page.`);
  }
  if (old?.status === "PHASING_OUT") return no(`Bin ${binName(bin)} is held for CT #${old.supersededBy?.cuttingToolNumber ?? "?"}.`);

  if (old && input.useUpFirst) {
    await tx.componentItem.update({ where: { id: old.id }, data: { status: "PHASING_OUT", supersededById: cutter.id } });
    await tx.componentItem.update({ where: { id: cutter.id }, data: { status: "ACTIVE", retiredAt: null, supersededById: null } });
    return { ok: true, bin: cutter.binAssignments[0]?.binNumber ?? null };
  }
  if (old) await retireCutter(tx, old, cutter, now);
  await moveInto(tx, cutter, bin, now);
  return { ok: true, bin };
}

/** The old cutter is used up: its replacement gets the bin. `id` is the old cutter. */
export function handOver(id: string): Promise<BinActionResult> {
  return change(async (tx, now) => {
    const old = await loadCutter(tx, id);
    if (!old) return { ok: false, status: 404, error: "No such cutter." };
    const bin = old.binAssignments[0]?.binNumber;
    const next = old.status === "PHASING_OUT" && old.supersededBy ? await loadCutter(tx, old.supersededBy.id) : null;
    if (!next || bin === undefined) return no("No other cutter is waiting for its bin.");
    await retireCutter(tx, old, next, now);
    await moveInto(tx, next, bin, now);
    return { ok: true, bin };
  });
}

/** Changed my mind: stop using it up, and stop holding its bin for another cutter. */
export function keepStocking(id: string): Promise<BinActionResult> {
  return change(async (tx) => {
    const cutter = await loadCutter(tx, id);
    if (!cutter) return { ok: false, status: 404, error: "No such cutter." };
    if (cutter.status !== "PHASING_OUT") return no("It isn't being used up.");
    await tx.componentItem.update({ where: { id }, data: { status: "ACTIVE", supersededById: null } });
    return { ok: true, bin: cutter.binAssignments[0]?.binNumber ?? null };
  });
}

/** Retires a cutter with no replacement; its bin is free for another. */
export function stopStocking(id: string): Promise<BinActionResult> {
  return change(async (tx, now) => {
    const cutter = await loadCutter(tx, id);
    if (!cutter) return { ok: false, status: 404, error: "No such cutter." };
    if (cutter.status === "RETIRED") return no("It's already retired.");
    if (cutter.status === "PHASING_OUT") return no(`CT #${cutter.supersededBy?.cuttingToolNumber ?? "?"} is waiting for its bin. Use "It's used up" instead.`);
    const waiting = cutter.supersedes[0];
    if (waiting) return no(`It's waiting for CT #${waiting.cuttingToolNumber}'s bin. Open CT #${waiting.cuttingToolNumber} and press "Keep stocking it" first.`);
    await retireCutter(tx, cutter, null, now);
    return { ok: true, bin: null };
  });
}

export interface BinChoice {
  bin: number;
  /** The cutter in it now; null when it's free. */
  holder: { ct: number; name: string; rtas: number } | null;
  /** Who it's held for, when the cutter in it is being used up. */
  heldFor: number | null;
  /** The last cutter it had, when it's free. */
  last: { ct: number; name: string } | null;
}

/** Every bin up to the highest CT #, then the small and the oversize ones, for the takeover form. */
export async function listBinChoices(): Promise<BinChoice[]> {
  const [max, rows] = await Promise.all([
    lastCuttingToolNumber(db),
    db.binAssignment.findMany({
      orderBy: [{ startedAt: "asc" }, { createdAt: "asc" }],
      select: {
        binNumber: true,
        status: true,
        item: {
          select: {
            cuttingToolNumber: true,
            description: true,
            status: true,
            supersededBy: { select: { cuttingToolNumber: true } },
            _count: {
              select: {
                cutterOf: { where: { stockingStatus: { not: "RETIRED" } } },
                insertOf: { where: { rtaDefinition: { stockingStatus: { not: "RETIRED" } } } },
              },
            },
          },
        },
      },
    }),
  ]);
  const bins = new Map<number, BinChoice>();
  for (let bin = 1; bin <= max; bin++) bins.set(bin, { bin, holder: null, heldFor: null, last: null });
  const used = rows.filter((r) => r.status !== "ENDED").map((r) => r.binNumber);
  for (const bin of [...allSmallBins(used), ...allOversizeBins(used)]) bins.set(bin, { bin, holder: null, heldFor: null, last: null });
  for (const r of rows) {
    const b = bins.get(r.binNumber);
    if (!b) continue;
    const who = { ct: r.item.cuttingToolNumber ?? 0, name: r.item.description };
    if (r.status === "ENDED") b.last = who;
    else {
      b.holder = { ...who, rtas: r.item._count.cutterOf + r.item._count.insertOf };
      b.heldFor = r.item.status === "PHASING_OUT" ? (r.item.supersededBy?.cuttingToolNumber ?? null) : null;
    }
  }
  return [...bins.values()];
}

export type FreeBins = { small: number[]; freed: number[]; oversize: number[] };

/** The free bins a new cutter can start in: the small ones, the 2x3s another cutter left, and the oversize ones. */
export async function listFreeBins(): Promise<FreeBins> {
  const free = (await listBinChoices()).filter((b) => !b.holder);
  return {
    small: free.filter((b) => isSmallBin(b.bin)).map((b) => b.bin),
    freed: free.filter((b) => isNumberedBin(b.bin) && b.last).map((b) => b.bin),
    oversize: free.filter((b) => isOversizeBin(b.bin)).map((b) => b.bin),
  };
}

export type SmallBinRow = { bin: number; holder: { id: string; ct: number; name: string; tooBig: boolean } | null };
export type SmallCandidate = { id: string; ct: number; name: string; bin: number; tubeMm: number };
/** `keptIn`: where it's marked as kept, from before the oversize bins had numbers. */
export type OversizeCandidate = { id: string; ct: number; name: string; bin: number; keptIn: string | null };

/** The small bins drawer by drawer and the oversize ones, and the cutters in 2x3 bins that could go in each: ones that fit a small bin in their tubes, and the rest, biggest first. */
export async function listSmallBins(): Promise<{
  drawers: { drawer: number; firstBin: number; lastBin: number; bins: SmallBinRow[] }[];
  candidates: SmallCandidate[];
  oversize: SmallBinRow[];
  big: OversizeCandidate[];
  freed: number[];
}> {
  const [choices, rows] = await Promise.all([
    listBinChoices(),
    db.binAssignment.findMany({
      where: { status: "OPEN" },
      orderBy: { binNumber: "asc" },
      select: {
        binNumber: true,
        item: { select: { id: true, kind: true, status: true, cuttingToolNumber: true, description: true, geometry: true, storageLocation: true, supersedes: { where: { status: "PHASING_OUT" }, select: { id: true } } } },
      },
    }),
  ]);
  const inBin = new Map(rows.map((r) => [r.binNumber, r.item]));
  const rowOf = (bin: number): SmallBinRow => {
    const i = inBin.get(bin);
    return { bin, holder: i ? { id: i.id, ct: i.cuttingToolNumber ?? 0, name: i.description, tooBig: isSmallBin(bin) && smallFit(parseCutterGeometry(i.geometry)) === "too-big" } : null };
  };
  const drawers = new Map<number, SmallBinRow[]>();
  for (const { bin } of choices.filter((c) => isSmallBin(c.bin))) {
    const row = rowOf(bin);
    drawers.set(smallBinDrawer(bin), [...(drawers.get(smallBinDrawer(bin)) ?? []), row]);
  }
  // One that's changing bins already, or kept elsewhere, isn't offered.
  const movable = rows.filter(({ binNumber, item: i }) => isNumberedBin(binNumber) && i.kind === "CUTTER" && i.status === "ACTIVE" && i.supersedes.length === 0);
  const candidates = movable.flatMap(({ binNumber: bin, item: i }) => {
    if (i.storageLocation) return [];
    const g = parseCutterGeometry(i.geometry);
    return smallFit(g) === "fits" ? [{ id: i.id, ct: i.cuttingToolNumber ?? 0, name: i.description, bin, tubeMm: Math.round(tubeLengthMm(g)!) }] : [];
  });
  const thick = (i: (typeof rows)[number]["item"]) => {
    const g = parseCutterGeometry(i.geometry);
    return Math.max(g.diameterMm ?? 0, g.shankMm ?? 0);
  };
  const big = movable
    .filter(({ item: i }) => i.storageLocation || smallFit(parseCutterGeometry(i.geometry)) !== "fits")
    .sort((a, b) => thick(b.item) - thick(a.item))
    .map(({ binNumber: bin, item: i }) => ({ id: i.id, ct: i.cuttingToolNumber ?? 0, name: i.description, bin, keptIn: i.storageLocation }));
  return {
    oversize: choices.filter((c) => isOversizeBin(c.bin)).map((c) => rowOf(c.bin)),
    big,
    drawers: [...drawers].map(([drawer, bins]) => ({ drawer, firstBin: (drawer - 1) * BINS_PER_DRAWER + 1, lastBin: drawer * BINS_PER_DRAWER, bins })),
    candidates,
    freed: choices.filter((c) => isNumberedBin(c.bin) && !c.holder && c.last).map((c) => c.bin),
  };
}
