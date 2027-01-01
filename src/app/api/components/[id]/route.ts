import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { deletePart, editPart } from "@/lib/parts";
import { editPartSchema, firstIssue } from "@/lib/validation";

/** Corrects a part, or the price and location of something that came from Fusion. */
export const PUT = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = editPartSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const r = await editPart((await params).id, parsed.data.kind, parsed.data.part);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});

/** Deletes a part added by mistake; refused while anything uses it. */
export const DELETE = withAuth<{ id: string }>(async (_req: NextRequest, { params }) => {
  const r = await deletePart((await params).id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
