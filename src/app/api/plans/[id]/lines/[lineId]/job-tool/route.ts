import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { decideJobTool } from "@/lib/changeover/keep";
import { jobToolSchema } from "@/lib/validation";

const CHOICE = { built: "KEPT_BUILT", recipe: "KEPT_RECIPE", discard: "DISCARDED" } as const;

/** Keep a job tool as a new RTA (assembled or as a recipe), or discard it. */
export const POST = withAuth<{ id: string; lineId: string }>(async (req: NextRequest, { params }) => {
  const { id, lineId } = await params;
  const parsed = jobToolSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const r = await decideJobTool(id, lineId, CHOICE[parsed.data.choice]);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ rtaNumber: r.rtaNumber });
});
