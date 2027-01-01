import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { setSpindleCap } from "@/lib/feeds/store";
import { firstIssue, spindleCapSchema } from "@/lib/validation";

/** The fastest the machine may turn. Only a setting in this app: nothing goes to the control. */
export const PUT = withAuth<{ id: string }>(async (req, { params }) => {
  const parsed = spindleCapSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const r = await setSpindleCap((await params).id, parsed.data.maxSpindleRpm);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
});
