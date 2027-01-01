"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/**
 * "Read now", "Use control lengths", and a quiet refresh every 30 s while the
 * page is visible, so the screen follows the poller with nobody touching it.
 */
export function MachineControls({ machineId, nominalCount }: { machineId: string; nominalCount: number }) {
  const router = useRouter();
  const [pending, setPending] = useState<"read" | "adopt" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => clearInterval(t);
  }, [router]);

  async function call(kind: "read" | "adopt") {
    if (
      kind === "adopt" &&
      !window.confirm(
        `Use the control's current length for ${nominalCount} RTA${nominalCount === 1 ? "" : "s"} still on Fusion's nominal length? They'll be marked measured (source: control).`,
      )
    ) {
      return;
    }
    setPending(kind);
    setMessage(null);
    const res = await fetch(`/api/machines/${machineId}/${kind === "read" ? "poll" : "adopt-lengths"}`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setPending(null);
    if (!res.ok) {
      setMessage({ ok: false, text: typeof body.error === "string" ? body.error : "That didn't work." });
      return;
    }
    setMessage({
      ok: true,
      text:
        kind === "read"
          ? `Read the control: ${body.changes} change${body.changes === 1 ? "" : "s"}.`
          : `${body.adopted} RTA length${body.adopted === 1 ? "" : "s"} taken from the control.`,
    });
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        {nominalCount > 0 && (
          <Button variant="secondary" disabled={pending !== null} onClick={() => call("adopt")}>
            {pending === "adopt" ? "Saving…" : `Use control lengths (${nominalCount})`}
          </Button>
        )}
        <Button disabled={pending !== null} onClick={() => call("read")}>
          {pending === "read" ? "Reading…" : "Read now"}
        </Button>
      </div>
      {message && (
        <p role="status" className={`text-sm ${message.ok ? "text-success" : "text-danger"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
