import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { sendReply } from "@/lib/feeds/send-reply";
import { sendLibrariesSchema } from "@/lib/validation";

/** Puts every change that waits in these libraries into Fusion's Standard Tools. */
export const POST = withAuth(async (req: NextRequest) => {
  const parsed = sendLibrariesSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Reload the page and look at the changes again." }, { status: 400 });
  return sendReply({ libraries: parsed.data.libraries }, parsed.data.key);
});
