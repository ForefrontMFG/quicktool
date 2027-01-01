import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { editRta } from "@/lib/rta-edit";
import { firstIssue, rtaEditSchema } from "@/lib/validation";

/** Saves the "Edit" form on an RTA's page. */
export const PUT = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = rtaEditSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const { collet, ...d } = parsed.data;
  const r = await editRta((await params).id, { ...d, ...(collet && { collet: { type: collet.type, sizeMm: collet.size?.mm ?? null } }) });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
