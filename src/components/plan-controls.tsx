"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** Start loading / close / cancel / print, and a quiet refresh while loading. */
export function PlanControls({
  planId,
  status,
  canStart,
}: {
  planId: string;
  status: string;
  canStart: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status !== "LOADING") return;
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), 15_000);
    return () => clearInterval(t);
  }, [status, router]);

  async function act(action: "start" | "close" | "cancel") {
    const ask = {
      start: "Start loading? The slot numbers become final: run Prepare in Fusion first, then build and load.",
      close: "Close this plan? Its flex slots become free for later jobs; guests keep their offsets.",
      cancel: "Cancel this plan? Its flex slots are released.",
    }[action];
    if (!window.confirm(ask)) return;
    setPending(true);
    setError(null);
    const res = await fetch(`/api/plans/${planId}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setError(typeof body.error === "string" ? body.error : "That didn't work.");
      return;
    }
    router.refresh();
  }

  const open = status === "DRAFT" || status === "LOADING" || status === "VERIFIED";
  return (
    <div className="flex flex-col items-end gap-2 print:hidden">
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          Print sheet
        </Button>
        {status === "DRAFT" && (
          <Button size="sm" disabled={pending || !canStart} onClick={() => act("start")}>
            Start loading
          </Button>
        )}
        {(status === "LOADING" || status === "VERIFIED") && (
          <Button size="sm" disabled={pending} onClick={() => act("close")}>
            Close plan
          </Button>
        )}
        {open && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => act("cancel")}>
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
