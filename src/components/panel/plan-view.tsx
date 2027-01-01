"use client";

import { useState } from "react";
import { ConfirmButton, Heading, Message, OlderOpen } from "@/components/panel/parts";
import { ChangerSizeBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Act, Say } from "@/components/panel/tool-swap-tab";
import type { AddInPlan } from "@/lib/changeover/addin";
import type { DocumentRead, PrepareEdit } from "@/lib/changeover/prepare";
import { askApp, askFusion } from "@/lib/panel/bridge";
import { planGroups, shownAction, undecided } from "@/lib/panel/plan-groups";
import { previewPrepare, writePrepare, type PrepareDeps, type PreparePreview } from "@/lib/panel/prepare-flow";

const STATUS: Record<string, { label: string; tone: "neutral" | "accent" | "success" }> = {
  DRAFT: { label: "Checked", tone: "neutral" },
  LOADING: { label: "Loading the machine", tone: "accent" },
  VERIFIED: { label: "Machine ready", tone: "success" },
};

const deps = (planId: string): PrepareDeps => ({
  plan: () => askApp<AddInPlan>("GET", `/api/v1/plans/${planId}`),
  readLibrary: () => askFusion<DocumentRead>("library"),
  apply: (doc: DocumentRead, edits: PrepareEdit[]) => askFusion("apply", { documentName: doc.documentName, documentId: doc.documentId ?? null, edits }),
  clearPrepared: () => askApp("DELETE", `/api/v1/plans/${planId}/prepared`),
  markPrepared: () => askApp("POST", `/api/v1/plans/${planId}/prepared`),
});

/** One open changeover: its tools, and the next thing to do with it. */
export function PlanView({
  plan,
  olderOpen,
  busy,
  act,
  openPage,
  onCheckAgain,
  readDepths,
  depths,
  children,
}: {
  plan: AddInPlan;
  olderOpen: number;
  busy: string | null;
  act: Act;
  openPage: (path: string) => void;
  onCheckAgain: (say?: Say) => void;
  /** Reads the cutting depths again. Never throws. */
  readDepths: () => Promise<void>;
  /** The cutting depths, above the tools. */
  depths: React.ReactNode;
  /** Errors and what the last action said. */
  children: React.ReactNode;
}) {
  const [preview, setPreview] = useState<PreparePreview | null>(null);

  const draft = plan.status === "DRAFT";
  const loading = plan.status === "LOADING" || plan.status === "VERIFIED";
  const done = plan.tools.filter((t) => t.status === "DONE").length;
  const toDecide = undecided(plan.tools).length;
  const s = STATUS[plan.status] ?? STATUS.DRAFT;

  const look = () =>
    act("Reading the document…", async () => {
      setPreview(await previewPrepare(deps(plan.id)));
      await readDepths();
      return null;
    });

  const write = (shown: PreparePreview) =>
    act("Writing the numbers…", async () => {
      const r = await writePrepare(deps(plan.id), shown);
      if (r.state === "changed") {
        setPreview(r.preview);
        return { tone: "warning", lines: ["Something changed since you looked, so nothing was written. Check the list again."] };
      }
      setPreview(null);
      const numbers = r.state === "failed" ? "" : `${r.written} tool number${r.written === 1 ? "" : "s"}`;
      if (r.state === "failed") {
        return { tone: "danger", lines: [...r.issues, "Don't save or post yet. Undo in Fusion, or press Prepare again to see what's left."] };
      }
      if (r.state === "unrecorded") {
        return { tone: "warning", lines: [`Wrote and checked ${numbers}, but the app couldn't note it: ${r.error}`, "Press Prepare again before you start the changeover."] };
      }
      await readDepths(); // the document has the new numbers now
      return { tone: "success", lines: [r.written === 0 ? "The numbers were already right." : `Wrote ${numbers} and checked them. Save the document, then post.`] };
    });

  const start = () =>
    act("Starting…", async () => {
      setPreview(null);
      await askApp("POST", `/api/plans/${plan.id}/status`, { action: "start" });
      return { tone: "success", lines: ["Started. Tools tick off here as the machine shows them."] };
    });

  const printLabel = () =>
    act("Printing the label…", async () => {
      await askApp("POST", `/api/plans/${plan.id}/label`);
      return { tone: "success", lines: ["Label sent to the QL-600."] };
    });

  const end = (action: "close" | "cancel") =>
    act(action === "close" ? "Finishing…" : "Cancelling…", async () => {
      await askApp("POST", `/api/plans/${plan.id}/status`, { action });
      return null;
    });

  return (
    <>
      <Heading title="Tool swap">{plan.title}</Heading>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
        <Badge tone={s.tone}>{s.label}</Badge>
        {loading && (
          <span>
            {done} of {plan.tools.length} tools done
          </span>
        )}
        {draft && <span>{plan.preparedAt ? "Numbers written to Fusion" : "Numbers not written yet"}</span>}
      </div>
      {children}
      {plan.errors.length > 0 && (
        <Message tone="danger">
          {plan.errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </Message>
      )}
      <OlderOpen count={olderOpen} openPage={openPage} />
      {preview && <Preview preview={preview} busy={busy} onWrite={() => void write(preview)} onHide={() => setPreview(null)} />}

      <div className="mb-4 flex flex-wrap gap-2">
        {busy && (
          <p role="status" className="w-full text-xs text-ink-soft">
            {busy}
          </p>
        )}
        {!preview && plan.errors.length === 0 && (
          <Button size="sm" variant={draft && !plan.preparedAt ? "primary" : "secondary"} disabled={busy !== null} onClick={() => void look()}>
            Prepare
          </Button>
        )}
        {draft && !preview && plan.errors.length === 0 && (
          <ConfirmButton
            confirm="Start"
            variant={plan.preparedAt ? "primary" : "secondary"}
            disabled={busy !== null}
            onConfirm={() => void start()}
            ask={
              <>
                <p>Start when the machine is ready for this job. The tool numbers become final.</p>
                {!plan.preparedAt && (
                  <p className="text-danger">The numbers haven&apos;t been written to Fusion. A program posted without them can call the wrong tool.</p>
                )}
              </>
            }
          >
            Start changeover
          </ConfirmButton>
        )}
        {loading && toDecide > 0 && (
          <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => openPage(`/changeovers/${plan.id}`)}>
            Keep or discard {toDecide} job tool{toDecide === 1 ? "" : "s"}
          </Button>
        )}
        {loading && toDecide === 0 && (
          <ConfirmButton
            confirm="Finish"
            variant={plan.status === "VERIFIED" ? "primary" : "secondary"}
            disabled={busy !== null}
            onConfirm={() => void end("close")}
            ask={<p>Finish once the job has run. Its T2 to T20 numbers become free for the next job.</p>}
          >
            Finish job
          </ConfirmButton>
        )}
        {draft &&
          (plan.preparedAt ? (
            <ConfirmButton
              confirm="Check again"
              variant="secondary"
              disabled={busy !== null}
              onConfirm={() => onCheckAgain()}
              ask={<p>Replaces this check. The tool numbers can change, so Prepare and post again afterwards.</p>}
            >
              Check again
            </ConfirmButton>
          ) : (
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => onCheckAgain()}>
              Check again
            </Button>
          ))}
        {plan.errors.length === 0 && (
          <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void printLabel()}>
            Print label
          </Button>
        )}
        <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => openPage(`/changeovers/${plan.id}`)}>
          Full view
        </Button>
        <ConfirmButton
          confirm="Cancel it"
          variant="ghost"
          disabled={busy !== null}
          onConfirm={() => void end("cancel")}
          ask={<p>Cancels this changeover and frees its tool numbers. Nothing changes in Fusion or on the machine.</p>}
        >
          Cancel changeover
        </ConfirmButton>
      </div>

      {depths}

      <MaybeIn tools={plan.tools} busy={busy !== null} onKeep={(alreadyIn) => onCheckAgain({ alreadyIn })} />

      {plan.keepEmpty.length > 0 && (
        <Message tone="warning">
          {plan.keepEmpty.map((k) => (
            <p key={k}>{k}</p>
          ))}
        </Message>
      )}

      {plan.removals.length > 0 && plan.status !== "VERIFIED" && (
        <section className="mb-4">
          <h2 className="mb-1 text-xs font-semibold text-ink-soft">Take out</h2>
          <ul className="divide-y divide-line rounded-[var(--radius-control)] border border-line bg-surface">
            {plan.removals.map((r) => (
              <li key={r.toolNumber} className="flex gap-2 px-2.5 py-1.5 text-xs">
                <span className="w-9 shrink-0 font-mono font-semibold text-ink">T{r.toolNumber}</span>
                <span className="text-ink-soft">{r.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {planGroups(plan.tools).map((g) => (
        <section key={g.action} className="mb-4">
          <h2 className="mb-1 text-xs font-semibold text-ink-soft">{g.label}</h2>
          <ul className="divide-y divide-line rounded-[var(--radius-control)] border border-line bg-surface">
            {g.lines.map((t, i) => (
              <li key={i} className="flex gap-2 px-2.5 py-1.5 text-xs">
                <span className="w-9 shrink-0 font-mono font-semibold text-ink">{t.toolNumber === null ? "—" : `T${t.toolNumber}`}</span>
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block break-words text-ink">{t.rtaName ?? t.description}</span>
                  {t.inserts.length > 0 && <span className="block text-ink-soft">Inserts: {t.inserts.join(", ")}</span>}
                  <span className="flex flex-wrap gap-1">
                    {t.extension && <Badge tone="accent">{t.extension}</Badge>}
                    <ChangerSizeBadge size={t.changerSize} />
                    {loading && t.status === "DONE" && <Badge tone="success">Done</Badge>}
                    {t.needsBuild && t.action !== "JOB_BUILD" && <Badge tone="warning">Build first</Badge>}
                    {t.manualTouchOff && shownAction(t) === "JOB_BUILD" && <Badge tone="warning">Then touch off</Badge>}
                    {t.outOfDate && <Badge tone="warning">Out of date</Badge>}
                  </span>
                  {t.outOfDate && <span className="block text-ink-soft">{t.outOfDate}</span>}
                  {t.changerNotes.map((n) => (
                    <span key={n} className="block text-warning">
                      {n}
                    </span>
                  ))}
                  {t.notes.map((n) => (
                    <span key={n} className="block text-ink-soft">
                      {n}
                    </span>
                  ))}
                  {t.canTakeBack && (
                    <button
                      type="button"
                      className="text-ink-soft underline disabled:opacity-50"
                      disabled={busy !== null}
                      onClick={() => onCheckAgain({ notIn: [{ fusionGuid: t.fusionGuid, toolNumber: t.toolNumber! }] })}
                    >
                      It isn&apos;t
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Job tools whose document number has a tool the app doesn't know: the person can say it's this one, and it keeps its number. */
function MaybeIn({ tools, busy, onKeep }: { tools: AddInPlan["tools"]; busy: boolean; onKeep: (picked: NonNullable<Say["alreadyIn"]>) => void }) {
  // A tick is for the length it was made at: the list refreshes, and another tool can come in under the same number.
  const [picked, setPicked] = useState<string[]>([]);
  const id = (a: { toolNumber: number; lengthMm: number }) => `${a.toolNumber} ${a.lengthMm}`;
  const asked = tools.flatMap((t) => (t.maybeIn ? [{ ...t.maybeIn, description: t.description }] : [])).sort((a, b) => a.toolNumber - b.toolNumber);
  if (asked.length === 0) return null;
  const keep = asked.filter((a) => picked.includes(id(a)));
  return (
    <section className="mb-4">
      <h2 className="mb-1 text-xs font-semibold text-ink-soft">Already in the machine?</h2>
      <p className="mb-1 text-xs text-ink-soft">Tick a tool only if it&apos;s the one in the machine now and it&apos;s touched off. It keeps its number.</p>
      <ul className="divide-y divide-line rounded-[var(--radius-control)] border border-line bg-surface">
        {asked.map((a) => (
          <li key={a.toolNumber}>
            <label className="flex cursor-pointer gap-2 px-2.5 py-1.5 text-xs">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                disabled={busy}
                checked={picked.includes(id(a))}
                onChange={(e) => setPicked((now) => (e.target.checked ? [...now, id(a)] : now.filter((n) => n !== id(a))))}
              />
              <span className="w-7 shrink-0 font-mono font-semibold text-ink">T{a.toolNumber}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words text-ink">{a.description}</span>
                <span className="block text-ink-soft">
                  {a.lengthMm.toFixed(3)} mm on the machine{a.fusionLengthMm !== null && `, ${a.fusionLengthMm.toFixed(1)} mm in Fusion`}
                </span>
                {a.olderLength && <span className="block text-ink">It went in after that length was measured. Tick it only if it&apos;s the same tool, put back as it was.</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="secondary"
        className="mt-2"
        disabled={busy || keep.length === 0}
        onClick={() => onKeep(keep.map(({ lineId, toolNumber, lengthMm }) => ({ lineId, toolNumber, lengthMm })))}
      >
        {keep.length > 1 ? "Keep these numbers" : "Keep this number"}
      </Button>
    </section>
  );
}

/** What Prepare would write, before it writes it. */
function Preview({ preview, busy, onWrite, onHide }: { preview: PreparePreview; busy: string | null; onWrite: () => void; onHide: () => void }) {
  const blocked = preview.problems.length > 0;
  return (
    <section className="mb-4 rounded-[var(--radius-control)] border border-line-strong bg-surface p-3">
      <h2 className="text-sm font-semibold text-ink">
        {blocked ? "Can't write the numbers yet" : preview.edits.length > 0 ? "Write these numbers to Fusion?" : "The numbers are already right"}
      </h2>
      {preview.edits.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {preview.edits.map((e) => (
            <li key={e.index} className="flex gap-2">
              <span className="w-20 shrink-0 font-mono font-semibold text-ink">
                T{e.from} → T{e.to}
              </span>
              <span className="min-w-0 break-words text-ink-soft">
                {e.description}
                {e.fixOffsets && " (H and D set back to follow T)"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!blocked && preview.unchanged > 0 && (
        <p className="mt-2 text-xs text-ink-soft">
          {preview.unchanged} tool{preview.unchanged === 1 ? " is" : "s are"} already on the right number.
        </p>
      )}
      {blocked && (
        <Message tone="danger">
          {preview.problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Message>
      )}
      {preview.warnings.length > 0 && (
        <Message tone="warning">
          {preview.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </Message>
      )}
      <div className="mt-3 flex gap-2">
        {!blocked && (
          <Button size="sm" disabled={busy !== null} onClick={onWrite}>
            {preview.edits.length > 0 ? "Write numbers" : "Mark prepared"}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={onHide}>
          {blocked ? "Close" : "Not now"}
        </Button>
      </div>
    </section>
  );
}
