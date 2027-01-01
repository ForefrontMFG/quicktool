import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { withdrawRta } from "@/lib/new-items";

/** "It was a mistake" on an RTA made in the app. */
export const POST = withAuth<{ id: string }>(async (_req, { params }) => {
  const r = await withdrawRta((await params).id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
