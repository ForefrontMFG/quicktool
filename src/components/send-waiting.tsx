"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FieldError } from "@/components/ui/input";
import { LOST } from "@/components/send-feeds";
import { useSave } from "@/components/use-save";
import { count } from "@/lib/format";
import type { Waiting, WaitingLibrary, WaitingLine } from "@/lib/feeds/waiting";

const WHY = {
  "not-in-fusion": "isn't in Standard Tools",
  twice: "is in Standard Tools twice: delete one of them in Fusion",
  "replace-first": "has another cutter in Fusion: replace the cutter here first",
};

type Sent = { sent: number; backup: string; problems: string[] };
/** What's about to be sent, as it was shown when the button was pressed. */
type Batch = { libraries: string[]; key: string; says: string };

const KIND = { add: "New", change: "Changed", remove: "Deleted" };

/** Everything Fusion doesn't have yet, sent a library at a time or all at once. Asks once more first: it writes to the real libraries. */
export function SendWaiting({ waiting }: { waiting: Waiting }) {
  const router = useRouter();
  const { save, pending, error } = useSave(LOST);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [done, setDone] = useState<Sent | null>(null);

  async function send({ libraries, key }: Batch) {
    setDone(null);
    const r = await save<Sent>("POST", "/api/feeds/send", { libraries, key });
    setBatch(null);
    if (r) setDone(r);
    else router.refresh();
  }
  const ask = (b: Batch) => {
    setDone(null);
    setBatch(b);
  };
  const all = { libraries: waiting.libraries.map((l) => l.url), key: waiting.key, says: `${count(waiting.count, "change")} in ${waiting.libraries.length === 1 ? "1 library" : `${waiting.libraries.length} libraries`}` };

  return (
    <>
      <div className="mt-4">
        {batch ? (
          <div className="rounded-[var(--radius-card)] border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="font-medium text-ink">Close Fusion&apos;s Tool Library window first.</p>
            <p className="mt-1 text-ink-soft">
              This sends {batch.says}. It changes presets in Standard Tools, and nothing else. Each library is copied first. Programs you&apos;ve already made keep
              the numbers they have. Leave Fusion alone until it&apos;s done, usually within a minute.
            </p>
            <div className="mt-3 flex gap-2">
              <Button disabled={pending} onClick={() => void send(batch)}>
                {pending ? "Sending…" : "It's closed, send"}
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setBatch(null)}>
                Not now
              </Button>
            </div>
          </div>
        ) : (
          waiting.count > 0 && <Button onClick={() => ask(all)}>Send {waiting.count === 1 ? "it" : `all ${waiting.count}`} to Fusion</Button>
        )}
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

      {waiting.starting > 0 && (
        <p className="mt-4 text-sm text-warning">
          {waiting.starting === 1 ? "1 of these is a starting point" : `${waiting.starting} of these are starting points`} nobody has cut with yet. Fusion doesn&apos;t show that.
        </p>
      )}
      {waiting.leftOut.length > 0 && (
        <div className="mt-4 text-sm">
          <p className="text-warning">Feeds that can&apos;t be sent:</p>
          <ul>
            {waiting.leftOut.map((r) => (
              <li key={r.rtaId} className="text-ink-soft">
                <Link href={`/rtas/${r.rtaId}`} className="text-ink hover:underline">
                  #{r.rtaNumber ?? "—"} {r.rtaName}
                </Link>{" "}
                {WHY[r.why]}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ul className="mt-6 space-y-3">
        {waiting.libraries.map((l) => (
          <Library key={l.url} library={l} disabled={pending || batch !== null} onSend={() => ask({ libraries: [l.url], key: l.key, says: `${count(l.count, "change")} in ${l.name}` })} />
        ))}
      </ul>
    </>
  );
}

function Library({ library, disabled, onSend }: { library: WaitingLibrary; disabled: boolean; onSend: () => void }) {
  const lines = library.tools.flatMap((t) => t.lines);
  const of = (kind: WaitingLine["kind"]) => lines.filter((l) => l.kind === kind).length;
  const cuts = lines.filter((l) => l.cuts).length;
  return (
    <li>
      <Card>
        <CardContent className="pt-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-medium text-ink">{library.name}</h2>
              <p className="mt-0.5 text-sm text-ink-soft">
                {[count(library.tools.length, "tool"), of("change") > 0 && `${of("change")} changed`, of("add") > 0 && `${of("add")} new`, of("remove") > 0 && `${of("remove")} deleted`].filter(Boolean).join(" · ")}
              </p>
              {cuts > 0 && <p className="mt-0.5 text-sm text-warning">{cuts === 1 ? "1 runs" : `${cuts} run`} at another speed, feed or coolant</p>}
            </div>
            <Button size="sm" variant="secondary" disabled={disabled} onClick={onSend}>
              Send this library
            </Button>
          </div>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-medium text-accent">What changes</summary>
            <ul className="mt-2 divide-y divide-line">
              {library.tools.map((t) => (
                <li key={t.rtaId} className="py-2">
                  <Link href={`/rtas/${t.rtaId}`} className="font-medium text-ink hover:underline">
                    <span className="font-mono">#{t.rtaNumber ?? "—"}</span> {t.name}
                  </Link>
                  <ul className="mt-1 space-y-1">
                    {t.lines.map((w) => (
                      <li key={w.id} className="text-ink-soft">
                        <span className="text-ink">{w.name}</span> <Badge tone={w.cuts || w.kind === "remove" ? "warning" : "neutral"}>{KIND[w.kind]}</Badge>{" "}
                        <span className="font-mono text-xs">{w.says.join(" · ")}</span>
                        {w.doubt && <span className="block text-xs text-warning">{w.doubt}</span>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </details>
        </CardContent>
      </Card>
    </li>
  );
}
