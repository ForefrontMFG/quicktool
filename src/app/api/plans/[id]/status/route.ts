import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { cancelDraft, closePlan, startLoading } from "@/lib/changeover/store";
import { planActionSchema } from "@/lib/validation";

/** Start loading, close (done) or cancel a changeover plan; cancelDraft only while nothing has started. */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const { id } = await params;
  const parsed = planActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const { action } = parsed.data;
  const r =
    action === "start"
      ? await startLoading(id)
      : action === "cancelDraft"
        ? await cancelDraft(id)
        : await closePlan(id, action === "close" ? "DONE" : "CANCELLED");
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
