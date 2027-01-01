"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** Takes a fresh copy of Fusion's Standard Tools, so changes made there show up here. */
export function ReadFusionButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  async function read() {
    setPending(true);
    setMessage(null);
    const res = await fetch("/api/import/capture", { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setPending(false);
    if (!res?.ok) {
      setMessage({ text: typeof body?.error === "string" ? body.error : "The app didn't answer.", bad: true });
      return;
    }
    setMessage({ text: `Read ${body.tools} tools and holders from Fusion.`, bad: false });
    router.refresh();
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button size="sm" variant="secondary" disabled={pending} onClick={read}>
        {pending ? "Reading Fusion…" : "Read Fusion again"}
      </Button>
      {message && (
        <p role={message.bad ? "alert" : "status"} className={`text-sm ${message.bad ? "text-danger" : "text-ink-soft"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
