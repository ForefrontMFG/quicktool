import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { sendReply } from "@/lib/feeds/send-reply";
import { sendFeedsSchema } from "@/lib/validation";

/** Puts this RTA's changes into its presets in Fusion's Standard Tools, after copying the library. */
export const POST = withAuth<{ id: string }>(async (req: NextRequest, { params }) => {
  const { id } = await params;
  const parsed = sendFeedsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Reload the page and look at the changes again." }, { status: 400 });
  return sendReply({ rtaId: id }, parsed.data.key);
});
