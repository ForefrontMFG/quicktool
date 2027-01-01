"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ReviewItem } from "@/lib/import/types";

/** One import review item: what's wrong, which tools, and the decision. */
export function ReviewItemCard({ item, rtaIdByGuid }: { item: ReviewItem; rtaIdByGuid: Record<string, string> }) {
  const router = useRouter();
  const [choice, setChoice] = useState(item.resolution ?? item.suggested);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const decided = item.options.find((o) => o.id === item.resolution);

  async function save(next: string | null) {
    setPending(true);
    setError(null);
    const res = await fetch("/api/import/resolutions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewKey: item.key, choice: next }),
    });
    setPending(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(typeof body.error === "string" ? body.error : "Couldn't save that decision.");
      return;
    }
    router.refresh();
  }

  const groupName = `choice-${item.key}`;
  return (
    <li className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="font-medium text-ink">{item.title}</h3>
        {decided ? (
          <Badge tone="success">Decided</Badge>
        ) : item.blocking ? (
          <Badge tone="danger">Blocks import</Badge>
        ) : (
          <Badge tone="warning">Warning</Badge>
        )}
      </div>
      <ul className="mt-2 space-y-1 text-sm text-ink-soft">
        {item.detail.map((d, i) => (
          <li key={i}>{d}</li>
        ))}
      </ul>
      {item.tools.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-ink-soft hover:text-ink">
            {item.tools.length} tool{item.tools.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-2 columns-1 gap-6 sm:columns-2">
            {item.tools.map((t) => (
              <li key={t.guid} className="break-inside-avoid py-0.5">
                <span className="font-mono">T{t.toolNumber}</span>{" "}
                {rtaIdByGuid[t.guid] ? (
                  <Link href={`/rtas/${rtaIdByGuid[t.guid]}`} className="hover:text-accent">
                    {t.description}
                  </Link>
                ) : (
                  t.description
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {decided ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <span>
            <span className="text-ink-soft">Decision:</span> {decided.label}
          </span>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => save(null)}>
            Change
          </Button>
        </div>
      ) : (
        <fieldset className="mt-4" disabled={pending}>
          <legend className="sr-only">Decision for: {item.title}</legend>
          {item.options.length > 1 && (
            <div className="space-y-1.5">
              {item.options.map((o) => (
                <label key={o.id} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name={groupName}
                    value={o.id}
                    checked={choice === o.id}
                    onChange={() => setChoice(o.id)}
                    className="mt-1"
                  />
                  <span>
                    {o.label}
                    {o.id === item.suggested && <span className="text-ink-soft"> (suggested)</span>}
                  </span>
                </label>
              ))}
            </div>
          )}
          <Button size="sm" className="mt-3" onClick={() => save(item.options.length > 1 ? choice : item.options[0].id)}>
            {item.options.length > 1 ? "Save decision" : item.options[0].label}
          </Button>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
        </fieldset>
      )}
    </li>
  );
}
