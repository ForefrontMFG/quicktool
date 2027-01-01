import "server-only";
import { extensionLabel } from "@/lib/extensions";
import { insertLabel } from "@/lib/inserts";
import { changerFor } from "@/lib/changeover/changer";
import { ALREADY_DONE, ALREADY_IN, CONFIRMED } from "@/lib/changeover/job-tools";
import { toolShape } from "@/lib/changeover/prepare";
import { countOpenPlansWithoutId, getPlan, jobToolsMaybeIn, openPlanIds } from "@/lib/changeover/store";
import { fusionLengthMm } from "@/lib/fusion/document-tool";

export type AddInPlan = NonNullable<Awaited<ReturnType<typeof planForAddIn>>>;

/** The document's newest open plan (the Fusion panel picks it up again), and how many others are open for it. */
export async function openPlanForDocument(documentId: string, documentName: string | null) {
  const [newest, ...older] = await openPlanIds(documentId);
  const withoutId = documentName ? await countOpenPlansWithoutId(documentName) : 0;
  return { plan: newest ? await planForAddIn(newest) : null, olderOpen: older.length + withoutId };
}

/**
 * The plan as the Tool Swap add-in uses it: per document tool, the slot to
 * write (T = H = D) and what happens to it. Prepare refuses while a tool has
 * no slot or the plan has errors.
 */
export async function planForAddIn(planId: string) {
  const plan = await getPlan(planId);
  if (!plan) return null;
  // Once the numbers are written, the document's aren't the ones Check saw any more.
  const asking = plan.status === "DRAFT" && !plan.preparedAt;
  const unknown = plan.lines.filter(
    (l) =>
      asking && l.action === "JOB_BUILD" && l.status === "OPEN" && l.toolJson && l.documentToolNumber !== null && !l.notes.includes(CONFIRMED) &&
      plan.lines.filter((x) => x.documentToolNumber === l.documentToolNumber).length === 1,
  );
  const [inMachine, changer] = await Promise.all([jobToolsMaybeIn(plan, unknown.map((l) => l.documentToolNumber!)), changerFor(plan)]);
  return {
    id: plan.id,
    title: plan.title,
    status: plan.status,
    errors: plan.errors,
    documentName: plan.documentName,
    documentId: plan.documentId,
    setups: plan.setups,
    removals: (plan.removals as { toolNumber: number; reason: string }[] | null) ?? [],
    /** Pockets nothing may be loaded into, beside a large tool. */
    keepEmpty: changer.keepEmpty,
    preparedAt: plan.preparedAt,
    readyToPrepare:
      plan.status !== "DONE" && plan.status !== "CANCELLED" && plan.errors.length === 0 && plan.lines.every((l) => l.toolNumber !== null),
    tools: plan.lines.map((l) => ({
      fusionGuid: l.fusionGuid,
      documentToolNumber: l.documentToolNumber,
      shape: l.toolJson ? toolShape(l.toolJson) : null,
      toolNumber: l.toolNumber,
      description: l.description,
      action: l.action,
      rtaNumber: l.rtaDefinition?.rtaNumber ?? null,
      status: l.status,
      notes: l.notes,
      outOfDate: l.outOfDate,
      rtaName: l.rtaDefinition?.name ?? null,
      /** "EXT 60 mm" when it has an extension. */
      extension: extensionLabel((l.rtaDefinition?.extensions ?? []).map((e) => ({ stickoutMm: e.stickoutMm.toNumber() }))),
      changerSize: changer.sizes.get(l.id) ?? null,
      /** What a large or heavy tool needs at the changer. */
      changerNotes: changer.notes.get(l.id) ?? [],
      inserts: (l.rtaDefinition?.inserts ?? []).map((i) => insertLabel(i)),
      needsBuild: l.needsBuild,
      manualTouchOff: l.manualTouchOff,
      disposition: l.disposition,
      /** The control has a tool the app doesn't know at this one's document number: is it this one? */
      maybeIn:
        unknown.includes(l) && inMachine.has(l.documentToolNumber!)
          ? { lineId: l.id, toolNumber: l.documentToolNumber!, ...inMachine.get(l.documentToolNumber!)!, fusionLengthMm: fusionLengthMm(l.toolJson) }
          : null,
      /** Taken for the one in the machine; until the numbers are written they can say it isn't. */
      canTakeBack: asking && l.action === "JOB_BUILD" && l.notes.some((x) => x.startsWith(ALREADY_IN) || x.startsWith(ALREADY_DONE)),
    })),
  };
}
