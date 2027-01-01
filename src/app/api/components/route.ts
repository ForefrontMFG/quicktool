import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { addPart } from "@/lib/parts";
import { addPartSchema, firstIssue } from "@/lib/validation";

/** Adds a part by hand. */
export const POST = withAuth(async (req: NextRequest) => {
  const parsed = addPartSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 });
  const r = await addPart(parsed.data.kind, parsed.data.part);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ id: r.id });
});
