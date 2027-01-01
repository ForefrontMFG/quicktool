"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label } from "@/components/ui/input";
import type { FeedForm } from "@/lib/feeds/form";
import { insideShare, threadLine, type Thread } from "@/lib/feeds/pocket";
import { parseLengthExpr } from "@/lib/units";

/** A thread's diameter: inches unless it says mm. */
function readThread(text: string): Thread | null {
  const mm = parseLengthExpr(text, "INCH");
  return mm !== null && mm > 0 ? { mm, inch: !/mm|cm/i.test(text) } : null;
}

/** Works out a thread mill's feed for another internal thread, and adds it as a line. */
export function ThreadFeed({ form, cutterMm, pending, error, onAdd, onCancel }: { form: FeedForm; cutterMm: number; pending: boolean; error: string | null; onAdd: (line: FeedForm) => void; onCancel: () => void }) {
  const uid = useId();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const was = readThread(from);
  const is = readThread(to);
  const result = was && is ? threadLine(form, cutterMm, was, is) : null;
  const tooSmall = [was, is].some((t) => t !== null && insideShare(cutterMm, t.mm) === null);
  const each = form.feed.by === "tooth" ? "mm/tooth" : "mm/min";
  const field = (id: string, label: string, value: string, set: (v: string) => void, first: boolean) => (
    <div className="w-56">
      <Label htmlFor={`${uid}-${id}`}>{label}</Label>
      <Input id={`${uid}-${id}`} required autoFocus={first} placeholder="0.5 or 12 mm" value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  return (
    <form
      className="rounded-[var(--radius-card)] border border-line bg-surface-sunk p-4"
      aria-label="Feed for another thread size"
      onSubmit={(e) => {
        e.preventDefault();
        if (result) onAdd(result.line);
      }}
    >
      <p className="text-sm text-ink-soft">The smaller the thread, the slower the cutter&apos;s center has to go for the same feed at its edge. Type the outside diameter of the threads, in inches unless you add mm.</p>
      <div className="mt-3 flex flex-wrap items-end gap-4">
        {field("from", "This feed is for", from, setFrom, true)}
        {field("to", "Work it out for", to, setTo, false)}
      </div>
      {result && (
        <p className="mt-3 font-mono text-sm" aria-live="polite">
          {form.feed.value} → {result.line.feed.value} {each}{" "}
          <span className="text-ink-soft">
            ({Math.round(result.share * 100)}%). At the edge: {result.edge} {each} in both.
          </span>
        </p>
      )}
      {tooSmall && <p className="mt-2 text-sm text-warning">The cutter doesn&apos;t fit in a thread that small.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending || !result}>
          Add as a line
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <FieldError>{error ?? undefined}</FieldError>
      </div>
    </form>
  );
}
