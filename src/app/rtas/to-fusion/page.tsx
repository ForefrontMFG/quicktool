import Link from "next/link";
import { SendWaiting } from "@/components/send-waiting";
import { requireStaff } from "@/lib/auth";
import { count } from "@/lib/format";
import { waitingForFusion } from "@/lib/feeds/waiting";

// Read on every visit: there's nothing in the request to say so any more.
export const dynamic = "force-dynamic";

export default async function ToFusionPage() {
  await requireStaff();
  const waiting = await waitingForFusion();
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/rtas" className="text-sm text-accent hover:underline">
        Rotating tool assemblies
      </Link>
      <h1 className="mt-1 text-2xl font-semibold text-ink">Feeds and speeds to send to Fusion</h1>
      <p className="mt-1 text-sm text-ink-soft">
        {waiting.count === 0 ? (waiting.leftOut.length === 0 ? "Fusion has everything." : "Fusion has everything that can be sent.") : `${count(waiting.count, "change")} on ${count(waiting.tools, "tool")} ${waiting.count === 1 ? "isn't" : "aren't"} in Standard Tools yet.`}
      </p>
      <SendWaiting waiting={waiting} />
    </div>
  );
}
