"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** After the job: keep a job tool as a new RTA (assembled or as a recipe), or discard it. */
export function JobToolControls({ planId, lineId, label }: { planId: string; lineId: string; label: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(choice: "built" | "recipe" | "discard") {
    const ask = {
      built: `Keep ${label} as a new RTA, left assembled with the length the control measured?`,
      recipe: `Keep ${label} as a new RTA, taken apart (build it again when needed)?`,
      discard: `Discard ${label}? Take it apart; nothing is added to the library.`,
    }[choice];
    if (!window.confirm(ask)) return;
    setPending(true);
    setError(null);
    const res = await fetch(`/api/plans/${planId}/lines/${lineId}/job-tool`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ choice }),
    });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setError(typeof body.error === "string" ? body.error : "That didn't work.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="mt-2 print:hidden">
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => decide("built")}>
          Keep built
        </Button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => decide("recipe")}>
          Keep recipe
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => decide("discard")}>
          Discard
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
