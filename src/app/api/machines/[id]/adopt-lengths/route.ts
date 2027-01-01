import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { adoptControlLengths } from "@/lib/machine/poll";

/** Take the control's current lengths for every build still on Fusion's nominal length. */
export const POST = withAuth<{ id: string }>(async (_req, { params }) => {
  const { id } = await params;
  if (!(await db.machine.findUnique({ where: { id }, select: { id: true } }))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(await adoptControlLengths(id));
});
