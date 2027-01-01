"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/**
 * "Mark built" / "Mark taken apart" for one RTA. While its build waits for a
 * touch-off and the control has a length in its slot, "It's touched off" says
 * that length is this build's (the poller can't see a touch-off that reads the same).
 */
export function BuildControls({
  rtaId,
  built,
  rtaLabel,
  touchedOff = null,
  hasInserts = false,
  sameBodyBuiltIn = [],
}: {
  rtaId: string;
  built: boolean;
  rtaLabel: string;
  touchedOff?: { toolNumber: number; lengthMm: number } | null;
  /** A body with inserts: "New inserts" starts a new build. */
  hasInserts?: boolean;
  /** Built RTAs on the same body, which may be the one in your hand. */
  sameBodyBuiltIn?: string[];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(kind: "build" | "teardown" | "touched-off" | "new-inserts") {
    const question =
      kind === "touched-off"
        ? `Only if you touched this build off. The control has ${touchedOff!.lengthMm.toFixed(3)} mm for T${touchedOff!.toolNumber}. Use it as ${rtaLabel}'s length?`
        : kind === "teardown"
          ? `Mark ${rtaLabel} taken apart? Its build ends and its slot is released; its length and wear stay in the history.`
          : kind === "new-inserts"
            ? `Did you put fresh inserts in ${rtaLabel}, or turn them to a new edge? Its length and wear start over, and it has to be touched off before it's used.`
            : `${sameBodyBuiltIn.length > 0 ? `${sameBodyBuiltIn.join(" and ")} is built on the same body. If it's the same one, mark that taken apart first.\n\n` : ""}Mark ${rtaLabel} built? A new build starts with no trusted length and zero wear; touch it off to measure it.`;
    if (!window.confirm(question)) return;
    setPending(true);
    setError(null);
    const res = await fetch(`/api/rtas/${rtaId}/builds`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(kind === "touched-off" ? { action: kind, lengthMm: touchedOff!.lengthMm } : { action: kind }),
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
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        {built && touchedOff && (
          <Button variant="primary" size="sm" disabled={pending} onClick={() => act("touched-off")}>
            It&apos;s touched off
          </Button>
        )}
        {built && hasInserts && (
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => act("new-inserts")}>
            New inserts
          </Button>
        )}
        <Button variant={built ? "secondary" : "primary"} size="sm" disabled={pending} onClick={() => act(built ? "teardown" : "build")}>
          {pending ? "Saving…" : built ? "Mark taken apart" : "Mark built"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
