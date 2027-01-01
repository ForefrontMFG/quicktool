import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { confirmTouchOff, markBuilt, markTornDown, newInserts } from "@/lib/builds";
import { buildActionSchema } from "@/lib/validation";

/** Mark an RTA built (a new build), given new inserts (the same), taken apart (ends the current build), or touched off (a build the control's length belongs to). */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const { id } = await params;
  const parsed = buildActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const d = parsed.data;
  const r =
    d.action === "touched-off"
      ? await confirmTouchOff(id, d.lengthMm)
      : d.action === "build"
        ? await markBuilt(id)
        : d.action === "new-inserts"
          ? await newInserts(id)
          : await markTornDown(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ buildSeq: r.buildSeq });
});
