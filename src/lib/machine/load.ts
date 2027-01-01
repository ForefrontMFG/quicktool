import "server-only";
import { MACHINE } from "@/lib/config";
import { db } from "@/lib/db";
import { extensionLabel } from "@/lib/extensions";
import { largeInChanger } from "@/lib/machine/large";
import { buildMachineView, type MachineView, type SlotInput } from "@/lib/machine/view";
import { parsePocket } from "@/lib/machine-connections/types";

// Database → machine screen.

const n = (d: { toNumber(): number } | null | undefined): number | null => (d ? d.toNumber() : null);

/** A reading older than this means the poller isn't running (or can't reach the control). */
const STALE_MS = 5 * 60_000;

export async function loadMachine(name = MACHINE.name) {
  const machine = await db.machine.findUnique({ where: { name } });
  if (!machine) return null;
  const stale = !machine.lastGoodPollAt || Date.now() - machine.lastGoodPollAt.getTime() > STALE_MS;
  return { ...machine, stale };
}

export async function loadMachineView(machineId: string, pocketCount: number, lengthMatchTolMm: number): Promise<MachineView> {
  const [large, slots, readings] = await Promise.all([
    largeInChanger(machineId),
    db.toolSlot.findMany({
      where: { machineId },
      include: {
        rtaBuild: {
          include: {
            rtaDefinition: {
              select: { id: true, rtaNumber: true, name: true, nominalGaugeLengthMm: true, changerSize: true, rackPosition: true, rack: { select: { name: true } }, extensions: { select: { stickoutMm: true } } },
            },
          },
        },
      },
    }),
    db.machineReading.findMany({ where: { machineId } }),
  ]);
  const byT = new Map(readings.map((r) => [r.toolNumber, r]));
  const inputs: SlotInput[] = slots.map((s) => {
    const r = byT.get(s.toolNumber);
    const b = s.rtaBuild;
    const d = b?.rtaDefinition;
    return {
      toolNumber: s.toolNumber,
      kind: s.kind,
      largeIn: large.has(s.toolNumber),
      reading: r
        ? {
            pocket: r.pocket === "SPINDLE" ? "SPINDLE" : parsePocket(r.pocket ?? "-101"),
            toolType: r.toolType,
            lengthMm: n(r.lengthMm) ?? 0,
            lengthWearMm: n(r.lengthWearMm) ?? 0,
            diameterGeometryMm: n(r.diameterGeometryMm) ?? 0,
            diameterWearMm: n(r.diameterWearMm) ?? 0,
          }
        : null,
      rta: d
        ? {
            id: d.id,
            rtaNumber: d.rtaNumber,
            name: d.name,
            nominalMm: n(d.nominalGaugeLengthMm),
            rackLabel: d.rack && d.rackPosition !== null ? `${d.rack.name} · ${d.rackPosition}` : null,
            extension: extensionLabel(d.extensions.map((e) => ({ stickoutMm: e.stickoutMm.toNumber() }))),
            changerSize: d.changerSize,
          }
        : null,
      build: b
        ? {
            measuredMm: n(b.measuredLengthMm),
            source: b.measureSource,
            trusted: b.lengthTrusted,
            needsTouchOff: b.needsTouchOff,
            lengthWearMm: n(b.lengthWearMm) ?? 0,
            diameterWearMm: n(b.diameterWearMm) ?? 0,
          }
        : null,
    };
  });
  return buildMachineView(inputs, pocketCount, lengthMatchTolMm);
}

/** The in/out record, newest first. */
export async function loadSlotEvents(machineId: string, take = 50) {
  return db.slotEvent.findMany({
    where: { slot: { machineId } },
    orderBy: { createdAt: "desc" },
    take,
    include: {
      slot: { select: { toolNumber: true } },
      rtaBuild: { select: { buildSeq: true, rtaDefinition: { select: { id: true, rtaNumber: true, name: true } } } },
    },
  });
}
