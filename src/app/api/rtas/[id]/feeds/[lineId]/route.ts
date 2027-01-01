import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { cutOfForm } from "@/lib/feeds/form";
import { removeLine, reviewed, saveLine, setMaterial, settleFollowed, undoLine } from "@/lib/feeds/store";
import { feedLineActionSchema, firstIssue } from "@/lib/validation";

type Params = { id: string; lineId: string };

/** Changes a line, says its material, takes back a change that Fusion doesn't have yet, clears a review, or settles one that came from Fusion. */
export const PUT = withAuth<Params>(async (req: NextRequest, { params }) => {
  const parsed = feedLineActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const { id, lineId } = await params;
  const d = parsed.data;
  const r =
    d.action === "undo"
      ? await undoLine(id, lineId)
      : d.action === "reviewed"
        ? await reviewed(id, lineId)
      : d.action === "followed"
        ? await settleFollowed(id, lineId, d.keep)
      : d.action === "material"
        ? await setMaterial(id, lineId, d.material)
        : await saveLine(id, lineId, { ...cutOfForm(d.line), material: d.line.material, operation: d.line.operation, notes: d.line.notes });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});

/** Deletes a line; its preset in Fusion goes with the next send. */
export const DELETE = withAuth<Params>(async (_req: NextRequest, { params }) => {
  const { id, lineId } = await params;
  const r = await removeLine(id, lineId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
