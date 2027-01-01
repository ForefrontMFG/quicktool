import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { editHolder } from "@/lib/new-items";
import { firstIssue, newHolderSchema } from "@/lib/validation";

/** Corrects a holder made in the app, until Fusion has it. */
export const PUT = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = newHolderSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const r = await editHolder((await params).id, parsed.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
