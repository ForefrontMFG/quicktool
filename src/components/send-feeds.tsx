"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/input";
import { LINE_MATERIALS, lineMaterialLabel } from "@/lib/materials";

/** The send goes on without the page, so nobody knows how far it got. */
export const LOST = "The app stopped answering, so some of it may be in Fusion already. Press Read Fusion again on the Fusion import page: after that, this page shows what's really left.";

type Sent = { sent: number; backup: string; problems: string[] };

/** Sends the RTA's changes as they're shown. Asks once more first: it writes to the real library. */
export function SendFeeds({ rtaId, changesKey, count }: { rtaId: string; changesKey: string | null; count: number }) {
  const router = useRouter();
  const { save, pending, error } = useSave(LOST);
  const [sure, setSure] = useState(false);
  const [done, setDone] = useState<Sent | null>(null);

  async function send() {
    setDone(null);
    const r = await save<Sent>("POST", `/api/rtas/${rtaId}/feeds/send`, { key: changesKey });
    setSure(false);
    if (r) setDone(r);
    else router.refresh();
  }

  return (
    <div className="mt-4">
      {changesKey !== null &&
        (sure ? (
          <div className="rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="font-medium text-ink">Close Fusion&apos;s Tool Library window first.</p>
            <p className="mt-1 text-ink-soft">
              This changes this tool&apos;s presets in Standard Tools, and nothing else. Its library is copied first. Programs you&apos;ve already made keep the numbers they have.
            </p>
            <div className="mt-3 flex gap-2">
              <Button disabled={pending} onClick={() => void send()}>
                {pending ? "Sending…" : "It's closed, send"}
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setSure(false)}>
                Not now
              </Button>
            </div>
          </div>
        ) : (
          <Button disabled={pending} onClick={() => setSure(true)}>
            Send {count === 1 ? "this change" : `these ${count} changes`} to Fusion
          </Button>
        ))}
      <FieldError>{error ?? undefined}</FieldError>
      {done && (
        <div role="status" className="mt-3 text-sm">
          <p className="text-ink">
            {done.sent === 1 ? "1 change is" : `${done.sent} changes are`} in Fusion. The copy from before is in {done.backup}.
          </p>
          {done.problems.map((p) => (
            <p key={p} className="mt-1 text-danger">
              {p}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** For a line that took over a change made in Fusion. */
export function SettleFollowed({ rtaId, lineId, isNew }: { rtaId: string; lineId: string; isNew: boolean }) {
  const { save, pending, error } = useSave();
  const settle = (keep: "fusion" | "before") => void save("PUT", `/api/rtas/${rtaId}/feeds/${lineId}`, { action: "followed", keep });
  return (
    <span className="shrink-0 text-right">
      <Button size="sm" variant="secondary" disabled={pending} onClick={() => settle("fusion")}>
        That&apos;s right
      </Button>{" "}
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => settle("before")}>
        {isNew ? "Delete it" : "Go back"}
      </Button>
      <FieldError>{error ?? undefined}</FieldError>
    </span>
  );
}

/** Says the material of a line whose name in Fusion didn't. */
export function SetMaterial({ rtaId, lineId }: { rtaId: string; lineId: string }) {
  const { save, pending, error } = useSave();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {LINE_MATERIALS.map((material) => (
        <Button key={material} size="sm" variant="secondary" disabled={pending} onClick={() => void save("PUT", `/api/rtas/${rtaId}/feeds/${lineId}`, { action: "material", material })}>
          {lineMaterialLabel(material)}
        </Button>
      ))}
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}
