import "server-only";
import { verifyLoadingPlans } from "@/lib/changeover/store";
import { db } from "@/lib/db";
import { diffReadings, pocketForEvent, type MachineChange, type PreviousReading } from "@/lib/machine/diff";
import { CONNECTIONS } from "@/lib/machine-connections";
import { parsePocket, type CurrentReading, type MachineConnection } from "@/lib/machine-connections/types";

// Poll the control and keep the app in step with it.
// Read-only toward the machine. Each poll replaces the MachineReading rows,
// logs what changed as SlotEvents, and copies a new length or wear onto the
// build in that slot: a length read from the control is the measured length
// (source CONTROL, trusted), wear belongs to the build. The probe is only
// shown: nothing that happens to its slot is logged or saved (src/lib/probe.ts).

export type PollResult =
  | { ok: true; changes: MachineChange[]; readAt: Date }
  | { ok: false; error: string };

type Deps = { connections: Record<string, MachineConnection>; now: () => Date };
const DEFAULT_DEPS: Deps = { connections: CONNECTIONS, now: () => new Date() };

function toPrevious(r: {
  pocket: string | null;
  lengthMm: { toNumber(): number } | null;
  lengthWearMm: { toNumber(): number } | null;
  diameterWearMm: { toNumber(): number } | null;
}): PreviousReading {
  return {
    pocket: parsePocket(r.pocket),
    lengthMm: r.lengthMm?.toNumber() ?? 0,
    lengthWearMm: r.lengthWearMm?.toNumber() ?? 0,
    diameterWearMm: r.diameterWearMm?.toNumber() ?? 0,
  };
}

export async function pollMachine(machineId: string, deps: Deps = DEFAULT_DEPS): Promise<PollResult> {
  const machine = await db.machine.findUniqueOrThrow({ where: { id: machineId } });
  const now = deps.now();
  let reading: CurrentReading;
  try {
    const connection = deps.connections[machine.connection];
    if (!connection) throw new Error("No machine connection is set in quicktool.config.json.");
    if (!machine.host) throw new Error("MACHINE_HOST isn't set in .env.");
    reading = await connection.read({ host: machine.host, port: machine.port });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await db.machine.update({ where: { id: machineId }, data: { lastPolledAt: now, lastPollError: error } });
    return { ok: false, error };
  }

  const changes = await db.$transaction(async (tx) => {
    const previous = new Map(
      (await tx.machineReading.findMany({ where: { machineId } })).map((r) => [r.toolNumber, toPrevious(r)]),
    );
    const slots = new Map(
      (
        await tx.toolSlot.findMany({
          where: { machineId },
          select: { id: true, toolNumber: true, kind: true, rtaBuildId: true, rtaBuild: { select: { rtaDefinitionId: true } } },
        })
      ).map((s) => [s.toolNumber, s]),
    );
    const found = diffReadings(previous, reading.tools).filter((c) => slots.get(c.toolNumber)?.kind !== "PROBE");
    // Until Start loading a draft plan's guest isn't in its slot yet, so a touch-off
    // at a tool number any draft plan has a line for could be either tool's.
    const draftLines = (
      await tx.changeoverPlan.findMany({
        where: { machineId, status: "DRAFT" },
        select: { id: true, lines: { select: { toolNumber: true, rtaDefinitionId: true } } },
      })
    ).flatMap((p) => p.lines);
    // Unless a plan that's loaded is using the guest there now: then it's the guest being
    // measured or tuned, whatever a draft (perhaps forgotten) wants the slot for later.
    const inUse = new Set(
      (
        await tx.changeoverLine.findMany({
          where: { toolNumber: { not: null }, rtaDefinitionId: { not: null }, plan: { machineId, status: { in: ["LOADING", "VERIFIED"] } } },
          select: { toolNumber: true, rtaDefinitionId: true },
        })
      ).map((l) => `${l.toolNumber} ${l.rtaDefinitionId}`),
    );
    const heldByOtherTool = (s: { toolNumber: number; rtaBuild: { rtaDefinitionId: string } | null }) =>
      !(s.rtaBuild && inUse.has(`${s.toolNumber} ${s.rtaBuild.rtaDefinitionId}`)) &&
      draftLines.some((l) => l.toolNumber === s.toolNumber && l.rtaDefinitionId !== (s.rtaBuild?.rtaDefinitionId ?? null));
    const control = new Map(reading.tools.map((t) => [t.toolNumber, t]));

    for (const c of found) {
      const slot = slots.get(c.toolNumber);
      if (!slot) continue;
      await tx.slotEvent.create({
        data: {
          slotId: slot.id,
          type: c.type,
          rtaBuildId: slot.rtaBuildId,
          lengthMm: c.type === "MEASURED" ? c.lengthMm : null,
          pocket: c.type === "POCKET_IN" || c.type === "POCKET_OUT" ? pocketForEvent(c.pocket) : null,
          source: "machine",
          createdAt: now,
        },
      });
      if (!slot.rtaBuildId) continue;
      const unclear = heldByOtherTool(slot);
      if (c.type === "MEASURED") {
        if (unclear) {
          // Nobody knows which tool was measured: don't save it, ask for a touch-off.
          await tx.rtaBuild.update({ where: { id: slot.rtaBuildId }, data: { needsTouchOff: true } });
        } else {
          const row = control.get(c.toolNumber);
          await tx.rtaBuild.update({
            where: { id: slot.rtaBuildId },
            data: {
              measuredLengthMm: c.lengthMm,
              measuredAt: now,
              measureSource: "CONTROL",
              lengthTrusted: true,
              needsTouchOff: false,
              measuredOnMachineId: machineId,
              // A touch-off zeroes the control's length wear and keeps its diameter wear: the build takes what the control has.
              ...(row ? { lengthWearMm: row.lengthWearMm, diameterWearMm: row.diameterWearMm, wearCapturedAt: now } : {}),
            },
          });
        }
      }
      if (c.type === "WEAR_CAPTURED" && !unclear) {
        await tx.rtaBuild.update({
          where: { id: slot.rtaBuildId },
          data: { lengthWearMm: c.lengthWearMm, diameterWearMm: c.diameterWearMm, wearCapturedAt: now },
        });
      }
    }

    await tx.machineReading.deleteMany({ where: { machineId } });
    await tx.machineReading.createMany({
      data: reading.tools.map((t) => ({
        machineId,
        toolNumber: t.toolNumber,
        pocket: pocketForEvent(t.pocket),
        toolType: t.toolType,
        lengthMm: t.lengthMm,
        lengthWearMm: t.lengthWearMm,
        diameterGeometryMm: t.diameterGeometryMm,
        diameterWearMm: t.diameterWearMm,
        diameterMm: t.actualDiameterMm,
        readAt: now,
      })),
    });
    // Loading changeover plans: mark lines done as the control shows them.
    await verifyLoadingPlans(tx, machineId, reading.tools, found, machine.lengthMatchTolMm.toNumber(), now);
    await tx.machine.update({
      where: { id: machineId },
      data: {
        lastPolledAt: now,
        lastGoodPollAt: now,
        lastPollError: null,
        availability: reading.availability,
        controllerMode: reading.controllerMode,
        runStatus: reading.runStatus,
        program: reading.program,
      },
    });
    return found;
  });
  return { ok: true, changes, readAt: now };
}

/**
 * A one-off "use the control's lengths": every build in a slot
 * that still has Fusion's nominal length takes the control's current length
 * as its measured length. Slots with no offset (0) are left alone.
 */
export async function adoptControlLengths(machineId: string): Promise<{ adopted: number }> {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const readings = new Map(
      (await tx.machineReading.findMany({ where: { machineId }, select: { toolNumber: true, lengthMm: true } })).map(
        (r) => [r.toolNumber, r.lengthMm?.toNumber() ?? 0],
      ),
    );
    const slots = await tx.toolSlot.findMany({
      where: { machineId, kind: { not: "PROBE" }, rtaBuild: { lengthTrusted: false, needsTouchOff: false } },
      select: { id: true, toolNumber: true, rtaBuildId: true },
    });
    let adopted = 0;
    for (const s of slots) {
      const length = readings.get(s.toolNumber) ?? 0;
      if (!s.rtaBuildId || length <= 0) continue;
      await tx.rtaBuild.update({
        where: { id: s.rtaBuildId },
        data: { measuredLengthMm: length, measuredAt: now, measureSource: "CONTROL", lengthTrusted: true, measuredOnMachineId: machineId },
      });
      await tx.slotEvent.create({
        data: { slotId: s.id, type: "MEASURED", rtaBuildId: s.rtaBuildId, lengthMm: length, source: "user", createdAt: now },
      });
      adopted++;
    }
    return { adopted };
  });
}
