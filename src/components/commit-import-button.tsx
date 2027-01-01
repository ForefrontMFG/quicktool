"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { count } from "@/lib/format";

type Result = { rtasLinked: number; rtasCreated: number; holdersCreated: number; cuttersCreated: number; signatureClashes: string[]; stillInReview: number };

export function CommitImportButton({ readyCount, disabled }: { readyCount: number; disabled: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function commit() {
    setPending(true);
    setMessage(null);
    const res = await fetch("/api/import/commit", { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setMessage({ tone: "error", text: typeof body.error === "string" ? body.error : "The import failed." });
      return;
    }
    const r = body as Result;
    setMessage({
      tone: "ok",
      text: `Imported ${count(r.rtasCreated, "RTA")}, ${count(r.cuttersCreated, "cutter")} and ${count(r.holdersCreated, "holder")}.${r.rtasLinked > 0 ? ` Linked ${count(r.rtasLinked, "RTA")} made in the app.` : ""}${r.signatureClashes.length > 0 ? ` Not added, because an RTA has the same parts already: ${r.signatureClashes.join(", ")}.` : ""} ${r.stillInReview} still waiting on review.`,
    });
    router.refresh();
  }

  return (
    <div>
      <Button onClick={commit} disabled={disabled || pending}>
        {pending ? "Importing…" : readyCount === 0 ? "Import" : `Import ${readyCount} ready RTA${readyCount === 1 ? "" : "s"}`}
      </Button>
      {message && (
        <p role="status" className={`mt-2 text-sm ${message.tone === "ok" ? "text-success" : "text-danger"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
