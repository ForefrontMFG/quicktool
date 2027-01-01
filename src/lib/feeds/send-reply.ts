import "server-only";
import { NextResponse } from "next/server";
import { FusionNotReachable } from "@/lib/fusion/run-script";
import { sendChanges, type SendScope } from "./send";

/** Sends, and answers what happened. An error here is from before anything was written. */
export async function sendReply(scope: SendScope, key: string): Promise<NextResponse> {
  try {
    const r = await sendChanges(scope, key);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (err) {
    if (err instanceof FusionNotReachable) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error("sending feeds and speeds failed", err);
    return NextResponse.json(
      { error: "It stopped before anything was sent, so Fusion is as it was. Details are in the server log." },
      { status: 502 },
    );
  }
}
