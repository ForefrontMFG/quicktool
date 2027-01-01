import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { syncFeedsQuietly } from "@/lib/feeds/store";
import { loadPlan } from "@/lib/import/load";
import { replaceCutter } from "@/lib/replace";
import { replaceCutterSchema } from "@/lib/validation";

/** Replace an RTA's cutter with the one Fusion has now: retires it and makes the RTA that takes its place. */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = replaceCutterSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pick what happens to the old cutter first." }, { status: 400 });
  const { id } = await params;
  const { plan } = await loadPlan();
  const r = await replaceCutter(id, plan, parsed.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  await syncFeedsQuietly();
  return NextResponse.json({ rtaId: r.rtaId, rtaNumber: r.rtaNumber, cuttingToolNumber: r.cuttingToolNumber, bin: r.bin });
});
