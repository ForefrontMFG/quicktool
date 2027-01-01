import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { cutOfForm } from "@/lib/feeds/form";
import { saveLine } from "@/lib/feeds/store";
import { feedLineSchema, firstIssue } from "@/lib/validation";

/** Adds a line of feeds and speeds to an RTA. Fusion gets it with the next send. */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = feedLineSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const { material, operation, notes } = parsed.data;
  const r = await saveLine((await params).id, null, { ...cutOfForm(parsed.data), material, operation, notes });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
