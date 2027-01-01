import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import {
  canBeJobTool,
  CONFIRMED,
  deniedNote,
  isBeingRead,
  jobToolInSlot,
  jobToolSaid,
  movedSinceCheck,
  RECOGNIZED,
  sameJobTool,
  STARTED_UNREAD,
  TOUCHED_OFF_LATER,
  type Answer,
  type ConfirmedLine,
  type JobSlotEvent,
  type Rival,
  type SlotFacts,
  type StartedJobLine,
} from "@/lib/changeover/job-tools";
import { planChangeover } from "@/lib/changeover/plan";
import { IN_BY_HAND } from "@/lib/changeover/program-measures";
import type { AlreadyIn, DocumentTool, LibraryRta, MachineConfig, NotIn, PlanLine, SlotState } from "@/lib/changeover/types";
import { sameLength } from "@/lib/changeover/length";
import { parseHolderGeometry } from "@/lib/geometry";
import { fusionLengthMm } from "@/lib/fusion/document-tool";
import type { MachineChange } from "@/lib/machine/diff";
import { checkedSince, readReader, type AtRead } from "@/lib/changeover/checked";
import { staleLines, staleMessage, toStaleBuild } from "@/lib/changeover/stale";
import { lineOutcome } from "@/lib/changeover/verify";
import { largeInChanger } from "@/lib/machine/large";
import { parsePocket, type ToolTableRow } from "@/lib/machine-connections/types";

// Changeover plans in the database.
// DRAFT holds its flex slots; Start loading moves guests into them (the
// numbers are final from here); the poller marks
// lines done as the control shows them, and the plan VERIFIED when all are;
// Close ends it (DONE) and frees its flex slots for later jobs.

const n = (d: { toNumber(): number } | null | undefined): number | null => (d ? d.toNumber() : null);
const OPEN_STATUSES = ["DRAFT", "LOADING", "VERIFIED"] as const;

type Tx = Prisma.TransactionClient;

type JobHistory = Map<number, { lines: StartedJobLine[]; events: JobSlotEvent[] }>;
/** The job tool slots without a library tool, and what this document's changeovers had there. */
type JobSlots = { slots: { id: string; toolNumber: number }[]; history: JobHistory };
type Say = { tools: DocumentTool[]; alreadyIn: AlreadyIn[]; notIn: NotIn[] };

export async function loadPlannerInputs(
  tx: Tx,
  machineId: string,
  documentId: string | null = null,
  say: Say = { tools: [], alreadyIn: [], notIn: [] },
): Promise<{ rtas: LibraryRta[]; slots: SlotState[]; machine: MachineConfig }> {
  const machine = await tx.machine.findUniqueOrThrow({ where: { id: machineId } });
  const [defs, slots, readings, openLines] = await Promise.all([
    tx.rtaDefinition.findMany({
      include: {
        cutter: { select: { id: true, kind: true, manufacturer: true, partNumber: true, geometry: true } },
        holder: { select: { description: true, geometry: true } },
        builds: { where: { status: "BUILT" } },
        supersededBy: { select: { rtaNumber: true } },
      },
    }),
    tx.toolSlot.findMany({
      where: { machineId },
      include: {
        rtaBuild: { select: { id: true, rtaDefinitionId: true, needsTouchOff: true, builtAt: true, rtaDefinition: { select: { stockingStatus: true } } } },
        assignedForPlan: { select: { status: true } },
      },
    }),
    tx.machineReading.findMany({ where: { machineId } }),
    // Any open plan with a line at a tool number holds it, whether or not it was
    // able to take the slot's assignment.
    tx.changeoverLine.findMany({
      where: { toolNumber: { not: null }, plan: { machineId, status: { in: [...OPEN_STATUSES] } } },
      select: { toolNumber: true },
    }),
  ]);
  const reading = new Map(readings.map((r) => [r.toolNumber, r]));
  const lineTools = new Set(openLines.map((l) => l.toolNumber));
  const jobSlots = slots.filter((s) => s.kind === "FLEX" && !s.rtaBuildId);
  const history = documentId === null ? null : await jobToolHistory(tx, machineId, documentId, jobSlots);
  const beingRead = isBeingRead(machine, new Date());
  const checked = checkedTools(readings);
  const large = await largeInChanger(machineId, tx);
  const wentIn = await wentInSinceBuilt(tx, slots.filter((s) => reading.get(s.toolNumber)?.pocket != null));
  const facts = history === null ? new Map<number, SlotFacts>() : await slotFacts(tx, machineId, documentId!, jobSlots, readings);
  const result = {
    machine: {
      pocketCount: machine.pocketCount,
      flexFirst: machine.flexFirst,
      flexLast: machine.flexLast,
      programMeasuresUpToMm: machine.programMeasuresUpToMm.toNumber(),
      lengthMatchTolMm: machine.lengthMatchTolMm.toNumber(),
    },
    rtas: defs.map((d) => {
      const b = d.builds[0];
      const dia = (d.cutter.geometry as { diameterMm?: number | null }).diameterMm ?? null;
      return {
        id: d.id,
        rtaNumber: d.rtaNumber,
        name: d.name,
        stockingStatus: d.stockingStatus,
        residentToolNumber: d.residentToolNumber,
        fusionGuid: d.fusionGuid,
        formerFusionGuid: d.formerFusionGuid,
        manufacturer: d.cutter.manufacturer,
        partNumber: d.cutter.partNumber,
        bodyId: d.cutter.kind === "BODY" ? d.cutter.id : null,
        cutterDiameterMm: dia,
        stickoutMm: d.stickoutMm.toNumber(),
        holderDescription: d.holder.description,
        holderShape: parseHolderGeometry(d.holder.geometry),
        touchOff: d.touchOff,
        changerSize: d.changerSize,
        supersededByRtaNumber: d.supersededBy?.rtaNumber ?? null,
        build: b
          ? {
              id: b.id,
              buildSeq: b.buildSeq,
              trusted: b.lengthTrusted,
              needsTouchOff: b.needsTouchOff,
              lengthMm: n(b.measuredLengthMm),
              lengthWearMm: b.lengthWearMm.toNumber(),
              diameterWearMm: b.diameterWearMm.toNumber(),
            }
          : null,
      };
    }),
    slots: slots.map((s) => {
      const r = reading.get(s.toolNumber);
      const control = r
        ? {
            lengthMm: n(r.lengthMm) ?? 0,
            lengthWearMm: n(r.lengthWearMm) ?? 0,
            diameterWearMm: n(r.diameterWearMm) ?? 0,
            pocket: r.pocket === "SPINDLE" ? ("SPINDLE" as const) : parsePocket(r.pocket ?? "-101"),
          }
        : null;
      const past = history?.get(s.toolNumber);
      return {
        toolNumber: s.toolNumber,
        kind: s.kind,
        occupant: s.rtaBuild
          ? { buildId: s.rtaBuild.id, rtaId: s.rtaBuild.rtaDefinitionId, jobTemp: s.rtaBuild.rtaDefinition.stockingStatus === "JOB_TEMP" }
          : null,
        heldByOpenPlan:
          (!!s.assignedForPlan && (OPEN_STATUSES as readonly string[]).includes(s.assignedForPlan.status)) || lineTools.has(s.toolNumber),
        assignedAt: s.assignedAt,
        control,
        largeIn: large.has(s.toolNumber),
        checked: checked(s.toolNumber),
        wentInSinceBuilt: wentIn.has(s.id),
        jobTool: past ? jobToolInSlot(past.lines, past.events, control, beingRead, facts.get(s.toolNumber)) : null,
      };
    }),
  };
  return history === null ? result : { ...result, slots: await withAnswers(tx, machineId, documentId!, result.slots, { slots: jobSlots, history }, say, beingRead, facts) };
}

/**
 * Job tools the person says are in the machine, or aren't, put on the slots: what they say
 * now, else the last thing they said about that number.
 */
async function withAnswers(tx: Tx, machineId: string, documentId: string, slots: SlotState[], jobs: JobSlots, say: Say, beingRead: boolean, facts: Map<number, SlotFacts>): Promise<SlotState[]> {
  const numbers = jobs.slots.map((s) => s.toolNumber);
  const select = { id: true, toolNumber: true, documentToolNumber: true, fusionGuid: true, toolJson: true, notes: true, disposition: true, controlLengthMm: true, plan: { select: { createdAt: true, documentId: true } } } as const;
  const [answers, asked] = await Promise.all([
    tx.changeoverLine.findMany({
      where: { notes: { hasSome: [CONFIRMED, ...numbers.map(deniedNote)] }, plan: { machineId } },
      select,
      orderBy: { plan: { createdAt: "desc" } },
      take: 300,
    }),
    tx.changeoverLine.findMany({ where: { id: { in: say.alreadyIn.map((a) => a.lineId) }, plan: { machineId, documentId, status: { in: ["DRAFT", "CANCELLED"] } } }, select }),
  ]);
  const told = jobs.slots.map(({ id, toolNumber }) => {
    const denied = answers.find((l) => l.notes.includes(deniedNote(toolNumber)));
    const yes = answers.find((l) => l.toolNumber === toolNumber && l.notes.includes(CONFIRMED));
    const last = denied && (!yes || denied.plan.createdAt >= yes.plan.createdAt) ? denied : yes;
    const before: Answer | null = last
      ? { createdAt: last.plan.createdAt, fusionGuid: last.fusionGuid, toolJson: last.toolJson, lengthMm: n(last.controlLengthMm), here: last === yes && last.plan.documentId === documentId && last.disposition === null, own: last.plan.documentId === documentId, no: last !== yes }
      : null;
    // "It isn't" on this document stands by itself: an answer on another one says nothing about this tool.
    const own = (l: (typeof answers)[number]) => l.plan.documentId === documentId;
    const ownNo = answers.find((l) => own(l) && l.notes.includes(deniedNote(toolNumber)));
    const ownYes = answers.find((l) => own(l) && l.toolNumber === toolNumber && l.notes.includes(CONFIRMED));
    const noAt = ownNo && (!ownYes || ownNo.plan.createdAt >= ownYes.plan.createdAt) ? ownNo.plan.createdAt : null;
    // Only for the very tool, and the length, they were looking at.
    const tick = say.alreadyIn.find((a) => a.toolNumber === toolNumber);
    const line = tick && asked.find((l) => l.id === tick.lineId && l.documentToolNumber === toolNumber);
    const tools = say.tools.filter((t) => t.toolNumber === toolNumber);
    const same = !!line && tools.length === 1 && sameJobTool(line, { fusionGuid: tools[0].guid, toolJson: tools[0].source });
    const now: ConfirmedLine | null = same ? { createdAt: line.plan.createdAt, fusionGuid: line.fusionGuid, toolJson: line.toolJson, lengthMm: tick!.lengthMm } : null;
    const tool = tools.length === 1 ? { fusionGuid: tools[0].guid, toolJson: tools[0].source, fusionLengthMm: fusionLengthMm(tools[0].source) } : null;
    return { id, toolNumber, now, before, denied: say.notIn.some((x) => x.toolNumber === toolNumber), tool, noAt };
  });
  const since = told.flatMap((t) => [t.now?.createdAt, t.before?.createdAt, t.noAt]).flatMap((x) => (x ? [x.getTime()] : []));
  const events =
    since.length === 0
      ? []
      : await tx.slotEvent.findMany({
          where: {
            slotId: { in: told.filter((t) => t.now || t.before || t.noAt).map((t) => t.id) },
            type: { in: ["ASSIGN", "POCKET_IN", "POCKET_OUT", "MEASURED", "OFFSET_CLEARED"] },
            createdAt: { gte: new Date(Math.min(...since)) },
          },
          select: { slotId: true, type: true, createdAt: true, lengthMm: true },
          orderBy: { createdAt: "desc" },
        });
  return slots.map((s) => {
    const t = told.find((x) => x.toolNumber === s.toolNumber);
    if (!t) return s;
    const own = events.filter((e) => e.slotId === t.id).map((e) => ({ type: e.type, createdAt: e.createdAt, lengthMm: n(e.lengthMm) }));
    return { ...s, jobTool: jobToolSaid(s, { ...t, starts: jobs.history.get(s.toolNumber)?.lines ?? [], events: own }, beingRead, facts.get(s.toolNumber)) };
  });
}

const spindleAt = (readings: { toolNumber: number; pocket: string | null; readAt: Date }[]): AtRead | null =>
  readings[0] ? { spindleTool: readings.find((r) => r.pocket === "SPINDLE")?.toolNumber ?? 0, readAt: readings[0].readAt } : null;

/** The slots a tool went into after their build was made in the app and given that number, of those still waiting for its first touch-off. */
async function wentInSinceBuilt(tx: Tx, slots: { id: string; assignedAt: Date | null; rtaBuild: { needsTouchOff: boolean; builtAt: Date } | null }[]): Promise<Set<string>> {
  const waiting = slots.filter((s) => s.rtaBuild?.needsTouchOff);
  if (waiting.length === 0) return new Set();
  const events = await tx.slotEvent.findMany({ where: { slotId: { in: waiting.map((s) => s.id) }, type: "POCKET_IN" }, select: { slotId: true, createdAt: true } });
  // Moved to this number since it was built, the tool in there can be the one that had the number before.
  const since = (s: (typeof waiting)[number]) => Math.max(s.rtaBuild!.builtAt.getTime(), s.assignedAt?.getTime() ?? 0);
  return new Set(waiting.filter((s) => events.some((e) => e.slotId === s.id && e.createdAt.getTime() >= since(s))).map((s) => s.id));
}

/** What the tool reader says per tool: touched off at the control's length and not released by hand since? */
function checkedTools(readings: { toolNumber: number; pocket: string | null; lengthMm: { toNumber(): number } | null; readAt: Date }[]): (toolNumber: number) => boolean | null {
  const reader = readReader();
  const at = spindleAt(readings);
  return (toolNumber) => {
    const r = readings.find((x) => x.toolNumber === toolNumber);
    return r ? checkedSince(reader, at, toolNumber, n(r.lengthMm) ?? 0) : null;
  };
}

/** A tool checked this long before one went in could be it: people check first, then load. */
const CHECKED_BEFORE_MS = 14 * 24 * 3600_000;

/** Per flex slot without a library tool: what the tool reader says, and which other job tools could be there. */
async function slotFacts(
  tx: Tx,
  machineId: string,
  documentId: string,
  slots: { id: string; toolNumber: number }[],
  readings: { toolNumber: number; pocket: string | null; lengthMm: { toNumber(): number } | null; readAt: Date }[],
): Promise<Map<number, SlotFacts>> {
  const reader = readReader();
  const at = spindleAt(readings);
  const facts = new Map<number, SlotFacts>();
  for (const { toolNumber } of slots) {
    const r = readings.find((x) => x.toolNumber === toolNumber);
    facts.set(toolNumber, { checked: r ? checkedSince(reader, at, toolNumber, n(r.lengthMm) ?? 0) : null, rivals: [], guest: false });
  }
  // Rivals only matter where the app could take a tool for this job's.
  const numbers = slots.filter((s) => facts.get(s.toolNumber)!.checked);
  if (numbers.length === 0) return facts;
  const events = await tx.slotEvent.findMany({
    where: { slotId: { in: numbers.map((s) => s.id) } },
    select: { slotId: true, type: true, createdAt: true, rtaBuildId: true },
    orderBy: { createdAt: "desc" },
  });
  const asked = { in: numbers.map((s) => s.toolNumber) };
  const lines = await tx.changeoverLine.findMany({
    where: { action: "JOB_BUILD", OR: [{ documentToolNumber: asked }, { toolNumber: asked }], plan: { machineId } },
    select: { toolNumber: true, documentToolNumber: true, fusionGuid: true, toolJson: true, controlLengthMm: true, plan: { select: { createdAt: true, loadingAt: true, preparedAt: true, documentId: true } } },
    orderBy: { plan: { createdAt: "desc" } },
  });
  for (const { id, toolNumber } of numbers) {
    const own = events.filter((e) => e.slotId === id);
    const wentIn = own.find((e) => e.type === "POCKET_IN")?.createdAt.getTime() ?? null;
    // Who can have put it there: the last start before it went in, and any since. One that was
    // started and cancelled with nothing loaded doesn't make the one before it untrue.
    const starts = own.filter((e) => e.type === "ASSIGN").map((e) => e.createdAt.getTime());
    const before = wentIn === null ? undefined : starts.find((t) => t <= wentIn);
    const couldHave = new Set(wentIn === null ? starts : starts.filter((t) => t > wentIn || t === before));
    facts.get(toolNumber)!.guest = own.some((e) => e.rtaBuildId !== null && (wentIn === null || e.createdAt.getTime() >= wentIn));
    const onControl = n(readings.find((r) => r.toolNumber === toolNumber)?.lengthMm) ?? 0;
    const rivals = lines.flatMap((l): Rival[] => {
      const { createdAt, loadingAt, preparedAt } = l.plan;
      // The number Check picked only means something once it was written to Fusion or loaded.
      if (l.documentToolNumber !== toolNumber && !(l.toolNumber === toolNumber && (loadingAt || preparedAt))) return [];
      const loaded = l.toolNumber === toolNumber && !!loadingAt && couldHave.has(loadingAt.getTime());
      const measuredMm = l.toolNumber === toolNumber ? n(l.controlLengthMm) : null;
      const measuredSo = measuredMm !== null && sameLength(measuredMm, onControl);
      if (!loaded && !measuredSo && wentIn !== null && createdAt.getTime() < wentIn - CHECKED_BEFORE_MS) return [];
      return [{ fusionGuid: l.fusionGuid, toolJson: l.toolJson, fusionLengthMm: fusionLengthMm(l.toolJson), checkedAt: createdAt, own: l.plan.documentId === documentId, loaded, measuredMm }];
    });
    facts.get(toolNumber)!.rivals = rivals;
  }
  return facts;
}

/**
 * Per flex slot without a library tool: this document's started and cancelled changeovers
 * that had a job tool there, and what happened at that number since the first of them.
 */
async function jobToolHistory(
  tx: Tx,
  machineId: string,
  documentId: string,
  slots: { id: string; toolNumber: number }[],
): Promise<JobHistory> {
  const history: JobHistory = new Map();
  const numberOf = new Map(slots.map((s) => [s.id, s.toolNumber]));
  // A finished job's tools were kept or discarded, so only cancelled ones count.
  const lines = await tx.changeoverLine.findMany({
    where: {
      action: "JOB_BUILD",
      disposition: null,
      toolNumber: { in: [...numberOf.values()] },
      plan: { machineId, documentId, status: "CANCELLED", loadingAt: { not: null } },
    },
    select: { toolNumber: true, fusionGuid: true, toolJson: true, notes: true, plan: { select: { loadingAt: true, closedAt: true } } },
  });
  for (const { toolNumber, fusionGuid, toolJson, notes, plan } of lines) {
    if (toolNumber === null || !plan.loadingAt) continue;
    if (!history.has(toolNumber)) history.set(toolNumber, { lines: [], events: [] });
    history.get(toolNumber)!.lines.push({ loadingAt: plan.loadingAt, closedAt: plan.closedAt, fusionGuid, toolJson, notes, fusionLengthMm: fusionLengthMm(toolJson) });
  }
  if (history.size === 0) return history;
  const first = Math.min(...lines.map((l) => l.plan.loadingAt?.getTime() ?? Infinity));
  const events = await tx.slotEvent.findMany({
    where: {
      slotId: { in: slots.filter((s) => history.has(s.toolNumber)).map((s) => s.id) },
      type: { in: ["ASSIGN", "POCKET_IN", "MEASURED"] },
      createdAt: { gte: new Date(first) },
    },
    select: { slotId: true, type: true, createdAt: true, lengthMm: true },
    orderBy: { createdAt: "desc" },
  });
  for (const e of events) history.get(numberOf.get(e.slotId)!)?.events.push({ type: e.type, createdAt: e.createdAt, lengthMm: n(e.lengthMm) });
  return history;
}

function lineData(planId: string, l: PlanLine): Prisma.ChangeoverLineCreateManyInput {
  return {
    planId,
    rtaDefinitionId: l.rtaId,
    toolNumber: l.toolNumber,
    action: l.action,
    manualTouchOff: l.manualTouchOff,
    fusionGuid: l.tool.guid,
    documentToolNumber: l.tool.toolNumber,
    description: l.tool.description,
    diameterMm: l.tool.diameterMm,
    stickoutMm: l.tool.stickoutMm,
    setups: l.tool.setups,
    needsBuild: l.needsBuild,
    evictsRtaId: l.evicts?.rtaId ?? null,
    notes: l.notes,
    outOfDate: l.outOfDate,
    // A job tool that was touched off before this Check. Start loading looks once more.
    ...(l.doneLengthMm !== null && { status: "DONE" as const, controlLengthMm: l.doneLengthMm, doneAt: new Date() }),
    toolJson: l.tool.source === undefined ? undefined : (l.tool.source as Prisma.InputJsonValue),
  };
}

/** Plan a changeover for the document's tools; the plan holds its flex slots until it's closed. */
export async function createPlan(input: {
  machineId: string;
  title: string;
  documentName: string | null;
  documentId: string | null;
  setups: string[];
  tools: DocumentTool[];
  /** Job tools the person says are in the machine under their document number, and ones where they take that back. */
  alreadyIn?: AlreadyIn[];
  notIn?: NotIn[];
}): Promise<{ id: string }> {
  return db.$transaction(async (tx) => {
    const notIn = input.notIn ?? [];
    const { rtas, slots, machine } = await loadPlannerInputs(tx, input.machineId, input.documentId, { tools: input.tools, alreadyIn: input.alreadyIn ?? [], notIn });
    const result = planChangeover(input.tools, rtas, slots, machine);
    // The note is what a later check goes by.
    for (const x of notIn) {
      const its = result.lines.filter((l) => l.action === "JOB_BUILD" && l.tool.guid === x.fusionGuid);
      (its.find((l) => l.tool.toolNumber === x.toolNumber) ?? its[0])?.notes.push(deniedNote(x.toolNumber));
    }
    const plan = await tx.changeoverPlan.create({
      data: {
        machineId: input.machineId,
        title: input.title,
        status: "DRAFT",
        documentName: input.documentName,
        documentId: input.documentId,
        setups: input.setups,
        errors: result.errors,
        removals: result.removals,
      },
    });
    await tx.changeoverLine.createMany({ data: result.lines.map((l) => lineData(plan.id, l)) });
    const held = result.lines
      .filter((l) => l.toolNumber !== null && l.toolNumber >= machine.flexFirst && l.toolNumber <= machine.flexLast)
      .map((l) => l.toolNumber!);
    if (held.length > 0) {
      // Never take over a slot another open plan holds.
      await tx.toolSlot.updateMany({
        where: {
          machineId: input.machineId,
          toolNumber: { in: held },
          OR: [{ assignedForPlanId: null }, { assignedForPlanId: plan.id }, { assignedForPlan: { status: { in: ["DONE", "CANCELLED"] } } }],
        },
        data: { assignedForPlanId: plan.id },
      });
    }
    return { id: plan.id };
  });
}

export type PlanActionResult = { ok: true } | { ok: false; status: 404 | 409; error: string };

/**
 * Start loading: the numbers are final. Guests take their flex slots (an
 * evicted guest's wear is already on its build: the poller saves wear as it
 * changes) and job-build slots are emptied. READY lines stay open: the plan
 * may be hours old, so the poller's next read says whether they're still in
 * the changer.
 */
export async function startLoading(planId: string): Promise<PlanActionResult> {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const plan = await tx.changeoverPlan.findUnique({
      where: { id: planId },
      include: { lines: { include: { rtaDefinition: { select: { rtaNumber: true } } } } },
    });
    if (!plan) return { ok: false, status: 404, error: "Not found" };
    if (plan.status !== "DRAFT") return { ok: false, status: 409, error: "Only a draft plan can start loading." };
    if (plan.errors.length > 0) return { ok: false, status: 409, error: "Fix the plan's problems first." };
    // The plan was made at Check; an RTA rebuilt, taken apart or measured since
    // makes it wrong. One read, same transaction as the writes below.
    const defIds = plan.lines.map((l) => l.rtaDefinitionId).filter((i): i is string => !!i);
    const builds = defIds.length > 0 ? await tx.rtaBuild.findMany({ where: { rtaDefinitionId: { in: defIds }, status: "BUILT" } }) : [];
    const current = new Map(builds.map((b) => [b.rtaDefinitionId, toStaleBuild(b)]));
    const checked = plan.lines.map((l) => ({
      action: l.action,
      toolNumber: l.toolNumber,
      rtaNumber: l.rtaDefinition?.rtaNumber ?? null,
      needsBuild: l.needsBuild,
      build: (l.rtaDefinitionId && current.get(l.rtaDefinitionId)) || null,
    }));
    // The slots the lines take, read before anything is written.
    const toolNumbers = plan.lines.map((l) => l.toolNumber).filter((t): t is number => t !== null);
    const slotRows =
      toolNumbers.length > 0
        ? await tx.toolSlot.findMany({
            where: { machineId: plan.machineId, toolNumber: { in: toolNumbers } },
            include: { assignedForPlan: { select: { status: true, title: true } } },
          })
        : [];
    const slotAt = new Map(slotRows.map((s) => [s.toolNumber, s]));
    const changed = new Set(staleLines(plan.createdAt, checked));
    // A READY or LOAD_POCKET line is true only while its slot holds that RTA's current build.
    for (const l of checked) {
      if ((l.action === "READY" || l.action === "LOAD_POCKET") && l.toolNumber !== null && l.build && slotAt.get(l.toolNumber)?.rtaBuildId !== l.build.id) {
        changed.add(l);
      }
    }
    const stale = checked.filter((l) => changed.has(l) && l.toolNumber !== null);
    if (stale.length > 0) {
      return { ok: false, status: 409, error: `${staleMessage(stale)} Cancel this plan and run Check again.` };
    }
    // Another open plan holds a flex slot this plan would take a different build into.
    for (const [i, line] of plan.lines.entries()) {
      const slot = line.toolNumber === null ? undefined : slotAt.get(line.toolNumber);
      if (!slot || slot.kind !== "FLEX") continue;
      const buildId = checked[i].build?.id ?? null;
      if (buildId !== null && slot.rtaBuildId === buildId) continue;
      const other = slot.assignedForPlan;
      if (slot.assignedForPlanId && slot.assignedForPlanId !== plan.id && other && (OPEN_STATUSES as readonly string[]).includes(other.status)) {
        return { ok: false, status: 409, error: `T${slot.toolNumber} is held by another open plan (${other.title}). Close or cancel that one first.` };
      }
    }
    const hasJobTools = plan.lines.some((l) => l.action === "JOB_BUILD");
    const beingRead =
      !hasJobTools || isBeingRead(await tx.machine.findUniqueOrThrow({ where: { id: plan.machineId }, select: { lastGoodPollAt: true, lastPollError: true } }), now);
    const problem = await loadedJobToolProblem(tx, plan.machineId, plan.createdAt, beingRead, plan.lines);
    if (problem) return { ok: false, status: 409, error: problem };
    // One guest can't be in two slots: another loading plan already has this RTA at a different tool number.
    const rtaIds = [...new Set(plan.lines.filter((l) => l.toolNumber !== null).map((l) => l.rtaDefinitionId).filter((i): i is string => !!i))];
    if (rtaIds.length > 0) {
      const elsewhere = await tx.changeoverLine.findMany({
        where: {
          rtaDefinitionId: { in: rtaIds },
          toolNumber: { not: null },
          planId: { not: plan.id },
          plan: { status: { in: ["LOADING", "VERIFIED"] } },
        },
        select: { rtaDefinitionId: true, toolNumber: true, plan: { select: { title: true } } },
      });
      for (const line of plan.lines) {
        const other = elsewhere.find((o) => o.rtaDefinitionId === line.rtaDefinitionId && o.toolNumber !== line.toolNumber);
        if (line.toolNumber !== null && other) {
          return {
            ok: false,
            status: 409,
            error: `RTA #${line.rtaDefinition?.rtaNumber ?? "?"} is already in T${other.toolNumber} for another open plan (${other.plan.title}). Close or cancel that one first.`,
          };
        }
      }
    }
    if (!beingRead) {
      // What the poller finds when it's back may have happened before this start: Check won't count it later.
      for (const l of plan.lines.filter((x) => x.action === "JOB_BUILD")) {
        await tx.changeoverLine.update({ where: { id: l.id }, data: { notes: [...l.notes, `${STARTED_UNREAD}.`] } });
      }
    }
    const assigned = new Set<number>();
    for (const line of plan.lines) {
      // Two document tools sharing one assembly: assign its slot once.
      if (line.toolNumber === null || assigned.has(line.toolNumber)) continue;
      assigned.add(line.toolNumber);
      const slot = await tx.toolSlot.findFirst({ where: { machineId: plan.machineId, toolNumber: line.toolNumber } });
      if (!slot || slot.kind !== "FLEX") continue;
      const build = line.rtaDefinitionId
        ? await tx.rtaBuild.findFirst({ where: { rtaDefinitionId: line.rtaDefinitionId, status: "BUILT" } })
        : null;
      if (slot.rtaBuildId && slot.rtaBuildId !== build?.id) {
        await tx.slotEvent.create({ data: { slotId: slot.id, type: "RELEASE", rtaBuildId: slot.rtaBuildId, source: "plan", createdAt: now } });
      }
      // The slot's offset is another tool's, so a guest that goes in needs its own touch-off.
      if (build && slot.rtaBuildId !== build.id) {
        await tx.rtaBuild.update({ where: { id: build.id }, data: { needsTouchOff: true } });
      }
      // A guest that's already somewhere else (another flex slot) leaves it.
      if (build) {
        await tx.toolSlot.updateMany({ where: { rtaBuildId: build.id, machineId: plan.machineId, NOT: { id: slot.id } }, data: { rtaBuildId: null } });
      }
      await tx.toolSlot.update({
        where: { id: slot.id },
        data: { rtaBuildId: build?.id ?? null, assignedAt: now, assignedForPlanId: plan.id },
      });
      await tx.slotEvent.create({ data: { slotId: slot.id, type: "ASSIGN", rtaBuildId: build?.id ?? null, source: "plan", createdAt: now } });
    }
    await tx.changeoverPlan.update({ where: { id: plan.id }, data: { status: "LOADING", loadingAt: now } });
    return { ok: true };
  });
}

type JobLine = { id: string; action: string; needsBuild: boolean; notes: string[]; status: string; toolNumber: number | null; controlLengthMm: { toNumber(): number } | null };

/** Why a plan can't start: a job tool it says is already in isn't as Check saw it, or can't be looked at now. */
async function loadedJobToolProblem(tx: Tx, machineId: string, checkedAt: Date, beingRead: boolean, lines: JobLine[]): Promise<string | null> {
  const loaded = lines.filter((l) => l.action === "JOB_BUILD" && !l.needsBuild && l.toolNumber !== null);
  if (loaded.length === 0) return null;
  const list = (ls: JobLine[]) => [...new Set(ls.map((l) => l.toolNumber!))].sort((a, b) => a - b).map((t) => `T${t}`).join(", ");
  if (!beingRead) {
    return `The machine hasn't been read in the last 2 minutes, so the app can't tell that ${list(loaded)} is still in. Wait for a good read, then start again.`;
  }
  const at = { machineId, toolNumber: { in: loaded.map((l) => l.toolNumber!) } };
  const readings = await tx.machineReading.findMany({ where: { machineId } });
  const reader = readReader();
  // One the person confirmed is theirs to say: the reader may never have seen it touched off.
  const readerSays = (l: JobLine) => {
    const r = readings.find((x) => x.toolNumber === l.toolNumber);
    return r && l.status === "DONE" && !l.notes.includes(CONFIRMED) ? checkedSince(reader, spindleAt(readings), r.toolNumber, n(r.lengthMm) ?? 0) : true;
  };
  const wentIn = await tx.slotEvent.findMany({
    where: { type: "POCKET_IN", createdAt: { gt: checkedAt }, slot: at },
    select: { slot: { select: { toolNumber: true } } },
  });
  const moved = loaded.filter((l) => {
    const r = readings.find((x) => x.toolNumber === l.toolNumber);
    if (readerSays(l) === false) return true;
    return movedSinceCheck(
      l.status === "DONE" ? n(l.controlLengthMm) : null,
      r ? { pocket: r.pocket, lengthMm: n(r.lengthMm) ?? 0 } : null,
      wentIn.some((e) => e.slot.toolNumber === l.toolNumber),
    );
  });
  if (moved.length > 0) return `${list(moved)} changed in the machine since Check. Cancel this plan and run Check again.`;
  // These are in only on the reader's word, so it has to be there to give it.
  const onItsWord = loaded.filter((l) => l.notes.some((x) => x.startsWith(RECOGNIZED) || x.startsWith(TOUCHED_OFF_LATER)) && readerSays(l) === null);
  return onItsWord.length > 0
    ? `The tool reader can't tell right now whether ${list(onItsWord)} was released by hand since Check. Try again in a minute, or cancel this plan and run Check again.`
    : null;
}

export async function closePlan(planId: string, status: "DONE" | "CANCELLED"): Promise<PlanActionResult> {
  const plan = await db.changeoverPlan.findUnique({ where: { id: planId } });
  if (!plan) return { ok: false, status: 404, error: "Not found" };
  if (plan.status === "DONE" || plan.status === "CANCELLED") return { ok: false, status: 409, error: "The plan is already closed." };
  if (status === "DONE") {
    // Every job tool is kept as an RTA or discarded first.
    const open = await db.changeoverLine.findMany({
      where: { planId, action: "JOB_BUILD", disposition: null },
      select: { toolNumber: true, description: true },
    });
    if (open.length > 0) {
      const which = open.map((l) => `T${l.toolNumber ?? "?"} ${l.description}`).join(", ");
      return { ok: false, status: 409, error: `Keep or discard each job tool first: ${which}.` };
    }
  }
  // Guests stay in their slots (their offsets are on the control); the slots
  // are free for the next job once no open plan holds them.
  await db.changeoverPlan.update({ where: { id: planId }, data: { status, closedAt: new Date() } });
  return { ok: true };
}

/**
 * Cancel a plan only while it's a draft: Check again replaces it, and must
 * never take the numbers away from a machine being loaded.
 */
export async function cancelDraft(planId: string): Promise<PlanActionResult> {
  const { count } = await db.changeoverPlan.updateMany({ where: { id: planId, status: "DRAFT" }, data: { status: "CANCELLED", closedAt: new Date() } });
  return count === 1 ? { ok: true } : { ok: false, status: 409, error: "This changeover has started or ended since, so it can't be checked again." };
}

/** Prepare is about to write: until it's checked, the document's numbers aren't known to be the plan's. */
export async function clearPrepared(planId: string): Promise<PlanActionResult> {
  const { count } = await db.changeoverPlan.updateMany({ where: { id: planId, status: { in: [...OPEN_STATUSES] } }, data: { preparedAt: null } });
  return count === 1 ? { ok: true } : { ok: false, status: 409, error: "The plan is closed. Nothing written." };
}

/** Prepare wrote the plan's numbers into the Fusion document. */
export async function markPrepared(planId: string): Promise<PlanActionResult> {
  const plan = await db.changeoverPlan.findUnique({ where: { id: planId } });
  if (!plan) return { ok: false, status: 404, error: "Not found" };
  if (plan.status === "DONE" || plan.status === "CANCELLED") return { ok: false, status: 409, error: "The plan is closed." };
  await db.changeoverPlan.update({ where: { id: planId }, data: { preparedAt: new Date() } });
  return { ok: true };
}

/**
 * Called by the poller after each read (same transaction): mark loading
 * plans' lines done as the control shows them.
 */
export async function verifyLoadingPlans(
  tx: Tx,
  machineId: string,
  tools: ToolTableRow[],
  changes: MachineChange[],
  tolMm: number,
  now: Date,
): Promise<void> {
  const plans = await tx.changeoverPlan.findMany({
    where: { machineId, status: "LOADING" },
    include: { lines: { where: { status: { not: "DONE" } } } },
  });
  if (plans.length === 0) return;
  const row = new Map(tools.map((t) => [t.toolNumber, t]));
  const measured = new Map(changes.filter((c) => c.type === "MEASURED").map((c) => [c.toolNumber, c]));
  // Whether the program will measure a tool, or stop for it, goes by the reader's marks.
  const checked = checkedTools(await tx.machineReading.findMany({ where: { machineId } }));
  const onlyLoaded = (l: { action: string; manualTouchOff: boolean }) => l.action === "BUILD_TOUCH_OFF" && !l.manualTouchOff;
  for (const plan of plans) {
    for (const line of plan.lines) {
      if (line.toolNumber === null) continue;
      const r = row.get(line.toolNumber);
      if (!r) continue;
      const slot = await tx.toolSlot.findFirst({
        where: { machineId, toolNumber: line.toolNumber },
        select: {
          id: true,
          kind: true,
          rtaBuildId: true,
          rtaBuild: { select: { rtaDefinitionId: true, needsTouchOff: true, lengthTrusted: true, measuredLengthMm: true, builtAt: true } },
        },
      });
      // In a flex slot, one that went in before loading started can be the old tool. Built (again)
      // since, the one that went in was the build before.
      const from = slot?.kind === "FLEX" ? plan.loadingAt : plan.createdAt;
      const builtAt = slot?.rtaBuild?.builtAt;
      const since = from && builtAt && builtAt > from ? builtAt : from;
      const wentIn =
        onlyLoaded(line) && !!slot && !!since && (await tx.slotEvent.count({ where: { slotId: slot.id, type: "POCKET_IN", createdAt: { gte: since } } })) > 0;
      const status = lineOutcome(
        {
          rtaDefinitionId: line.rtaDefinitionId,
          action: line.action,
          manualTouchOff: line.manualTouchOff,
        },
        r,
        measured.has(line.toolNumber),
        tolMm,
        {
          build: slot?.rtaBuild ? { ...slot.rtaBuild, measuredLengthMm: n(slot.rtaBuild.measuredLengthMm) } : null,
          wentIn,
          checked: checked(line.toolNumber),
        },
      );
      // Released since Check, or the reader restarted: say why it isn't done.
      if (!status && line.action === "READY" && line.manualTouchOff && r.pocket !== null && checked(line.toolNumber) === false && !line.notes.includes(IN_BY_HAND)) {
        await tx.changeoverLine.update({ where: { id: line.id }, data: { notes: [...line.notes, IN_BY_HAND] } });
      }
      if (!status || status === line.status) continue;
      await tx.changeoverLine.update({
        where: { id: line.id },
        // Loaded, for the program to measure: the control's length isn't this tool's yet.
        data: { status, controlLengthMm: onlyLoaded(line) && !measured.has(line.toolNumber) ? null : r.lengthMm, doneAt: status === "DONE" ? now : null },
      });
    }
    const open = await tx.changeoverLine.count({ where: { planId: plan.id, status: { not: "DONE" } } });
    if (open === 0) await tx.changeoverPlan.update({ where: { id: plan.id }, data: { status: "VERIFIED", verifiedAt: now } });
  }
}

export async function listPlans(machineId: string) {
  return db.changeoverPlan.findMany({
    where: { machineId },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { lines: true } }, lines: { select: { status: true } } },
    take: 50,
  });
}

/** Open plans for a Fusion document, newest first. */
export async function openPlanIds(documentId: string): Promise<string[]> {
  const plans = await db.changeoverPlan.findMany({
    where: { documentId, status: { in: [...OPEN_STATUSES] } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return plans.map((p) => p.id);
}

/** Open plans that may be this document's: same name, made before ids were kept or before it was first saved. */
export async function countOpenPlansWithoutId(documentName: string): Promise<number> {
  return db.changeoverPlan.count({ where: { documentId: null, documentName, status: { in: [...OPEN_STATUSES] } } });
}

/**
 * For a draft's job tools, by tool number: the length on the control where the document's own
 * number has a tool the app doesn't know. The person can say it's this one. `olderLength`: the
 * tool went in after that length was measured. Nothing while the machine isn't being read.
 */
export async function jobToolsMaybeIn(plan: { id: string; machineId: string }, toolNumbers: number[]): Promise<Map<number, { lengthMm: number; olderLength: boolean }>> {
  if (toolNumbers.length === 0) return new Map();
  const at = { machineId: plan.machineId, toolNumber: { in: toolNumbers } };
  const [machine, slots, readings, others, events] = await Promise.all([
    db.machine.findUniqueOrThrow({ where: { id: plan.machineId } }),
    db.toolSlot.findMany({ where: at, include: { assignedForPlan: { select: { id: true, status: true } } } }),
    db.machineReading.findMany({ where: at }),
    db.changeoverLine.findMany({
      where: { toolNumber: { in: toolNumbers }, planId: { not: plan.id }, plan: { machineId: plan.machineId, status: { in: [...OPEN_STATUSES] } } },
      select: { toolNumber: true },
    }),
    db.slotEvent.findMany({
      where: { slot: at, type: { in: ["POCKET_IN", "MEASURED"] } },
      select: { slotId: true, type: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      distinct: ["slotId", "type"],
    }),
  ]);
  const found = new Map<number, { lengthMm: number; olderLength: boolean }>();
  if (!isBeingRead(machine, new Date())) return found;
  for (const s of slots) {
    const r = readings.find((x) => x.toolNumber === s.toolNumber);
    const control = r ? { lengthMm: n(r.lengthMm) ?? 0, lengthWearMm: 0, diameterWearMm: 0, pocket: r.pocket === "SPINDLE" ? ("SPINDLE" as const) : parsePocket(r.pocket ?? "-101") } : null;
    const other = s.assignedForPlan;
    const heldByOpenPlan = others.some((o) => o.toolNumber === s.toolNumber) || (!!other && other.id !== plan.id && (OPEN_STATUSES as readonly string[]).includes(other.status));
    const occupant = s.rtaBuildId ? { buildId: s.rtaBuildId, rtaId: "", jobTemp: false } : null;
    if (!canBeJobTool({ kind: s.kind, occupant, heldByOpenPlan, control })) continue;
    const last = (type: string) => events.find((e) => e.slotId === s.id && e.type === type)?.createdAt.getTime() ?? 0;
    found.set(s.toolNumber, { lengthMm: control!.lengthMm, olderLength: last("POCKET_IN") > last("MEASURED") });
  }
  return found;
}

export async function getPlan(planId: string) {
  return db.changeoverPlan.findUnique({
    where: { id: planId },
    include: {
      machine: { select: { name: true, pocketCount: true, lastGoodPollAt: true, lastPollError: true } },
      lines: {
        orderBy: [{ toolNumber: "asc" }],
        include: {
          rtaDefinition: {
            select: {
              id: true,
              rtaNumber: true,
              name: true,
              stockingStatus: true,
              changerSize: true,
              extensions: { select: { stickoutMm: true } },
              inserts: { select: { seat: true, insert: { select: { cuttingToolNumber: true, description: true } } }, orderBy: { seat: "asc" } },
            },
          },
        },
      },
    },
  });
}
