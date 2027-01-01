import "server-only";
import { startingChangerSize, type ChangerSize } from "@/lib/changer-size";
import { db } from "@/lib/db";
import { readDocumentTool } from "@/lib/fusion/document-tool";

/** Half a year: nothing stays in a T2 to T20 pocket that long. */
const RECENT_MS = 182 * 24 * 3600_000;

/** A job tool the library doesn't have goes by its cutter. */
export function jobToolSize(toolJson: unknown): ChangerSize | null {
  try {
    return toolJson ? startingChangerSize(readDocumentTool(toolJson).geometry.diameterMm) : null;
  } catch {
    return null;
  }
}

/**
 * The tool numbers under which a large tool is, or may still be, in the changer. Starting a
 * changeover gives a T2 to T20 slot to the new tool right away, while the old one is still in its
 * pocket. The old one counts until something goes in under that number. When it isn't sure it says large: a pocket too many kept empty does no harm.
 */
export async function largeInChanger(machineId: string, tx: Pick<typeof db, "machineReading" | "toolSlot" | "slotEvent" | "changeoverLine"> = db): Promise<Set<number>> {
  const isIn = await tx.machineReading.findMany({ where: { machineId, pocket: { not: null } }, select: { toolNumber: true } });
  const mark = { select: { rtaDefinition: { select: { changerSize: true } } } } as const;
  const slots = await tx.toolSlot.findMany({ where: { machineId, toolNumber: { in: isIn.map((r) => r.toolNumber) } }, select: { id: true, toolNumber: true, kind: true, rtaBuild: mark } });
  const recent = { createdAt: { gte: new Date(Date.now() - RECENT_MS) } };
  const flex = slots.filter((s) => s.kind === "FLEX");
  const events = await tx.slotEvent.findMany({
    where: { slotId: { in: flex.map((s) => s.id) }, ...recent, OR: [{ type: { in: ["POCKET_IN", "MEASURED"] } }, { type: "RELEASE", source: "plan" }] },
    select: { slotId: true, type: true, rtaBuild: mark },
    orderBy: { createdAt: "desc" },
  });
  // A job tool stays in after its changeover is over, and its slot never says what it is: the last
  // line that was done under its number does, also in a cancelled one.
  const jobTools = flex.length === 0 ? [] : await tx.changeoverLine.findMany({
    where: { toolNumber: { in: flex.map((s) => s.toolNumber) }, status: "DONE", plan: { machineId, ...recent } },
    select: { toolNumber: true, toolJson: true, rtaDefinition: { select: { changerSize: true } } },
    orderBy: { plan: { createdAt: "desc" } },
    distinct: ["toolNumber"],
  });
  const isLarge = (b: { rtaDefinition: { changerSize: ChangerSize | null } } | null | undefined) => b?.rtaDefinition.changerSize === "LARGE";
  const large = new Set<number>();
  for (const s of slots) {
    const own = events.filter((e) => e.slotId === s.id);
    const wentIn = own.findIndex((e) => e.type === "POCKET_IN");
    const since = wentIn === -1 ? own : own.slice(0, wentIn);
    // Any that was let go since then may never have left.
    const before = since.filter((e) => e.type === "RELEASE");
    const newIsIn = before.length === 0 || since[0].type === "MEASURED";
    // One from the library went in after it.
    const job = own[wentIn]?.rtaBuild ? undefined : jobTools.find((l) => l.toolNumber === s.toolNumber);
    if (before.some((e) => isLarge(e.rtaBuild)) || (newIsIn && isLarge(s.rtaBuild)) || (job && (job.rtaDefinition ? job.rtaDefinition.changerSize : jobToolSize(job.toolJson)) === "LARGE")) large.add(s.toolNumber);
  }
  return large;
}
