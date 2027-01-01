import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { handOver, keepStocking, stopStocking, takeBin } from "@/lib/bins";
import { binActionSchema } from "@/lib/validation";

/** Take over a bin, hand one over once the old cutter is used up, or stop/keep stocking a cutter. */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = binActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That isn't a bin change this app knows." }, { status: 400 });
  const { id } = await params;
  const d = parsed.data;
  const r =
    d.action === "take" ? await takeBin(id, d) : d.action === "used-up" ? await handOver(id) : d.action === "keep" ? await keepStocking(id) : await stopStocking(id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ bin: r.bin });
});
