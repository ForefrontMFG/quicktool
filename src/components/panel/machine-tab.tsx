"use client";

import { useEffect, useState } from "react";
import { ChangerSizeBadge } from "@/components/status-badge";
import { SlotFlags } from "@/components/machine-parts";
import { Heading, Message, errorText } from "@/components/panel/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MachineSummary, SummaryTool } from "@/lib/machine/summary";
import { askApp } from "@/lib/panel/bridge";
import { formatMm } from "@/lib/units";

const REFRESH_MS = 15_000;

const label = (t: SummaryTool) => (t.probe ? "Probe" : (t.name ?? "Job tool or not in the library"));

const matches = (t: SummaryTool, q: string) =>
  q === "" || `t${t.toolNumber} ${t.rtaNumber !== null ? `#${t.rtaNumber}` : ""} ${label(t)}`.toLowerCase().includes(q);

export function MachineTab({ openPage }: { openPage: (path: string) => void }) {
  const [machine, setMachine] = useState<MachineSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let live = true;
    const load = () =>
      askApp<MachineSummary>("GET", "/api/v1/machine").then(
        (m) => {
          if (!live) return;
          setMachine(m);
          setError(null);
        },
        (e) => live && setError(errorText(e)),
      );
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const tools = machine?.tools.filter((t) => matches(t, q.trim().toLowerCase())) ?? [];
  return (
    <>
      <Heading title={machine?.name ?? "Machine"}>
        {machine && `${machine.tools.length} of ${machine.places} places filled`}
        {machine?.lastReadAt && ` · read ${new Date(machine.lastReadAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}`}
      </Heading>
      {error && (
        <Message tone="danger">
          <p>{error}</p>
        </Message>
      )}
      {machine?.stale && (
        <Message tone="warning">
          <p>The machine hasn&apos;t been read for over 5 minutes, so this list may be out of date.</p>
        </Message>
      )}
      <div className="mb-3 flex gap-2">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tool" aria-label="Find a tool in the machine" className="h-8 min-w-0 flex-1" />
        <Button size="sm" variant="secondary" onClick={() => openPage("/machine")}>
          Full view
        </Button>
      </div>
      {machine && machine.attentionElsewhere > 0 && (
        <p className="mb-2 text-xs text-ink-soft">
          {machine.attentionElsewhere} tool{machine.attentionElsewhere === 1 ? "" : "s"} out of the changer also need{machine.attentionElsewhere === 1 ? "s" : ""} a look: see the full view.
        </p>
      )}
      {machine && tools.length === 0 && <p className="text-sm text-ink-soft">{q ? "No tool in the machine matches." : "The control shows no tools."}</p>}
      {tools.length > 0 && (
        <ul className="divide-y divide-line rounded-[var(--radius-control)] border border-line bg-surface">
          {tools.map((t) => (
            <li key={t.toolNumber} className="flex gap-2 px-2.5 py-1.5 text-xs">
              <span className="w-9 shrink-0 font-mono font-semibold text-ink">T{t.toolNumber}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words text-ink">{label(t)}</span>
                <span className="block text-ink-soft">
                  {t.pocket === "SPINDLE" ? "In the spindle" : `Pocket ${t.pocket}`}
                  {t.lengthMm !== null && ` · ${formatMm(t.lengthMm)}`}
                </span>
                {t.extension && <Badge tone="accent">{t.extension}</Badge>}
                <ChangerSizeBadge size={t.changerSize} />
                <SlotFlags flags={t.attention} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
