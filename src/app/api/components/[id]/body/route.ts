import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { joinBody, splitBody } from "@/lib/bodies";
import { bodyActionSchema, firstIssue } from "@/lib/validation";

/** Splits a cutter into a body and its inserts, or takes that back. */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = bodyActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const { id } = await params;
  const d = parsed.data;
  const r = d.action === "split" ? await splitBody(id, d) : await joinBody(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
