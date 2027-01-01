import "server-only";
import { MACHINE } from "@/lib/config";
import { isBeingRead } from "@/lib/changeover/job-tools";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { sameLength } from "@/lib/changeover/length";
import { saysInMachine } from "@/lib/changeover/program-measures";
import { residentSlotNumber } from "@/lib/changeover/slots";
import { Refused, runChange } from "@/lib/identity";
import { isProbeRta, PROBE_NOT_MANAGED } from "@/lib/probe";

// Building and taking apart an RTA: a minimal version
// ahead of Phase 4, without the inventory ledger. A build is one physical
// assembly; taking it apart ends it, building again starts a new build with
// no trusted length and zero wear. A prebuilt RTA's resident slot follows its
// build: released when taken apart, taken again when rebuilt, so the poller
// copies the next touch-off onto the new build. An RTA built for a changeover
// plan that's already loading takes the flex slot the plan gave it, the same way.

export type BuildActionResult =
  | { ok: true; buildSeq: number }
  | { ok: false; status: 404 | 409; error: string };

export async function markBuilt(rtaId: string): Promise<BuildActionResult> {
  return db.$transaction((tx) => markBuiltIn(tx, rtaId, new Date()));
}

/** `backTo`: the flex slot it was in, for a tool without a T# of its own. */
async function markBuiltIn(tx: Prisma.TransactionClient, rtaId: string, now: Date, backTo: string | null = null): Promise<BuildActionResult> {
  const rta = await tx.rtaDefinition.findUnique({
    where: { id: rtaId },
    include: { builds: { orderBy: { buildSeq: "desc" } }, cutter: { select: { kind: true } }, inserts: { select: { seat: true } } },
  });
  if (!rta) return { ok: false, status: 404, error: "Not found" };
  if (isProbeRta(rta)) return { ok: false, status: 409, error: PROBE_NOT_MANAGED };
  if (rta.builds.some((b) => b.status === "BUILT")) {
    return { ok: false, status: 409, error: "It's already built. Take it apart first (no sister tools)." };
  }
  if (rta.cutter.kind === "BODY" && rta.inserts.length === 0) return { ok: false, status: 409, error: "Say which inserts it has first." };
  const buildSeq = (rta.builds[0]?.buildSeq ?? 0) + 1;
  // A plan that's loading is waiting for this build in a slot of its own.
  const line = await tx.changeoverLine.findFirst({
    where: {
      rtaDefinitionId: rta.id,
      action: "BUILD_TOUCH_OFF",
      toolNumber: { not: null },
      plan: { status: { in: ["LOADING", "VERIFIED"] } },
    },
    orderBy: { createdAt: "desc" },
    include: { plan: { select: { machineId: true } } },
  });
  // The slot the build goes in, if it's empty: its resident slot, or the one the plan holds.
  const t = residentSlotNumber(rta);
  const slot =
    t !== null
      ? await tx.toolSlot.findFirst({ where: { toolNumber: t, machine: { name: MACHINE.name }, rtaBuildId: null } })
      : line
        ? await tx.toolSlot.findFirst({
            where: { machineId: line.plan.machineId, toolNumber: line.toolNumber!, kind: "FLEX", assignedForPlanId: line.planId, rtaBuildId: null },
          })
        : backTo
          ? await tx.toolSlot.findFirst({ where: { id: backTo, rtaBuildId: null } })
          : null;
  const build = await tx.rtaBuild.create({
    data: {
      rtaDefinitionId: rta.id,
      buildSeq,
      status: "BUILT",
      builtAt: now,
      // Put together in the app: untrusted, and the control still has whatever was there
      // before. A touch-off seen before this button doesn't count (nobody knows it was this
      // tool's); you confirm with "It's touched off".
      measuredLengthMm: rta.nominalGaugeLengthMm,
      measureSource: rta.nominalGaugeLengthMm ? ("NOMINAL" as const) : null,
      lengthTrusted: false,
      needsTouchOff: true,
    },
  });
  if (slot) {
    await tx.toolSlot.update({ where: { id: slot.id }, data: { rtaBuildId: build.id, assignedAt: now } });
    await tx.slotEvent.create({
      data: { slotId: slot.id, type: "ASSIGN", rtaBuildId: build.id, source: t !== null ? "user" : "plan", createdAt: now },
    });
  }
  return { ok: true, buildSeq };
}


/** Ends a build and releases its slot. The caller looks after open plans that counted on it. */
export async function endBuild(tx: Prisma.TransactionClient, build: { id: string; slots: { id: string }[] }, now: Date) {
  await tx.rtaBuild.update({ where: { id: build.id }, data: { status: "TORN_DOWN", tornDownAt: now } });
  for (const slot of build.slots) {
    await tx.toolSlot.update({ where: { id: slot.id }, data: { rtaBuildId: null, assignedAt: null } });
    await tx.slotEvent.create({ data: { slotId: slot.id, type: "RELEASE", rtaBuildId: build.id, source: "user", createdAt: now } });
  }
}

export async function markTornDown(rtaId: string): Promise<BuildActionResult> {
  return db.$transaction((tx) => markTornDownIn(tx, rtaId, new Date()));
}

/**
 * Fresh inserts, or the old ones turned to a new edge: the tool is the same RTA,
 * but the tips aren't where they were. It's a new build, back in its own T# or the
 * one a loading plan holds for it, with no trusted length and zero wear until it's touched off.
 */
export async function newInserts(rtaId: string): Promise<BuildActionResult> {
  return runChange<BuildActionResult>((w) => db.$transaction(w, { isolationLevel: "Serializable" }), async (tx) => {
    const now = new Date();
    const rta = await tx.rtaDefinition.findUnique({ where: { id: rtaId }, select: { cutter: { select: { kind: true } }, inserts: { select: { seat: true } } } });
    if (!rta) return { ok: false, status: 404, error: "Not found" };
    if (rta.cutter.kind !== "BODY") return { ok: false, status: 409, error: "It isn't a body with inserts." };
    if (rta.inserts.length === 0) return { ok: false, status: 409, error: "Say which inserts it has first." };
    return rebuildIn(tx, rtaId, now, "New inserts after loading started: touch it off.");
  });
}

/**
 * The assembly isn't what it was: its build ends and a new one starts in its place,
 * with no trusted length and zero wear. Throws, so half of it is never saved.
 */
export async function rebuildIn(tx: Prisma.TransactionClient, rtaId: string, now: Date, note = "Changed after loading started: touch it off."): Promise<{ ok: true; buildSeq: number }> {
  const flex = await tx.toolSlot.findFirst({ where: { kind: "FLEX", rtaBuild: { rtaDefinitionId: rtaId, status: "BUILT" } }, select: { id: true } });
  const ended = await markTornDownIn(tx, rtaId, now, { needsBuild: false, note });
  if (!ended.ok) throw new Refused(ended.error);
  const built = await markBuiltIn(tx, rtaId, now, flex?.id ?? null);
  if (!built.ok) throw new Refused(built.error);
  return built;
}

async function markTornDownIn(
  tx: Prisma.TransactionClient,
  rtaId: string,
  now: Date,
  loading = { needsBuild: true, note: "Taken apart after loading started: build it and touch it off." },
): Promise<BuildActionResult> {
  const rta = await tx.rtaDefinition.findUnique({
    where: { id: rtaId },
    include: { builds: { where: { status: "BUILT" }, include: { slots: true } } },
  });
  if (!rta) return { ok: false, status: 404, error: "Not found" };
  if (isProbeRta(rta)) return { ok: false, status: 409, error: PROBE_NOT_MANAGED };
  const build = rta.builds[0];
  if (!build) return { ok: false, status: 409, error: "It isn't built." };
  await endBuild(tx, build, now);
  // A plan that's already loading counted on this assembly: its lines go back to "build it and touch it off".
  const lines = await tx.changeoverLine.findMany({
    where: {
      rtaDefinitionId: rta.id,
      action: { in: ["READY", "LOAD_POCKET", "BUILD_TOUCH_OFF", "JOB_BUILD"] },
      plan: { status: { in: ["LOADING", "VERIFIED"] } },
    },
    include: { plan: { select: { id: true, status: true } } },
  });
  for (const l of lines) {
    await tx.changeoverLine.update({
      where: { id: l.id },
      data: {
        action: "BUILD_TOUCH_OFF",
        status: "OPEN",
        needsBuild: loading.needsBuild,
        controlLengthMm: null,
        doneAt: null,
        // It isn't the tool that was in at Check any more.
        notes: [...l.notes.filter((n) => !saysInMachine(n)), loading.note],
      },
    });
  }
  // Checked but not started, it stops saying the tool is in. Start refuses the ones Check found ready.
  const drafts = await tx.changeoverLine.findMany({ where: { rtaDefinitionId: rta.id, plan: { status: "DRAFT" } }, select: { id: true, notes: true } });
  for (const l of drafts.filter((d) => d.notes.some(saysInMachine))) {
    await tx.changeoverLine.update({ where: { id: l.id }, data: { notes: l.notes.filter((n) => !saysInMachine(n)) } });
  }
  const verified = [...new Set(lines.filter((l) => l.plan.status === "VERIFIED").map((l) => l.plan.id))];
  if (verified.length > 0) {
    await tx.changeoverPlan.updateMany({ where: { id: { in: verified } }, data: { status: "LOADING", verifiedAt: null } });
  }
  return { ok: true, buildSeq: build.buildSeq };
}


/**
 * "It's touched off": the poller can't see a touch-off that reads the same as
 * the length already on the control, so a build waiting for one could wait
 * forever. The person says they did it; the control has to agree.
 */
export async function confirmTouchOff(rtaId: string, lengthMm: number): Promise<BuildActionResult> {
  const now = new Date();
  const refuse = (error: string): BuildActionResult => ({ ok: false, status: 409, error });
  return db.$transaction(async (tx) => {
    const rta = await tx.rtaDefinition.findUnique({
      where: { id: rtaId },
      include: { builds: { where: { status: "BUILT" }, include: { slots: { include: { machine: true } } } } },
    });
    if (!rta) return { ok: false, status: 404, error: "Not found" };
    if (isProbeRta(rta)) return refuse(PROBE_NOT_MANAGED);
    const build = rta.builds[0];
    if (!build) return refuse("It isn't built.");
    if (!build.needsTouchOff) return refuse("This build isn't waiting for a touch-off.");
    const slot = build.slots[0];
    if (!slot) return refuse("This build isn't in a slot on the machine, so there's no offset to confirm.");
    const m = slot.machine;
    if (!isBeingRead(m, now)) {
      return refuse("The machine hasn't been read in the last 2 minutes. Wait for a good read, then try again.");
    }
    const reading = await tx.machineReading.findFirst({ where: { machineId: m.id, toolNumber: slot.toolNumber } });
    const control = reading?.lengthMm?.toNumber() ?? 0;
    if (control <= 0) return refuse(`The control has no length for T${slot.toolNumber}. Touch it off first.`);
    if (!sameLength(control, lengthMm)) {
      return refuse(`The control now has ${control.toFixed(3)} mm for T${slot.toolNumber}, not ${lengthMm.toFixed(3)} mm. Reload the page and check it.`);
    }
    await tx.rtaBuild.update({
      where: { id: build.id },
      data: {
        measuredLengthMm: control,
        measuredAt: now,
        measuredOnMachineId: m.id,
        measureSource: "CONTROL",
        lengthTrusted: true,
        needsTouchOff: false,
        // The control's wear goes with the length: it's what the tool will run with.
        lengthWearMm: reading?.lengthWearMm?.toNumber() ?? 0,
        diameterWearMm: reading?.diameterWearMm?.toNumber() ?? 0,
        wearCapturedAt: now,
      },
    });
    await tx.slotEvent.create({
      data: { slotId: slot.id, type: "MEASURED", rtaBuildId: build.id, lengthMm: control, source: "user", createdAt: now },
    });
    // The plan waiting on this touch-off: the poller verifies the plan once every line is done.
    await tx.changeoverLine.updateMany({
      where: { rtaDefinitionId: rta.id, action: "BUILD_TOUCH_OFF", status: "OPEN", toolNumber: slot.toolNumber, plan: { status: "LOADING" } },
      data: { status: "DONE", controlLengthMm: control, doneAt: now },
    });
    return { ok: true, buildSeq: build.buildSeq };
  });
}
