import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { FIRST_PERMANENT, MACHINE } from "@/lib/config";
import { CONNECTIONS } from "@/lib/machine-connections";
import { PROBE_TOOL_NUMBER } from "@/lib/probe";
import { slotRange } from "@/lib/import/plan";

// The machine, as quicktool.config.json describes it; its address is MACHINE_HOST in .env.
// The fastest spindle speed is only set the first time: the machine page changes it after that.

/** The machine's row, in step with the settings, and its tool slots, created if missing. */
export async function ensureMachine(tx: Prisma.TransactionClient): Promise<{ id: string; host: string }> {
  const settings = {
    connection: MACHINE.connection,
    host: process.env.MACHINE_HOST ?? "",
    port: MACHINE.port ?? CONNECTIONS[MACHINE.connection]?.defaultPort ?? 0,
    pocketCount: MACHINE.pocketCount,
    offsetCount: MACHINE.highestTool,
    probeToolNumber: PROBE_TOOL_NUMBER,
    flexFirst: MACHINE.jobTools.first,
    flexLast: MACHINE.jobTools.last,
    residentFirst: FIRST_PERMANENT,
    programMeasuresUpToMm: MACHINE.programMeasuresUpToMm,
    lengthMatchTolMm: MACHINE.lengthToleranceMm,
  };
  const machine = await tx.machine.upsert({
    where: { name: MACHINE.name },
    create: { name: MACHINE.name, maxSpindleRpm: MACHINE.maxSpindleRpm, ...settings },
    update: settings,
    select: { id: true, host: true },
  });
  const have = new Set((await tx.toolSlot.findMany({ where: { machineId: machine.id }, select: { toolNumber: true } })).map((s) => s.toolNumber));
  const missing = Array.from({ length: MACHINE.highestTool }, (_, i) => i + 1).filter((n) => !have.has(n));
  if (missing.length > 0) {
    await tx.toolSlot.createMany({
      data: missing.map((toolNumber) => {
        const range = slotRange(toolNumber);
        return { machineId: machine.id, toolNumber, kind: range === "probe" ? "PROBE" : range === "flex" ? "FLEX" : "RESIDENT" } as const;
      }),
    });
  }
  return machine;
}
