import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { setColletType } from "@/lib/rta-parts";
import { colletTypeSchema } from "@/lib/validation";

/** The collet type of one or more RTAs (standard, sealed, coolant port, tap). */
export const POST = withAuth(async (req: NextRequest) => {
  const parsed = colletTypeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pick a collet type." }, { status: 400 });
  return NextResponse.json({ saved: await setColletType(parsed.data.rtaIds, parsed.data.type) });
});
