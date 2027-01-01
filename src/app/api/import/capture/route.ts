import path from "node:path";
import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { isSending, SENDING, syncFeedsQuietly } from "@/lib/feeds/store";
import { captureStandardTools } from "@/lib/fusion/capture";
import { FusionNotReachable } from "@/lib/fusion/run-script";

/** Read Fusion's Standard Tools folder again into data/standard-tools.json. Read-only toward Fusion. */
export const POST = withAuth(async () => {
  if (isSending()) return NextResponse.json({ error: SENDING }, { status: 409 });
  try {
    const { tools } = await captureStandardTools(path.join(process.cwd(), "data", "standard-tools.json"));
    await syncFeedsQuietly({ fresh: true });
    return NextResponse.json({ tools });
  } catch (err) {
    if (err instanceof FusionNotReachable) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error("fusion capture failed", err);
    return NextResponse.json({ error: "Reading Fusion failed, so the last copy is still in use. Details are in the server log." }, { status: 502 });
  }
});
