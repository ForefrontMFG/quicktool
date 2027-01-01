import { sameLength } from "@/lib/changeover/length";
import { sameShape, toolShape } from "@/lib/changeover/prepare";
import type { JobToolInSlot, SlotState } from "@/lib/changeover/types";

// Which job tool was loaded at a tool number for a document whose changeover was
// cancelled and checked again. Pure.
//
// Three things say a job tool is in: the control showed it going in while one of this
// document's changeovers was being loaded; it was touched off, not released by hand since,
// and its length fits only this tool (`recognize`); or the person says so. Otherwise it
// could be another job's, and the panel asks.

/** How these lines' notes start; the panel, the plan's page and the label go by them. */
export const ALREADY_IN = "Already in as";
export const ALREADY_DONE = "Already in and touched off as";
/** On a job tool's line when the changeover started while the machine wasn't being read. */
export const STARTED_UNREAD = "Started while the machine couldn't be read";
/** A note of its own on a job tool's line: the person ticked it under "Already in the machine?". */
export const CONFIRMED = "You confirmed it's in the machine.";
/** The same for "It isn't", on that tool's line in the next check. */
export const deniedNote = (toolNumber: number) => `You said the tool in T${toolNumber} isn't this one.`;

/** How the notes start that say why the app takes a tool for this job's. */
export const RECOGNIZED = "Recognized by its number and length";
export const TOUCHED_OFF_LATER = "It was loaded for this job's last changeover and touched off after that";

/**
 * How far a touched-off tool may measure from Fusion's length. The same room below as the
 * programs give. A tool nobody loaded for this job gets less above:
 * 20 of the 26 library tools in the machine were within 1.5 mm, and 1 in 20 others would be
 * too. One that was loaded for it gets what the programs allow.
 */
const UNDER_MM = 0.25;
export const RECOGNIZE_OVER_MM = 1.5;
export const LOADED_OVER_MM = 5;
const fits = (onControlMm: number, fusionMm: number | null, overMm: number): boolean =>
  fusionMm !== null && onControlMm - fusionMm >= -UNDER_MM - 1e-6 && onControlMm - fusionMm <= overMm + 1e-6;

/** A job tool's line in a changeover of this document that was started, then cancelled. */
export type StartedJobLine = { loadingAt: Date; closedAt: Date | null; fusionGuid: string; toolJson: unknown; notes: string[]; fusionLengthMm?: number | null };

/** A document tool, with Fusion's length for the assembly. */
export type JobTool = { fusionGuid: string; toolJson: unknown; fusionLengthMm: number | null };
/** A job tool from an earlier Check that could be the one at this number. */
export type Rival = JobTool & {
  checkedAt: Date;
  /** From this document. */
  own: boolean;
  /** A changeover that can have put the tool there was started with it. */
  loaded: boolean;
  /** Its length on the control, when that Check or changeover had it as touched off. */
  measuredMm: number | null;
};
/** `checked`: touched off at the control's length and not released by hand since; null = the reader can't say. */
export type SlotFacts = {
  checked: boolean | null;
  rivals: Rival[];
  /** A library tool had the number since something last went in there, so it can still be that one. */
  guest: boolean;
};
const NOTHING_KNOWN: SlotFacts = { checked: null, rivals: [], guest: false };
/** What happened at one tool number, newest first. A started changeover logs its ASSIGN at its loadingAt. */
export type JobSlotEvent = { type: string; createdAt: Date; lengthMm: number | null };

const FRESH_MS = 2 * 60_000;
/** The machine is being read right now: the last read worked, within 2 minutes. */
export const isBeingRead = (m: { lastGoodPollAt: Date | null; lastPollError: string | null }, now: Date): boolean =>
  m.lastPollError === null && m.lastGoodPollAt !== null && now.getTime() - m.lastGoodPollAt.getTime() < FRESH_MS;

/** Two copies of one document tool that are the same at the machine. */
export const sameJobTool = (a: { fusionGuid: string; toolJson: unknown }, b: { fusionGuid: string; toolJson: unknown }): boolean =>
  a.fusionGuid === b.fusionGuid && !!a.toolJson && !!b.toolJson && sameShape(toolShape(a.toolJson), toolShape(b.toolJson));

/** The same tool at the machine, also as another document's copy. */
const sameAtMachine = (a: { toolJson: unknown }, b: { toolJson: unknown }): boolean => !!a.toolJson && !!b.toolJson && sameShape(toolShape(a.toolJson), toolShape(b.toolJson));

/**
 * This document's tool from before its stickout or holder was corrected: still the same cutter.
 * Fusion keeps the guid when a tool is edited into another one, so everything else has to match.
 */
function sameCutter(a: { fusionGuid: string; toolJson: unknown }, b: { fusionGuid: string; toolJson: unknown }): boolean {
  const cutter = (toolJson: unknown) => {
    const shape = toolShape(toolJson);
    return { ...shape, holder: null, geometry: { ...(shape.geometry as object), LB: null, assemblyGaugeLength: null, "maximum-length-below-holder": null } };
  };
  return a.fusionGuid === b.fusionGuid && !!a.toolJson && !!b.toolJson && sameShape(cutter(a.toolJson), cutter(b.toolJson));
}

/** Another tool that an earlier Check had at this number would measure this long too, or did. Not knowing counts as yes. */
const couldBeAnother = (tool: { fusionGuid: string; toolJson: unknown }, lengthMm: number, rivals: Rival[]): boolean =>
  rivals.some(
    (r) =>
      !sameAtMachine(r, tool) &&
      !(r.own && sameCutter(r, tool)) &&
      (r.fusionLengthMm === null || (r.measuredMm !== null && sameLength(r.measuredMm, lengthMm)) || fits(lengthMm, r.fusionLengthMm, r.loaded ? LOADED_OVER_MM : RECOGNIZE_OVER_MM)),
  );

/** `beingRead`: a length on the control only counts while the machine is being read. */
export function jobToolInSlot(
  lines: StartedJobLine[],
  events: JobSlotEvent[],
  control: SlotState["control"],
  beingRead: boolean,
  { checked, rivals }: SlotFacts = NOTHING_KNOWN,
): JobToolInSlot | null {
  const startedAt = new Map(lines.map((l) => [l.loadingAt.getTime(), l]));
  const assigns = events.filter((e) => e.type === "ASSIGN");
  const last = assigns[0] && startedAt.get(assigns[0].createdAt.getTime());
  if (!last) return null;

  // Back through the starts that had this same tool at this number, with nothing else in between.
  const run: StartedJobLine[] = [];
  for (const a of assigns) {
    const l = startedAt.get(a.createdAt.getTime());
    if (!l || (l !== last && !sameJobTool(l, last))) break;
    run.push(l);
  }
  const since = run.at(-1)!.loadingAt;
  const whileLoading = (e: JobSlotEvent) =>
    run.some((l) => l.closedAt !== null && e.createdAt >= l.loadingAt && e.createdAt <= l.closedAt && !l.notes.some((n) => n.startsWith(STARTED_UNREAD)));

  const sinceStart = events.filter((e) => e.createdAt >= since);
  // The newest of each: if that one came at another time, an earlier one says nothing any more.
  const wentIn = sinceStart.find((e) => e.type === "POCKET_IN");
  const measured = sinceStart.find((e) => e.type === "MEASURED");
  const evidence = wentIn ?? measured;
  const inMachine = control?.pocket != null && !!evidence && whileLoading(evidence);
  const sinceIn = !!measured && (!wentIn || measured.createdAt >= wentIn.createdAt);
  // Touched off once the changeover was over: still its own, when nobody has released it since and
  // no other job checked from then on has a tool here that would measure this long.
  const later = !!sinceIn && !whileLoading(measured!);
  const stillIts = () =>
    checked === true && fits(control!.lengthMm, last.fusionLengthMm ?? null, LOADED_OVER_MM) && !couldBeAnother(last, control!.lengthMm, rivals.filter((r) => r.checkedAt > last.loadingAt));
  const lengthMm =
    inMachine && beingRead && sinceIn && checked !== false && measured!.lengthMm !== null && control!.lengthMm > 0 && sameLength(control!.lengthMm, measured!.lengthMm) && (!later || stillIts())
      ? control!.lengthMm
      : null;
  return {
    fusionGuid: last.fusionGuid,
    toolJson: last.toolJson,
    startedAt: last.loadingAt,
    inMachine,
    lengthMm,
    lengthChanged: inMachine && later && lengthMm === null,
    ...(later && lengthMm !== null && { touchedOffLater: true }),
    ...(inMachine && sinceIn && checked === false && { released: true }),
  };
}

/** Tn can hold a job tool the app doesn't know: it's in the changer with a length, and no library tool or open changeover has the number. */
export const canBeJobTool = (s: Pick<SlotState, "kind" | "occupant" | "heldByOpenPlan" | "control">): boolean =>
  s.kind === "FLEX" && !s.occupant && !s.heldByOpenPlan && !!s.control && s.control.pocket !== null && s.control.lengthMm > 0;

/** A job tool the person said is in the machine: the check they said it on (its tool and time) and the length. */
export type ConfirmedLine = { createdAt: Date; fusionGuid: string; toolJson: unknown; lengthMm: number | null };
/**
 * The last thing the person said about a tool number, on any document. `here`: yes, for a tool
 * of this document. `own`: said on this document. `no`: it was "It isn't".
 */
export type Answer = ConfirmedLine & { here: boolean; own: boolean; no: boolean };

type At = Pick<SlotState, "kind" | "occupant" | "heldByOpenPlan" | "control">;

/** What the person confirmed stays so until the control shows anything else happening at that number. */
export function stillConfirmed(line: ConfirmedLine, starts: StartedJobLine[], events: JobSlotEvent[], slot: At): boolean {
  if (!canBeJobTool(slot) || line.lengthMm === null || !sameLength(slot.control!.lengthMm, line.lengthMm)) return false;
  const own = (e: JobSlotEvent) => e.type === "ASSIGN" && starts.some((l) => l.loadingAt.getTime() === e.createdAt.getTime() && sameJobTool(l, line));
  return events.every((e) => e.createdAt < line.createdAt || own(e));
}

/**
 * This document's tool for the number (`tool`), taken for the one in the machine without anyone
 * saying so: touched off, not released by hand since, as long as Fusion says, and no tool from
 * another Check, or that this document had there before, would be too.
 */
export function recognize(slot: At, tool: JobTool | null, { checked, rivals, guest }: SlotFacts, beingRead: boolean, now: Date): JobToolInSlot | null {
  if (!tool?.toolJson || !beingRead || checked !== true || guest || !canBeJobTool(slot)) return null;
  const lengthMm = slot.control!.lengthMm;
  if (!fits(lengthMm, tool.fusionLengthMm, RECOGNIZE_OVER_MM) || couldBeAnother(tool, lengthMm, rivals)) return null;
  return { fusionGuid: tool.fusionGuid, toolJson: tool.toolJson, startedAt: now, inMachine: true, lengthMm, lengthChanged: false, recognizedOverMm: lengthMm - tool.fusionLengthMm! };
}

/**
 * The job tool in a slot, with what the person says about it. `events` are the slot's since
 * the answer (or the draft they're looking at), newest first. What they say wins over the
 * control's log up to then, and only the newest answer counts. `tool` is the document's tool
 * with this number, when it has just one; `noAt` is when they last said "It isn't" on this document.
 */
export function jobToolSaid(
  slot: At & Pick<SlotState, "jobTool">,
  say: { now: ConfirmedLine | null; denied: boolean; before: Answer | null; starts: StartedJobLine[]; events: JobSlotEvent[]; tool?: JobTool | null; noAt?: Date | null },
  beingRead: boolean,
  facts: SlotFacts = NOTHING_KNOWN,
  at: Date = new Date(),
): JobToolInSlot | null {
  if (say.denied) return null;
  const confirmed = (l: ConfirmedLine): JobToolInSlot => ({
    fusionGuid: l.fusionGuid,
    toolJson: l.toolJson,
    startedAt: l.createdAt,
    inMachine: true,
    lengthMm: beingRead ? slot.control!.lengthMm : null,
    lengthChanged: false,
    confirmed: true,
  });
  if (say.now && beingRead && stillConfirmed(say.now, [], say.events, slot)) return confirmed(say.now);
  const { before } = say;
  if (before?.here && stillConfirmed(before, say.starts, say.events, slot)) return confirmed(before);
  // After an answer they knew better than the log did then: only a changeover started since, and what it shows, counts.
  const logged =
    !before || (before.here && slot.jobTool && sameJobTool(before, slot.jobTool))
      ? (slot.jobTool ?? null)
      : jobToolInSlot(say.starts, say.events.filter((e) => e.createdAt >= before.createdAt), slot.control, beingRead, facts);
  if (logged?.inMachine) return logged;
  const tool = say.tool ?? null;
  return (tool && !ruledOut(tool, slot, say) ? recognize(slot, tool, facts, beingRead, at) : null) ?? logged;
}

/**
 * They said on this document that it isn't this one, and no tool went in or was touched off since,
 * whatever was said on another document meanwhile; or it's another document's, and it still is.
 */
function ruledOut(tool: JobTool, slot: At, { before, noAt, events }: { before: Answer | null; noAt?: Date | null; events: JobSlotEvent[] }): boolean {
  if (noAt && !events.some((e) => e.createdAt >= noAt && (e.type === "POCKET_IN" || e.type === "MEASURED"))) return true;
  return !!before && !before.no && !before.own && !sameAtMachine(before, tool) && stillConfirmed(before, [], events, slot);
}

/** At Start: what Check said about a loaded job tool isn't so any more, so Check has to look again. */
export function movedSinceCheck(
  doneLengthMm: number | null,
  control: { pocket: string | null; lengthMm: number } | null,
  wentInSinceCheck: boolean,
): boolean {
  if (wentInSinceCheck || !control || control.pocket === null) return true;
  return doneLengthMm !== null && !sameLength(control.lengthMm, doneLengthMm);
}
