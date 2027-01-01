import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadPlan } from "@/lib/import/load";
import { importResolutionSchema } from "@/lib/validation";

/** Save (or clear) a decision on one import review item. */
export const POST = withAuth(async (req: NextRequest) => {
  const parsed = importResolutionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { reviewKey, choice, note } = parsed.data;

  if (choice === null) {
    await db.importResolution.deleteMany({ where: { reviewKey } });
    return NextResponse.json({ reviewKey, choice: null });
  }

  // Only a choice the current plan actually offers for this item.
  const { plan } = await loadPlan();
  const item = plan.review.find((i) => i.key === reviewKey);
  if (!item) {
    return NextResponse.json({ error: "That review item isn't in the current import." }, { status: 404 });
  }
  if (!item.options.some((o) => o.id === choice)) {
    return NextResponse.json({ error: "That isn't one of this item's options." }, { status: 400 });
  }

  const saved = await db.importResolution.upsert({
    where: { reviewKey },
    create: { reviewKey, choice, note },
    update: { choice, note },
  });
  return NextResponse.json({ reviewKey: saved.reviewKey, choice: saved.choice });
});
