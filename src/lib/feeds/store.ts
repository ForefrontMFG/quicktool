import "server-only";
import { createHash } from "node:crypto";
import { Prisma, type CuttingData } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { snapshotSchema, type RawSnapshot } from "@/lib/fusion/snapshot";
import { parseCutterGeometry } from "@/lib/geometry";
import { Refused, runChange, type ActionResult } from "@/lib/identity";
import { loadPlan } from "@/lib/import/load";
import { IMPORT_CONFIG, readRawSnapshot } from "@/lib/import/sources";
import { isProbeRta } from "@/lib/probe";
import { cutsNothing, withoutFeeds, type LineMaterial, type Material } from "@/lib/materials";
import { cutProblem } from "./limits";
import { reviewOf } from "./review";
import { presetNameFor, readPresetName } from "./names";
import { capped, presetTools, type Cut, type PresetTool } from "./presets";
import { changeOf, remembered, seenOf, syncLines, undone, type Change, type Followed, type Line, type Seen } from "./sync";

// Feeds and speeds in the database.

type Tx = Prisma.TransactionClient;

// On globalThis: each route can get its own copy of this module.
const lock = globalThis as { feedsSending?: boolean };
export const isSending = () => lock.feedsSending === true;
export const setSending = (on: boolean) => {
  lock.feedsSending = on;
};
export const SENDING = "It's sending to Fusion right now. Wait a moment.";

/** One change to a line. Not during a send: what's on its way would no longer be what's here. */
const change = async (work: (tx: Tx) => Promise<ActionResult>): Promise<ActionResult> =>
  isSending() ? { ok: false, status: 409, error: SENDING } : runChange<ActionResult>((w) => db.$transaction(w, { isolationLevel: "Serializable", timeout: 30_000 }), work);

const CUT_KEYS = ["rpm", "surfaceMPerMin", "feedPerToothMm", "feedMmPerMin", "plungePerRevMm", "plungeMmPerMin", "rampMmPerMin", "retractMmPerMin"] as const;

export function toLine(r: CuttingData): Line {
  const n = Object.fromEntries(CUT_KEYS.map((k) => [k, r[k]?.toNumber() ?? null])) as Omit<Cut, "coolant">;
  return {
    ...n,
    id: r.id,
    position: r.position,
    material: r.material as LineMaterial | null,
    operation: r.operation,
    coolant: r.coolant,
    presetName: r.presetName,
    fusionPresetGuid: r.fusionPresetGuid,
    fusionSeen: r.fusionSeen as Seen | null,
    followedFrom: r.followedFrom as Followed | null,
    removed: r.removedAt !== null,
  };
}

const json = (v: object | null | undefined) => (v === undefined ? undefined : v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

/** Without the ones the import leaves out: their presets aren't any RTA's. */
export const toolsIn = (raw: RawSnapshot) => new Map([...presetTools(raw, IMPORT_CONFIG.guidAliases)].filter(([guid]) => !IMPORT_CONFIG.excludedTools[guid]));

/** Fusion as it was last read. */
function lastReading(): { tools: Map<string, PresetTool>; capturedAt: Date | null } {
  const raw = snapshotSchema.parse(readRawSnapshot());
  return { tools: toolsIn(raw), capturedAt: raw.capturedAt ? new Date(raw.capturedAt) : null };
}

/** RTAs whose tool became another cutter in Fusion and that haven't been replaced here: its presets are the new cutter's. */
async function waitingForReplacement(): Promise<Set<number>> {
  return new Set((await loadPlan()).plan.replacements.map((r) => r.rtaNumber));
}

/** An RTA's tool in Fusion, or why its feeds and speeds and Fusion's presets aren't to touch each other. */
export type Link = { tool: PresetTool; why: null } | { tool: null; why: "not-in-fusion" | "replace-first" | "twice" | "unknown" };

export async function fusionLink(rta: { rtaNumber: number | null; fusionGuid: string | null }): Promise<Link> {
  try {
    const tool = rta.fusionGuid === null ? undefined : lastReading().tools.get(rta.fusionGuid);
    if (!tool) return { tool: null, why: "not-in-fusion" };
    if (tool.twice) return { tool: null, why: "twice" };
    if (rta.rtaNumber !== null && (await waitingForReplacement()).has(rta.rtaNumber)) return { tool: null, why: "replace-first" };
    return { tool, why: null };
  } catch (e) {
    console.error("feeds and speeds: Fusion's last reading can't be used", e);
    return { tool: null, why: "unknown" };
  }
}

export type SpindleCap = { name: string; maxRpm: number };
/** How fast each machine may turn, the slowest first. */
export async function spindleCaps(client: Tx | typeof db = db): Promise<SpindleCap[]> {
  const machines = await client.machine.findMany({ select: { name: true, maxSpindleRpm: true }, orderBy: [{ maxSpindleRpm: "asc" }, { name: "asc" }] });
  return machines.map((m) => ({ name: m.name, maxRpm: m.maxSpindleRpm }));
}
/** How fast a preset may be: any machine can get the program, so it's the slowest one's. */
const fusionCap = async (client: Tx | typeof db = db): Promise<number | null> => (await spindleCaps(client))[0]?.maxRpm ?? null;

/** The fastest a machine may turn. What Fusion should have moves along with it, so not during a send. */
export async function setSpindleCap(machineId: string, maxRpm: number): Promise<ActionResult> {
  const waiting = await waitingForReplacement();
  return change(async (tx) => {
    const before = await fusionCap(tx);
    // First, because the poller writes to this row every few seconds.
    const { count } = await tx.machine.updateMany({ where: { id: machineId }, data: { maxSpindleRpm: maxRpm } });
    if (count === 0) return NOT_FOUND;
    for (const r of await linkedRtas(tx, lastReading().tools, waiting)) {
      for (const line of r.lines) {
        const seen = remembered(line, r.tool, before);
        if (seen !== line.fusionSeen) await tx.cuttingData.update({ where: { id: line.id }, data: { fusionSeen: json(seen) } });
      }
    }
    return { ok: true };
  });
}

async function linkedRtas(client: Tx | typeof db, tools: Map<string, PresetTool>, waiting: Set<number>) {
  const rtas = await client.rtaDefinition.findMany({
    where: { fusionGuid: { in: [...tools.keys()] }, stockingStatus: { not: "RETIRED" } },
    select: { id: true, rtaNumber: true, name: true, fusionGuid: true, residentToolNumber: true, cuttingData: { orderBy: { position: "asc" } } },
    orderBy: { rtaNumber: "asc" },
  });
  return rtas.flatMap((r) => {
    const tool = tools.get(r.fusionGuid!)!;
    if (isProbeRta(r) || tool.twice || (r.rtaNumber !== null && waiting.has(r.rtaNumber))) return [];
    return [{ ...r, tool, lines: r.cuttingData.map(toLine) }];
  });
}

/**
 * Brings every RTA's lines in step with Fusion's presets as last read. Safe to
 * repeat. An older reading than the last one does nothing, unless it was made just
 * now (`fresh`): then it's the clock that was wrong.
 */
export async function syncFeeds({ fresh = false } = {}): Promise<{ added: number; updated: number }> {
  const waiting = await waitingForReplacement();
  const work = async (tx: Tx) => {
    const { tools, capturedAt } = lastReading();
    const last = await tx.feedReading.findUnique({ where: { id: 1 } });
    if (!fresh && last && (!capturedAt || capturedAt < last.capturedAt)) {
      console.warn(`feeds and speeds: the copy of Fusion (${capturedAt?.toISOString() ?? "no date"}) is older than the one they're in step with, so it's left alone`);
      return { added: 0, updated: 0 };
    }
    if (capturedAt) await tx.feedReading.upsert({ where: { id: 1 }, create: { id: 1, capturedAt }, update: { capturedAt } });
    const maxRpm = await fusionCap(tx);
    let added = 0;
    let updated = 0;
    for (const r of await linkedRtas(tx, tools, waiting)) {
      const { create, update, remove } = syncLines(r.lines, r.tool, maxRpm);
      if (remove.length > 0) await tx.cuttingData.deleteMany({ where: { id: { in: remove } } });
      for (const { id, data } of update) {
        await tx.cuttingData.update({ where: { id }, data: { ...data, fusionSeen: json(data.fusionSeen), followedFrom: json(data.followedFrom) } });
      }
      if (create.length > 0) await tx.cuttingData.createMany({ data: create.map((c) => ({ ...c, rtaDefinitionId: r.id, fusionSeen: json(c.fusionSeen), followedFrom: json(c.followedFrom) })) });
      added += create.length;
      updated += update.length + remove.length;
    }
    return { added, updated };
  };
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(work, { isolationLevel: "Serializable", timeout: 60_000 });
    } catch (e) {
      // Something else was saved at the same moment.
      if ((e as { code?: unknown }).code !== "P2034" || attempt === 3) throw e;
    }
  }
}

/** After something else that worked: a failure is logged, and the next reading of Fusion catches up. A send does its own. */
export async function syncFeedsQuietly(opts: { fresh?: boolean } = {}): Promise<void> {
  if (isSending()) return;
  try {
    await syncFeeds(opts);
  } catch (e) {
    console.error("feeds and speeds not brought in step with Fusion", e);
  }
}

export type LineInput = Cut & { material: LineMaterial; operation: string | null; depthMm: number | null; widthMm: number | null; notes: string | null };

async function openRta(tx: Tx, id: string) {
  const r = await tx.rtaDefinition.findUnique({
    where: { id },
    select: { id: true, rtaNumber: true, stockingStatus: true, residentToolNumber: true, fusionGuid: true, cutter: { select: { geometry: true } }, cuttingData: { orderBy: { position: "asc" } } },
  });
  if (!r) return null;
  if (r.stockingStatus === "RETIRED") throw new Refused("It's retired.");
  if (isProbeRta(r)) throw new Refused("The probe isn't managed here.");
  const link = await fusionLink(r);
  if (link.why === "replace-first") throw new Refused("Fusion has another cutter in this tool now. Replace the cutter here first.");
  if (link.why === "twice") throw new Refused("Standard Tools has this tool twice. Delete one of them in Fusion, then read Fusion again.");
  if (link.why === "unknown") throw new Refused("The last reading of Fusion can't be used. Press Read Fusion again on the Fusion import page.");
  const g = parseCutterGeometry(r.cutter.geometry);
  const shape = link.tool ?? { type: g.fusionType ?? "flat end mill", diameterMm: g.diameterMm ?? null, flutes: g.flutes ?? null };
  return { ...r, tool: link.tool, shape };
}

const NOT_FOUND = { ok: false, status: 404, error: "Not found" } as const;
const GONE = { ok: false, status: 404, error: "That line is gone. Reload the page." } as const;

function refuseTwin(lines: CuttingData[], id: string | null, material: LineMaterial | null, operation: string | null) {
  const same = (a: string | null, b: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  if (lines.some((l) => l.id !== id && !l.removedAt && same(l.material, material) && same(l.operation, operation))) {
    throw new Refused(`It already has ${[material, operation].filter(Boolean).join(" ") || "a line without a material"}. Give this one another operation.`);
  }
}

/** Fusion's tools can't be without a preset. */
function refuseLast(lines: CuttingData[], id: string) {
  if (!lines.some((l) => l.id !== id && !l.removedAt)) throw new Refused("It's the only one, and a tool in Fusion needs at least one. Change it instead, or add another first.");
}

/** Adds a line, or changes one. Its preset in Fusion is renamed along with its material or operation. */
export function saveLine(rtaId: string, lineId: string | null, input: LineInput): Promise<ActionResult> {
  return change(async (tx) => {
    const rta = await openRta(tx, rtaId);
    if (!rta) return NOT_FOUND;
    const old = lineId === null ? null : rta.cuttingData.find((l) => l.id === lineId);
    if (old === undefined) return GONE;
    if (old?.removedAt) throw new Refused("That line was deleted. Reload the page.");
    const maxRpm = await fusionCap(tx);
    const problem = cutProblem(input, rta.shape, maxRpm);
    if (problem) throw new Refused(problem);
    const renamed = !old || old.material !== input.material || old.operation !== input.operation;
    if (renamed) refuseTwin(rta.cuttingData, lineId, input.material, input.operation);
    const presetName = renamed ? presetNameFor(input.material, input.operation) : old.presetName;
    if (old) await tx.cuttingData.update({ where: { id: old.id }, data: { ...input, presetName, followedFrom: Prisma.DbNull, ...(rta.tool && { fusionSeen: json(remembered(toLine(old), rta.tool, maxRpm)) }) } });
    else await tx.cuttingData.create({ data: { ...input, presetName, rtaDefinitionId: rtaId, position: Math.max(-1, ...rta.cuttingData.map((l) => l.position)) + 1 } });
    return { ok: true };
  });
}

/** Sets just the material of a line whose name in Fusion didn't say. */
export function setMaterial(rtaId: string, lineId: string, material: LineMaterial): Promise<ActionResult> {
  return change(async (tx) => {
    const rta = await openRta(tx, rtaId);
    if (!rta) return NOT_FOUND;
    const line = rta.cuttingData.find((l) => l.id === lineId && !l.removedAt);
    if (!line) return GONE;
    refuseTwin(rta.cuttingData, lineId, material, line.operation);
    await tx.cuttingData.update({ where: { id: lineId }, data: { material, presetName: presetNameFor(material, line.operation) } });
    return { ok: true };
  });
}

/** Deletes a line. One that's in Fusion is kept until the preset is deleted there too. */
export function removeLine(rtaId: string, lineId: string): Promise<ActionResult> {
  return change(async (tx) => {
    const rta = await openRta(tx, rtaId);
    if (!rta) return NOT_FOUND;
    const line = rta.cuttingData.find((l) => l.id === lineId);
    if (!line) return GONE;
    if (line.removedAt) return { ok: true };
    if (rta.tool) refuseLast(rta.cuttingData, lineId);
    if (line.fusionPresetGuid === null || !rta.tool) await tx.cuttingData.delete({ where: { id: lineId } });
    else await tx.cuttingData.update({ where: { id: lineId }, data: { removedAt: new Date() } });
    return { ok: true };
  });
}

/** Drops a change that hasn't been sent: a deleted line is back as it was, a changed one is what Fusion has. */
export function undoLine(rtaId: string, lineId: string): Promise<ActionResult> {
  return change(async (tx) => {
    const rta = await openRta(tx, rtaId);
    if (!rta) return NOT_FOUND;
    const line = rta.cuttingData.find((l) => l.id === lineId);
    if (!line) return GONE;
    if (line.removedAt) {
      refuseTwin(rta.cuttingData, lineId, line.material as LineMaterial | null, line.operation);
      await tx.cuttingData.update({ where: { id: lineId }, data: { removedAt: null } });
      return { ok: true };
    }
    const tool = rta.tool;
    const i = tool?.presets.findIndex((p) => p.guid === line.fusionPresetGuid) ?? -1;
    if (!tool || i < 0) throw new Refused("Fusion doesn't have that one, so there's nothing to go back to.");
    const name = tool.presets[i].name;
    const words = name === line.presetName ? { material: line.material as LineMaterial | null, operation: line.operation } : readPresetName(name, tool.library);
    if (name !== line.presetName) refuseTwin(rta.cuttingData, lineId, words.material, words.operation);
    const cut = undone(toLine(line), tool, tool.presets[i], await fusionCap(tx));
    await tx.cuttingData.update({ where: { id: lineId }, data: { ...cut, ...words, presetName: name, fusionSeen: json({ ...seenOf(tool, i), speed: { rpm: cut.rpm, surfaceMPerMin: cut.surfaceMPerMin } }) } });
    return { ok: true };
  });
}

/** The line was put up for review and it's fine as it is. */
export function reviewed(rtaId: string, lineId: string): Promise<ActionResult> {
  return change(async (tx) => {
    const rta = await openRta(tx, rtaId);
    if (!rta) return NOT_FOUND;
    const line = rta.cuttingData.find((l) => l.id === lineId && !l.removedAt);
    if (!line) return GONE;
    if (reviewOf(line.notes) !== null) await tx.cuttingData.update({ where: { id: lineId }, data: { notes: null } });
    return { ok: true };
  });
}

/** A line that followed Fusion: keep Fusion's numbers, or go back to how it was before (to send again). */
export function settleFollowed(rtaId: string, lineId: string, keep: "fusion" | "before"): Promise<ActionResult> {
  return change(async (tx) => {
    const rta = await openRta(tx, rtaId);
    if (!rta) return NOT_FOUND;
    const line = rta.cuttingData.find((l) => l.id === lineId && !l.removedAt);
    if (!line) return GONE;
    const was = line.followedFrom as Followed | null;
    if (!was) return { ok: true };
    const settled = { followedFrom: Prisma.DbNull };
    if (keep === "fusion") await tx.cuttingData.update({ where: { id: lineId }, data: settled });
    else if ("isNew" in was) {
      // It wasn't there before: going back is deleting it.
      refuseLast(rta.cuttingData, lineId);
      await tx.cuttingData.update({ where: { id: lineId }, data: { ...settled, removedAt: new Date() } });
    } else {
      const { values: _values, ...before } = was;
      void _values;
      if (was.presetName !== line.presetName) refuseTwin(rta.cuttingData, lineId, was.material, was.operation);
      await tx.cuttingData.update({ where: { id: lineId }, data: { ...before, ...settled } });
    }
    return { ok: true };
  });
}

type Where = { rtaId: string; rtaNumber: number | null; rtaName: string; line: Line; notes: string | null; tool: PresetTool };
/** `cut`: the numbers to send, at most as fast as the machine may turn. */
export type PendingChange = Where & { change: Change; cut: Cut };
export type FollowedLine = Where & { was: Followed };

/** Everything here that Fusion doesn't have yet, and every line that followed Fusion and hasn't been looked at. */
export async function feedsOverview(tools = lastReading().tools): Promise<{ pending: PendingChange[]; followed: FollowedLine[] }> {
  const pending: PendingChange[] = [];
  const followed: FollowedLine[] = [];
  const maxRpm = await fusionCap();
  for (const r of await linkedRtas(db, tools, await waitingForReplacement())) {
    for (const [i, line] of r.lines.entries()) {
      const where = { rtaId: r.id, rtaNumber: r.rtaNumber, rtaName: r.name, line, notes: r.cuttingData[i].notes, tool: r.tool };
      const c = changeOf(line, r.tool, maxRpm);
      if (c) pending.push({ ...where, change: c, cut: capped(line, r.tool.diameterMm, maxRpm) });
      else if (line.followedFrom) followed.push({ ...where, was: line.followedFrom });
    }
  }
  return { pending, followed };
}

export type Unlinked = { rtaId: string; rtaNumber: number | null; rtaName: string; why: "not-in-fusion" | "twice" | "replace-first" };
/** RTAs with feeds and speeds that can't go to Fusion, and why: feedsOverview leaves them out. */
export async function unlinkedRtas(tools = lastReading().tools): Promise<Unlinked[]> {
  const waiting = await waitingForReplacement();
  const rtas = await db.rtaDefinition.findMany({
    where: { stockingStatus: { not: "RETIRED" }, cuttingData: { some: { removedAt: null } } },
    select: { id: true, rtaNumber: true, name: true, fusionGuid: true, residentToolNumber: true },
    orderBy: { rtaNumber: "asc" },
  });
  return rtas.flatMap((r): Unlinked[] => {
    if (isProbeRta(r)) return [];
    const tool = r.fusionGuid === null ? undefined : tools.get(r.fusionGuid);
    const why = !tool ? "not-in-fusion" : tool.twice ? "twice" : r.rtaNumber !== null && waiting.has(r.rtaNumber) ? "replace-first" : null;
    return why ? [{ rtaId: r.id, rtaNumber: r.rtaNumber, rtaName: r.name, why }] : [];
  });
}

/** What's waiting on an RTA's feeds and speeds, for the RTA list. */
export type FeedFlags = { send: boolean; followed: boolean; noMaterial: boolean; missing: Material[]; review: boolean };
export async function feedFlags(): Promise<Map<string, FeedFlags>> {
  const out = new Map<string, FeedFlags>();
  const flag = (rtaId: string, f: Partial<FeedFlags>) => out.set(rtaId, { send: false, followed: false, noMaterial: false, missing: [], review: false, ...out.get(rtaId), ...f });
  const inUse = await db.rtaDefinition.findMany({
    where: { stockingStatus: { not: "RETIRED" } },
    select: { id: true, name: true, materials: true, cuttingData: { where: { removedAt: null }, select: { material: true, removedAt: true, notes: true } } },
  });
  for (const r of inUse) {
    const noMaterial = !cutsNothing(r.name) && r.cuttingData.some((l) => l.material === null);
    const missing = withoutFeeds(r);
    const review = r.cuttingData.some((l) => reviewOf(l.notes) !== null);
    if (noMaterial || missing.length > 0 || review) flag(r.id, { noMaterial, missing, review });
  }
  try {
    const { pending, followed } = await feedsOverview();
    for (const c of pending) flag(c.rtaId, { send: true });
    for (const f of followed) flag(f.rtaId, { followed: true });
  } catch (e) {
    // The list is for finding tools: it doesn't fail over this.
    console.error("feeds and speeds: Fusion's last reading can't be used", e);
  }
  return out;
}

/** Stands for changes exactly as they were shown, so what's sent is what was looked at. */
export const changesKey = (changes: { line: { id: string }; change: Change }[]): string =>
  createHash("sha256")
    .update(JSON.stringify(changes.map((c) => [c.line.id, c.change])))
    .digest("hex");
