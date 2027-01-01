import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { addHolder } from "@/lib/new-items";
import { firstIssue, newHolderSchema } from "@/lib/validation";

/** Adds a holder that Fusion doesn't have yet. */
export const POST = withAuth(async (req: NextRequest) => {
  const parsed = newHolderSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const r = await addHolder(parsed.data);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ id: r.id });
});
