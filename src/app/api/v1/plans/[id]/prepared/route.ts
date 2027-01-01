import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { clearPrepared, markPrepared } from "@/lib/changeover/store";

/** The add-in reports that Prepare wrote this plan's numbers into the document (and checked them). */
export const POST = withAuth<{ id: string }>(async (_req, { params }) => {
  const { id } = await params;
  const r = await markPrepared(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});

/** Prepare is about to write, so the plan doesn't count as prepared until it's checked again. */
export const DELETE = withAuth<{ id: string }>(async (_req, { params }) => {
  const { id } = await params;
  const r = await clearPrepared(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
