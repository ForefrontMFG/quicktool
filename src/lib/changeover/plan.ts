import { MACHINE } from "@/lib/config";
import { CHANGER_SIZE_LABEL, NO_ROOM, ROOM_LEFT, startingChangerSize, toolsBeside } from "@/lib/changer-size";
import { ALREADY_DONE, ALREADY_IN, CONFIRMED, RECOGNIZED, sameJobTool, TOUCHED_OFF_LATER } from "@/lib/changeover/job-tools";
import { sameLength } from "@/lib/changeover/length";
import { IN_AND_MEASURED, IN_BY_HAND, IN_TOUCH_OFF, programMeasures, saysInMachine } from "@/lib/changeover/program-measures";
import { residentSlotNumber } from "@/lib/changeover/slots";
import { isSameHolder } from "@/lib/import/plan-holders";
import { isProbeRta, isProbeType, PROBE_TOOL_NUMBER } from "@/lib/probe";
import { diameterLabel } from "@/lib/naming";
import type { DocumentTool, LibraryRta, MachineConfig, PlanLine, PlanResult, SlotState } from "@/lib/changeover/types";

// The changeover planner. Pure.
//
// 1. Match each document tool to an RTA: Fusion guid first, confirmed on
//    diameter and stickout (copied Fusion tools keep their parent's guid, so a
//    guid alone isn't proof); then manufacturer + part # + the same checks.
//    No match → a job build.
// 2. Residents keep their own slot: in the carousel → READY; offset on the
//    control but on the shelf → LOAD_POCKET; no offset → BUILD_TOUCH_OFF. A
//    build that was put together since its last touch-off, or whose stored
//    length isn't the control's, is never ready.
// 3. Everything else gets a flex slot (T2–T20): reuse the one it's already
//    in, else a free one, else evict the guest unused longest (never a job
//    tool). It's built and/or loaded, and the program measures it or, for the tools
//    it can't (program-measures.ts), it's touched off by hand.
// 4. If the job needs more pockets than are free, suggest what to take out.

const DIA_TOL_MM = 0.01;
const STICKOUT_TOL_MM = 0.05;

const near = (a: number | null, b: number | null, tol: number) => a !== null && b !== null && Math.abs(a - b) <= tol;
const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

type Match = { rta: LibraryRta | null; notes: string[]; outOfDate: string | null };

const mm = (n: number | null) => (n === null ? "?" : `${n.toFixed(2)} mm`);
const UPDATE = "Update it from the library in Fusion, then run Check again.";

const cutterOf = (r: LibraryRta) => [r.manufacturer, r.partNumber ?? "no part #"].join(" ");
const sameCutter = (a: LibraryRta, b: LibraryRta) => norm(a.manufacturer) === norm(b.manufacturer) && norm(a.partNumber) === norm(b.partNumber);

/** The RTA in use now that took a retired one's place, through any in between. */
function replacementOf(retired: LibraryRta, rtas: LibraryRta[]): LibraryRta | null {
  const seen = new Set<string>();
  let at: LibraryRta | undefined = retired;
  while (at && at.stockingStatus === "RETIRED" && !seen.has(at.id)) {
    seen.add(at.id);
    const next: number | null = at.supersededByRtaNumber;
    at = next === null ? undefined : rtas.find((r) => r.rtaNumber === next);
  }
  return at && at.stockingStatus !== "RETIRED" ? at : null;
}

/**
 * An old program's tool whose cutter was replaced since ("Replace cutter"). It
 * never becomes the new one by itself: the program's toolpaths, speeds and feeds
 * are the old cutter's. Null when the retired RTA wasn't replaced by another cutter.
 */
function replacedMessage(retired: LibraryRta, rtas: LibraryRta[]): string | null {
  const now = replacementOf(retired, rtas);
  if (!now || sameCutter(now, retired)) return null;
  const home = residentSlotNumber(now);
  return (
    `This cutter was replaced: RTA #${retired.rtaNumber} (${cutterOf(retired)}) is now RTA #${now.rtaNumber} ${now.name} (${cutterOf(now)})${home === null ? "" : `, in T${home}`}. ` +
    "To use the new one, put the library's tool in this program, check its speeds, feeds and toolpaths, and run Check again. Left as it is, it's a job tool: build the old cutter."
  );
}

/** Only the library's own Fusion tool says which inserts a body needs: with others in it, the part # and stickout are the same. */
function whichInserts(sameBody: LibraryRta[]): string {
  const nums = sameBody.map((r) => `RTA #${r.rtaNumber}`).join(", ");
  return `Same body as ${nums}, but this isn't the library's own tool, so the app can't tell which inserts it needs. ${UPDATE}`;
}

/**
 * Find the RTA a document tool is, or say why it isn't one. A tool pulled
 * from Standard Tools must equal the library's copy: one
 * that matches an RTA's Fusion tool or part # but not its stickout is that
 * RTA, flagged out of date, not a new job tool.
 */
export function matchTool(tool: DocumentTool, rtas: LibraryRta[]): Match {
  const match = findRta(tool, rtas);
  const { rta } = match;
  if (!rta || match.outOfDate || !rta.holderShape || !tool.holder) return match;
  // "Edit" can give an RTA another holder: a program made with the old one was simulated with the wrong shape.
  if (isSameHolder(tool.holder, { ...rta.holderShape, description: rta.holderDescription })) return match;
  return {
    ...match,
    outOfDate: `Not the same holder as the library's RTA #${rta.rtaNumber}: ${holderLabel(tool.holder.description, tool.holder.gaugeLengthMm)} here, ${holderLabel(rta.holderDescription, rta.holderShape.gaugeLengthMm)} in the library. ${UPDATE}`,
  };
}

const holderLabel = (name: string, gaugeLengthMm: number) => `${name} (${gaugeLengthMm.toFixed(1)} mm)`;

function findRta(tool: DocumentTool, rtas: LibraryRta[]): Match {
  const live = rtas.filter((r) => r.stockingStatus !== "RETIRED");
  const diaOk = (r: LibraryRta) => near(r.cutterDiameterMm, tool.geometry.diameterMm, DIA_TOL_MM);
  const stickoutOk = (r: LibraryRta) => near(r.stickoutMm, tool.stickoutMm, STICKOUT_TOL_MM);
  // A copy that kept another tool's guid but carries a different part #
  // isn't that tool (Fusion keeps the guid on copy). With a part # missing, the
  // maker has to agree: the tool may be another cutter in Fusion by now.
  const makerAgrees = (r: LibraryRta) => !tool.vendor || !r.manufacturer || norm(r.manufacturer) === norm(tool.vendor);
  const partAgrees = (r: LibraryRta) => (!tool.productId || !r.partNumber ? makerAgrees(r) : norm(r.partNumber) === norm(tool.productId));
  // A guid that moved to a replacement is on old programs' copies of the old
  // cutter too, so there a missing part # says nothing: it has to be the new one's.
  const guidMoved = rtas.some((r) => r.stockingStatus === "RETIRED" && r.formerFusionGuid === tool.guid);
  const isCutterOf = (r: LibraryRta) => (guidMoved ? !!tool.productId && norm(r.partNumber) === norm(tool.productId) && makerAgrees(r) : partAgrees(r));
  const stale = (r: LibraryRta, how: string) =>
    `Not the same as the library's RTA #${r.rtaNumber} (${how}): stickout ${mm(tool.stickoutMm)} here, ${mm(r.stickoutMm)} in the library. ${UPDATE}`;
  const notes: string[] = [];

  const byGuid = rtas.filter((r) => r.fusionGuid === tool.guid);
  const retired = byGuid.find((r) => r.stockingStatus === "RETIRED");
  if (retired) {
    notes.push(
      `Retired: RTA #${retired.rtaNumber}${retired.supersededByRtaNumber ? ` was replaced by RTA #${retired.supersededByRtaNumber}` : ""}. Switch the document's tool.`,
    );
  }
  const sameTool = byGuid.filter((r) => r.stockingStatus !== "RETIRED" && diaOk(r) && isCutterOf(r));
  const guidHit = sameTool.find(stickoutOk);
  if (guidHit) return { rta: guidHit, notes, outOfDate: null };
  // Its part # was put right (document-tool.ts), but as written it is exactly
  // another RTA: a copy of T60 (part # and shape of T57) set to T57's stickout.
  if (tool.writtenProductId) {
    const written = norm(tool.writtenProductId);
    const asWritten = live.filter((r) => norm(r.partNumber) === written && norm(r.manufacturer) === norm(tool.vendor) && diaOk(r) && stickoutOk(r));
    if (asWritten.some((r) => r.bodyId)) return { rta: null, notes, outOfDate: whichInserts(asWritten) };
    if (asWritten.length === 1) {
      return { rta: asWritten[0], notes: [...notes, "Matched on part # and stickout (the document's tool isn't the library's Fusion tool)."], outOfDate: null };
    }
  }
  if (sameTool.length === 1) return { rta: sameTool[0], notes, outOfDate: stale(sameTool[0], "same Fusion tool") };

  // Exactly one RTA by part # and stickout, which can be one kept from an old program after a replacement.
  const isPart = (r: LibraryRta) => norm(r.partNumber) === norm(tool.productId) && norm(r.manufacturer) === norm(tool.vendor) && diaOk(r);
  const byPart = tool.productId ? live.filter(isPart) : [];
  const exact = byPart.filter(stickoutOk);
  if (byPart.some((r) => r.bodyId)) return { rta: null, notes, outOfDate: whichInserts(exact.length > 0 ? exact : byPart) };
  // Not when this very tool was replaced and the match is another library tool on the
  // same cutter and stickout: a finisher that was replaced isn't its rougher (T22/T36).
  const wasThisTool = (r: LibraryRta) => r.stockingStatus === "RETIRED" && (r.fusionGuid === tool.guid || r.formerFusionGuid === tool.guid);
  const itselfReplaced = rtas.some((r) => wasThisTool(r) && isPart(r) && stickoutOk(r) && replacedMessage(r, rtas) !== null);
  if (exact.length === 1 && !(itselfReplaced && exact[0].fusionGuid !== null)) return { rta: exact[0], notes: [...notes, "Matched on part # and stickout (the document's tool isn't the library's Fusion tool)."], outOfDate: null };
  if (exact.length > 1) return { rta: null, notes: [...notes, `${exact.length} RTAs share this part # and stickout; pick one.`], outOfDate: null };

  // An old program's copy of a cutter that was replaced, before its part # can
  // find another RTA on the same cutter at another stickout.
  const replacedBy = (candidates: LibraryRta[]) => {
    const found = candidates.find(stickoutOk) ?? candidates[0];
    const message = found ? replacedMessage(found, rtas) : null;
    return message ? { rta: null, notes: [], outOfDate: message } : null;
  };
  const wasCutterOf = (r: LibraryRta) => (tool.productId ? norm(r.partNumber) === norm(tool.productId) : makerAgrees(r));
  const byOldGuid = replacedBy(
    rtas.filter((r) => wasThisTool(r) && diaOk(r) && wasCutterOf(r)),
  );
  if (byOldGuid) return byOldGuid;

  // A copy with another guid: its part # still says it's the replaced cutter. One
  // that shared its cutter with RTAs still in use isn't taken for one of those.
  const replacedParts = tool.productId ? rtas.filter((r) => r.stockingStatus === "RETIRED" && isPart(r) && replacedMessage(r, rtas) !== null) : [];
  if (replacedParts.length > 0 && (byPart.length === 0 || replacedParts.some(stickoutOk))) return replacedBy(replacedParts)!;

  if (byPart.length === 1 && replacedParts.length === 0) return { rta: byPart[0], notes, outOfDate: stale(byPart[0], "same part #") };
  if (byPart.length > 0) {
    const nums = [
      ...byPart.map((r) => `#${r.rtaNumber} (${mm(r.stickoutMm)})`),
      ...replacedParts.map((r) => `#${r.rtaNumber} (${mm(r.stickoutMm)}, retired: now RTA #${replacementOf(r, rtas)!.rtaNumber} with another cutter)`),
    ].join(", ");
    return { rta: null, notes, outOfDate: `Same part # as RTAs ${nums}, but none has this stickout (${mm(tool.stickoutMm)}). ${UPDATE}` };
  }
  return { rta: null, notes, outOfDate: null };
}

/**
 * A tool that matched nothing but carries a resident RTA's T# is likely
 * an old copy of a tool the library has since changed.
 */
function staleNumber(tool: DocumentTool, rtas: LibraryRta[], machine: MachineConfig): string | null {
  if (tool.toolNumber <= machine.flexLast || tool.toolNumber > MACHINE.highestTool) return null;
  const owner = rtas.find((r) => residentSlotNumber(r) === tool.toolNumber);
  if (!owner) return null;
  if (owner.fusionGuid === tool.guid && tool.productId && norm(owner.partNumber) !== norm(tool.productId)) {
    return `T${tool.toolNumber} is ${tool.vendor} ${tool.productId} here, but RTA #${owner.rtaNumber} in the app has ${cutterOf(owner)}. If you just changed the cutter in Fusion's library, press Replace on the app's Fusion import page. If this is an old program, put the library's tool in it. Then run Check again; otherwise it's a job tool.`;
  }
  return `The document calls it T${tool.toolNumber}, but T${tool.toolNumber} is RTA #${owner.rtaNumber} ${owner.name}. If it should be that tool, update it from the library in Fusion and run Check again; otherwise it's a job tool.`;
}

/** A job tool left unnamed in Fusion: `2MM drill`, `.075" 3FL flat end mill`. */
export function describeTool(tool: Pick<DocumentTool, "description" | "unit" | "geometry">): string {
  if (tool.description.trim()) return tool.description;
  const g = tool.geometry;
  const flutes = g.flutes && !/drill|tap/.test(g.fusionType) ? `${g.flutes}FL ` : "";
  return `${g.diameterMm ? `${diameterLabel(g.diameterMm, tool.unit)} ` : ""}${flutes}${g.fusionType}`;
}

function lineFor(tool: DocumentTool, rta: LibraryRta | null, notes: string[], outOfDate: string | null): PlanLine {
  return {
    tool: {
      guid: tool.guid,
      toolNumber: tool.toolNumber,
      description: describeTool(tool),
      diameterMm: tool.geometry.diameterMm,
      stickoutMm: tool.stickoutMm,
      setups: tool.setups,
      source: tool.source,
    },
    rtaId: rta?.id ?? null,
    rtaNumber: rta?.rtaNumber ?? null,
    rtaName: rta?.name ?? null,
    toolNumber: null,
    action: "JOB_BUILD",
    manualTouchOff: false,
    needsBuild: !rta?.build,
    doneLengthMm: null,
    evicts: null,
    notes,
    outOfDate,
  };
}

/** How a line's note starts when the slot's old wear has to be zeroed by hand. The printed label looks for it. */
export const LEFTOVER_WEAR = "The control still has wear from before";

/** A touch-off zeroes length wear but keeps diameter wear, so the last tool's would ride along with this one. */
function noteLeftoverWear(line: PlanLine, control: SlotState["control"]): void {
  if (!control || (sameLength(control.lengthWearMm, 0) && sameLength(control.diameterWearMm, 0))) return;
  line.notes.push(
    `${LEFTOVER_WEAR} (length ${control.lengthWearMm.toFixed(3)}, diameter ${control.diameterWearMm.toFixed(3)} mm): zero it.`,
  );
}

/** How the note starts when a tool that's done has wear: from this job, or still the last tool's. */
export const WEAR_TO_CHECK = "The control has wear for it";

function noteWearToCheck(line: PlanLine, control: SlotState["control"]): void {
  if (!control || (sameLength(control.lengthWearMm, 0) && sameLength(control.diameterWearMm, 0))) return;
  line.notes.push(
    `${WEAR_TO_CHECK} (length ${control.lengthWearMm.toFixed(3)}, diameter ${control.diameterWearMm.toFixed(3)} mm): zero it unless you set it for this job.`,
  );
}

/**
 * What happens at a slot the tool already has (its resident slot, or a flex
 * slot it's still in). A build's length counts only when the control still
 * holds it: a build made in the app since its last touch-off, or one whose
 * length isn't on the control, is never ready.
 */
function actionInPlace(line: PlanLine, slot: SlotState, rta: LibraryRta, machine: MachineConfig): void {
  const built = rta.build !== null && slot.occupant?.buildId === rta.build.id;
  const control = slot.control;
  const controlMm = control?.lengthMm ?? 0;
  line.toolNumber = slot.toolNumber;
  const build = built ? rta.build : null;
  // Marked as checked, the program takes the control's length as it is: only a touch-off changes it.
  const byHand = line.manualTouchOff || (built && slot.checked === true);
  // A flex slot's tool that isn't ready comes out first (removalsFor), so that one isn't "in".
  const occupied = built && control?.pocket != null && slot.kind === "RESIDENT";
  // Built in the app since: the one in the changer can be the assembly before it, and the program would pass that one's length.
  const inChanger = occupied && (!build?.needsTouchOff || slot.wentInSinceBuilt === true);
  if (build?.needsTouchOff) {
    line.action = "BUILD_TOUCH_OFF";
    line.manualTouchOff = byHand;
    line.notes.push(byHand ? "Needs a touch-off: the length on the control may not be this build's." : "The length on the control may not be this build's.");
    if (inChanger) noteIn(line);
    else if (occupied) line.notes.push(`The T${slot.toolNumber} in the machine went in before this one was built: swap it if it's the old one.`);
    noteLeftoverWear(line, control);
    return;
  }
  if (build?.trusted && build.lengthMm !== null) {
    if (controlMm <= 0) {
      line.action = "BUILD_TOUCH_OFF";
      line.manualTouchOff = byHand;
      noteNoOffset(line);
      if (inChanger) noteIn(line);
      return;
    }
    if (Math.abs(controlMm - build.lengthMm) > machine.lengthMatchTolMm) {
      line.action = "BUILD_TOUCH_OFF";
      line.manualTouchOff = byHand;
      line.notes.push(`The control's length isn't this build's stored length${line.manualTouchOff ? ": touch it off" : ""}.`);
      if (inChanger) noteIn(line);
      return;
    }
  }
  if (built && control && control.lengthMm > 0) {
    line.action = control.pocket !== null ? "READY" : "LOAD_POCKET";
    if (line.action === "READY" && line.manualTouchOff && slot.checked === false) line.notes.push(IN_BY_HAND);
  } else {
    line.action = "BUILD_TOUCH_OFF";
    if (!rta.build) {
      line.notes.push("Not built: build it first.");
      noteLeftoverWear(line, control);
    } else if (control && control.lengthMm <= 0) {
      noteNoOffset(line);
      if (inChanger) noteIn(line);
    }
  }
}

/** It goes into a slot whose offset is another tool's. */
const NOT_ITS_LENGTH = "The length on the control isn't this tool's.";

const noteNoOffset = (line: PlanLine) => line.notes.push(`No offset on the control${line.manualTouchOff ? ": touch it off" : " yet"}.`);

/** Nothing to load: it's in, and the program measures it or it's touched off. */
const noteIn = (line: PlanLine) => line.notes.push(line.manualTouchOff ? IN_TOUCH_OFF : IN_AND_MEASURED);

export function planChangeover(
  allDocumentTools: DocumentTool[],
  allRtas: LibraryRta[],
  slots: SlotState[],
  machine: MachineConfig,
): PlanResult {
  const errors: string[] = [];
  // The probe gets no line: nothing here may number, load, measure or take it out (src/lib/probe.ts).
  const documentTools = allDocumentTools.filter((t) => !isProbeType(t.geometry.fusionType));
  const rtas = allRtas.filter((r) => !isProbeRta(r));
  for (const t of allDocumentTools) {
    if (isProbeType(t.geometry.fusionType) && t.toolNumber !== PROBE_TOOL_NUMBER) {
      errors.push(`The probe is T${t.toolNumber} in the document, but it's T${PROBE_TOOL_NUMBER} in the machine. Change it back in Fusion and run Check again.`);
    }
  }
  const bySlot = new Map(slots.map((s) => [s.toolNumber, s]));
  const slotOfBuild = new Map(slots.filter((s) => s.occupant).map((s) => [s.occupant!.buildId, s]));
  const lines: PlanLine[] = [];
  const usedRtas = new Set<string>();
  const needsFlex: PlanLine[] = [];
  const firstLineOf = new Map<string, PlanLine>();
  const sharing: [PlanLine, PlanLine][] = [];

  const measured = (tool: DocumentTool) => programMeasures(tool, machine.programMeasuresUpToMm);
  const matched = documentTools.map((tool) => ({ tool, match: matchTool(tool, rtas) }));
  // The program checks every document tool: one copy it can't measure is enough to stop it.
  const byHandRtas = new Set(matched.flatMap(({ tool, match }) => (match.rta && !measured(tool) ? [match.rta.id] : [])));
  for (const { tool, match } of matched) {
    const rta = match.rta;
    const line = lineFor(tool, rta, match.notes, match.outOfDate ?? (rta ? null : staleNumber(tool, rtas, machine)));
    lines.push(line);
    line.manualTouchOff = rta ? byHandRtas.has(rta.id) : !measured(tool);
    if (!rta) {
      needsFlex.push(line);
      continue;
    }
    // Two document tools that are the same RTA (an old and a new copy of
    // one library tool) share its one assembly and slot.
    const first = firstLineOf.get(rta.id);
    if (first) {
      line.notes.push(`Same assembly as document T${first.tool.toolNumber}: RTA #${rta.rtaNumber} serves both.`);
      sharing.push([line, first]);
      continue;
    }
    firstLineOf.set(rta.id, line);
    usedRtas.add(rta.id);

    // Resident: its own slot, never renumbered.
    const home = residentSlotNumber(rta);
    if (home !== null) {
      const slot = bySlot.get(home);
      if (slot) {
        actionInPlace(line, slot, rta, machine);
        continue;
      }
    }
    // A guest already sitting in a flex slot with this build keeps it.
    const current = rta.build ? slotOfBuild.get(rta.build.id) : undefined;
    if (current && current.kind === "FLEX") {
      actionInPlace(line, current, rta, machine);
      continue;
    }
    needsFlex.push(line);
  }

  // Free flex slots: nothing in them and no open plan holding them. Prefer
  // ones with no tool in the carousel and no offset, lowest number first.
  const flex = slots.filter((s) => s.kind === "FLEX" && s.toolNumber >= machine.flexFirst && s.toolNumber <= machine.flexLast);
  const taken = new Set(lines.map((l) => l.toolNumber).filter((n): n is number => n !== null));
  const score = (s: SlotState) => (s.control?.pocket != null ? 2 : 0) + ((s.control?.lengthMm ?? 0) > 0 ? 1 : 0);
  const free = flex
    .filter((s) => !s.occupant && !s.heldByOpenPlan && !taken.has(s.toolNumber))
    .sort((a, b) => score(a) - score(b) || a.toolNumber - b.toolNumber);
  // Guests that could be evicted: not a job tool, no open plan, not on this plan.
  const evictable = flex
    .filter((s) => s.occupant && !s.occupant.jobTemp && !s.heldByOpenPlan && !usedRtas.has(s.occupant.rtaId) && !taken.has(s.toolNumber))
    .sort((a, b) => (a.assignedAt?.getTime() ?? 0) - (b.assignedAt?.getTime() ?? 0) || a.toolNumber - b.toolNumber);

  const capacity = machine.flexLast - machine.flexFirst + 1;
  if (needsFlex.length > capacity) {
    errors.push(
      `This job needs ${needsFlex.length} flex slots but there are only ${capacity} (T${machine.flexFirst}–T${machine.flexLast}). Promote an RTA to resident.`,
    );
  }

  // First the job tools this document's last changeover already gave a number.
  const kept = keepJobNumbers(needsFlex, free);

  for (const line of needsFlex) {
    if (kept.has(line)) continue;
    const slot = free.shift() ?? evictable.shift();
    if (!slot) {
      if (needsFlex.length <= capacity) {
        errors.push(`No free flex slot for ${line.tool.description}: job tools or open plans hold the rest.`);
      }
      continue;
    }
    line.toolNumber = slot.toolNumber;
    if (slot.occupant) {
      line.evicts = { toolNumber: slot.toolNumber, rtaId: slot.occupant.rtaId };
      line.notes.push(`Takes T${slot.toolNumber} from a guest; its wear is saved to its build first.`);
    }
    if (slot.control?.pocket != null) line.notes.push(`T${slot.toolNumber}'s old tool is in the carousel: take it out.`);
    const rta = rtas.find((r) => r.id === line.rtaId);
    if (!rta) {
      noteLeftoverWear(line, slot.control);
      continue; // job build
    }
    line.action = "BUILD_TOUCH_OFF";
    noteLeftoverWear(line, slot.control);
    if (!rta.build) line.notes.push("Not built: build it first.");
    else line.notes.push(NOT_ITS_LENGTH);
  }

  noteSharedBodies(lines, rtas);
  for (const [line, first] of sharing) {
    Object.assign(line, {
      toolNumber: first.toolNumber,
      action: first.action,
      manualTouchOff: first.manualTouchOff,
      needsBuild: first.needsBuild,
      evicts: null,
    });
    // What it says to do goes by this note.
    line.notes.push(...first.notes.filter(saysInMachine));
  }
  return { lines, removals: removalsFor(lines, slots, rtas, machine), errors };
}

/**
 * A changeover that was cancelled and checked again: each job tool keeps the number it
 * had, and one that's in the machine stays there. Takes those slots out of `free`.
 */
function keepJobNumbers(needsFlex: PlanLine[], free: SlotState[]): Set<PlanLine> {
  const kept = new Set<PlanLine>();
  const jobs = needsFlex.filter((l) => l.rtaId === null);
  // Moved from T2 to T3 along the way, it's where it is now; otherwise where it was last.
  const had = free
    .filter((s) => !!s.jobTool)
    .sort((a, b) => Number(b.jobTool!.inMachine) - Number(a.jobTool!.inMachine) || b.jobTool!.startedAt.getTime() - a.jobTool!.startedAt.getTime());
  const take = (line: PlanLine, slot: SlotState) => {
    kept.add(line);
    had.splice(had.indexOf(slot), 1);
    free.splice(free.indexOf(slot), 1);
    line.toolNumber = slot.toolNumber;
  };
  const asDocument = (l: PlanLine) => ({ fusionGuid: l.tool.guid, toolJson: l.tool.source });

  const isIt = (l: PlanLine, s: SlotState) => sameJobTool(s.jobTool!, asDocument(l));
  // Of identical copies, the one the person ticked, or the app recognized, is the one with that number in the document.
  const said = (l: PlanLine) => had.find((s) => (s.jobTool!.confirmed || s.jobTool!.recognizedOverMm !== undefined) && s.toolNumber === l.tool.toolNumber && isIt(l, s));
  for (const line of [...jobs.filter(said), ...jobs.filter((l) => !said(l))]) {
    const slot = said(line) ?? had.find((s) => isIt(line, s));
    if (!slot) continue;
    const { inMachine, lengthMm, lengthChanged, confirmed, recognizedOverMm: over, touchedOffLater, released } = slot.jobTool!;
    take(line, slot);
    if (!inMachine) {
      if (slot.control?.pocket != null) line.notes.push(`T${slot.toolNumber}'s old tool is in the carousel: take it out.`);
      noteLeftoverWear(line, slot.control);
      continue;
    }
    line.needsBuild = false;
    line.doneLengthMm = lengthMm;
    if (lengthMm !== null) {
      line.notes.push(`${ALREADY_DONE} T${slot.toolNumber} for this job: ${mm(lengthMm)}.`);
      noteWearToCheck(line, slot.control);
      if (confirmed) line.notes.push(CONFIRMED);
      if (over !== undefined) line.notes.push(`${RECOGNIZED}: ${Math.abs(over).toFixed(2)} mm ${over < 0 ? "shorter" : "longer"} than in Fusion, and not released by hand since it was touched off.`);
      if (touchedOffLater) line.notes.push(`${TOUCHED_OFF_LATER}. It hasn't been released by hand since.`);
    } else if (confirmed) {
      line.notes.push(`${ALREADY_IN} T${slot.toolNumber} for this job. The machine isn't being read, so the app can't tell its length is still right: run Check again once it is.`);
      noteIn(line);
      noteWearToCheck(line, slot.control);
    } else {
      if (slot.checked === true) line.manualTouchOff = true;
      const then = line.manualTouchOff ? "make sure it's this tool, then touch it off." : "make sure it's this tool.";
      const why = released
        ? `, but it may have been released by hand since it was measured: ${then}`
        : lengthChanged
          ? `, but its length changed after that changeover was cancelled: ${then}`
          : line.manualTouchOff
            ? ". Touch it off: the app can't tell that it has been since it went in."
            : ".";
      line.notes.push(`${ALREADY_IN} T${slot.toolNumber} for this job${why}`);
      // Not sure it's this tool: someone has to go and look.
      if (!released && !lengthChanged) noteIn(line);
      noteLeftoverWear(line, slot.control);
    }
  }
  // Changed in Fusion since (another stickout, say): the same number, built again.
  for (const line of jobs.filter((l) => !kept.has(l))) {
    const slot = had.find((s) => s.jobTool!.fusionGuid === line.tool.guid);
    if (!slot) continue;
    take(line, slot);
    if (slot.control?.pocket != null) line.notes.push(`It was changed in Fusion since T${slot.toolNumber} was loaded: take T${slot.toolNumber} out and build it again.`);
    noteLeftoverWear(line, slot.control);
  }
  return kept;
}

/** One body, two RTAs: nobody has said there are two of it, so the plan says when both are wanted. */
function noteSharedBodies(lines: PlanLine[], rtas: LibraryRta[]): void {
  const byId = new Map(rtas.map((r) => [r.id, r]));
  const inJob = new Set(lines.map((l) => l.rtaId));
  for (const line of lines) {
    const rta = line.rtaId ? byId.get(line.rtaId) : undefined;
    if (!rta?.bodyId) continue;
    for (const other of rtas) {
      if (other.id === rta.id || other.bodyId !== rta.bodyId || other.stockingStatus === "RETIRED") continue;
      if (inJob.has(other.id)) line.notes.push(`Same body as RTA #${other.rtaNumber}, which this job needs too. It takes two bodies.`);
      else if (!rta.build && other.build) line.notes.push(`RTA #${other.rtaNumber} is built on the same body. If you only have one, take that apart first.`);
    }
  }
}

/** If the job needs more pockets than are free, which carousel tools to take out. */
function removalsFor(lines: PlanLine[], slots: SlotState[], rtas: LibraryRta[], machine: MachineConfig): PlanResult["removals"] {
  const planned = new Set(lines.map((l) => l.toolNumber).filter((n): n is number => n !== null));
  const inCarousel = slots.filter((s) => s.control?.pocket != null);
  const slotAt = new Map(slots.map((s) => [s.toolNumber, s]));
  // This job's own tool, already in the carousel at its slot: nothing to bring in, nothing to take out.
  // A READY line says so. Otherwise only a resident's slot is its own: a flex slot's tool with a
  // line that isn't READY is going to be replaced or re-measured, so it still has to leave.
  const ownInCarousel = (l: PlanLine) => {
    const s = l.toolNumber === null ? undefined : slotAt.get(l.toolNumber);
    if (!s || s.control?.pocket == null) return false;
    return l.action === "READY" || (l.action === "JOB_BUILD" && !l.needsBuild) || (s.kind === "RESIDENT" && l.rtaId !== null && s.occupant?.rtaId === l.rtaId);
  };
  // Pockets the job needs: every line whose tool isn't already in the carousel at its slot.
  const incoming = lines.filter((l) => !ownInCarousel(l)).length;
  // Another tool sitting in a slot the plan reuses comes out anyway.
  const stale = inCarousel.filter((s) => planned.has(s.toolNumber) && lines.some((l) => l.toolNumber === s.toolNumber && !ownInCarousel(l)));
  const sizes = new Map(rtas.map((r) => [r.id, r.changerSize ?? null]));
  // A job tool the library doesn't have goes by its cutter.
  const sizeOfLine = (l: PlanLine) => (l.rtaId === null ? startingChangerSize(l.tool.diameterMm) : (sizes.get(l.rtaId) ?? null));
  const largeLines = lines.filter((l) => sizeOfLine(l) === "LARGE");
  const largeHere = new Set(largeLines.filter(ownInCarousel).map((l) => l.toolNumber));
  const sizeOf = (s: SlotState) => (s.largeIn || largeHere.has(s.toolNumber) ? "LARGE" : s.occupant ? (sizes.get(s.occupant.rtaId) ?? null) : null);
  const staying = inCarousel.filter((s) => !stale.includes(s));
  const largeInJob = new Set(largeLines.map((l) => l.toolNumber ?? l.tool.guid)).size;
  /**
   * How many places are missing once these are out. A large tool needs the pockets on both sides
   * empty, and the spindle can't stand in for one of them. Two large ones can share an empty
   * pocket, but only when they're put next to it, so each counts for its own two.
   */
  const missing = (gone: Set<number>) => {
    const left = staying.filter((s) => !gone.has(s.toolNumber));
    const large = largeInJob + left.filter((s) => !planned.has(s.toolNumber) && sizeOf(s) === "LARGE").length;
    return incoming + left.length + 2 * large - (machine.pocketCount + (large > 0 ? 0 : 1));
  };
  /** The mark stays on the pocket when the tool leaves. */
  const out = (s: SlotState, reason: string) => {
    const size = sizeOf(s);
    return { toolNumber: s.toolNumber, reason: size ? `${reason} Clear the ${CHANGER_SIZE_LABEL[size]} mark on its pocket.` : reason };
  };
  const removals: PlanResult["removals"] = stale.map((s) => out(s, "Its slot is reused by this job."));
  // The pockets beside a large one have to be the empty ones. If this job doesn't use it, it goes
  // itself; if it does, whatever is beside it goes.
  const pockets = inCarousel.map((s) => ({ toolNumber: s.toolNumber, pocket: s.control!.pocket }));
  const besideOf = (s: SlotState) => (sizeOf(s) === "LARGE" ? toolsBeside(s.control!.pocket, pockets, machine.pocketCount) : []);
  const goFirst = new Set(staying.flatMap((s) => (planned.has(s.toolNumber) ? besideOf(s) : besideOf(s).length > 0 ? [s.toolNumber] : [])));
  const candidates = inCarousel
    .filter((s) => !planned.has(s.toolNumber) && s.kind !== "PROBE")
    // Then tools the library doesn't know (old job tools), then flex, then residents.
    .sort((a, b) => Number(goFirst.has(b.toolNumber)) - Number(goFirst.has(a.toolNumber)) || Number(!!a.occupant) - Number(!!b.occupant) || (a.kind === "FLEX" ? 0 : 1) - (b.kind === "FLEX" ? 0 : 1) || a.toolNumber - b.toolNumber);
  const gone = new Set<number>();
  for (const s of candidates) {
    if (missing(gone) <= 0) break;
    gone.add(s.toolNumber);
    removals.push(out(s, s.occupant ? "Not used by this job." : "An old job tool, not in the library."));
  }
  for (const l of largeLines) l.notes.push(missing(gone) > 0 ? NO_ROOM : ROOM_LEFT);
  return removals;
}
