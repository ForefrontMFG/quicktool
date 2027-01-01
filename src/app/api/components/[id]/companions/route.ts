import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { setCompanion } from "@/lib/parts";
import { companionSchema } from "@/lib/validation";

/** The nut, stud, screws or wrench that go with a holder, extension or body; `qty` 0 takes one off. */
export const PUT = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const parsed = companionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pick a part and how many." }, { status: 400 });
  const r = await setCompanion((await params).id, parsed.data.partId, parsed.data.qty);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
});
