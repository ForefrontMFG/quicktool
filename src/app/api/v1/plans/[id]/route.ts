import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { planForAddIn } from "@/lib/changeover/addin";

/** A plan as the add-in reads it for Prepare: each document tool's slot. */
export const GET = withAuth<{ id: string }>(async (_req, { params }) => {
  const { id } = await params;
  const plan = await planForAddIn(id);
  if (!plan) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(plan);
});
