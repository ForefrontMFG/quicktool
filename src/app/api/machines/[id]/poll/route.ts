import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { pollMachine } from "@/lib/machine/poll";

/** "Read now": one MTConnect read of this machine (read-only toward the control). */
export const POST = withAuth<{ id: string }>(async (_req, { params }) => {
  const { id } = await params;
  if (!(await db.machine.findUnique({ where: { id }, select: { id: true } }))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const r = await pollMachine(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 });
  return NextResponse.json({ changes: r.changes.length, readAt: r.readAt });
});
