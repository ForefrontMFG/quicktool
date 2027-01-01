import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { getPlan } from "@/lib/changeover/store";
import { changeoverLabel } from "@/lib/labels/changeover-label";
import { printChangeoverLabel } from "@/lib/labels/print-tag";

/** Prints the changeover's steps on the QL-600. */
export const POST = withAuth<{ id: string }>(async (_req, { params }) => {
  const plan = await getPlan((await params).id);
  if (!plan) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const l = changeoverLabel({ ...plan, removals: (plan.removals as { toolNumber: number }[] | null) ?? [] });
  if ("error" in l) return NextResponse.json({ error: l.error }, { status: 409 });
  const done = await printChangeoverLabel(l.label);
  return done.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: done.error }, { status: 409 });
});
