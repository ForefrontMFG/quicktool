"use client";

import { Fragment, useId, useState } from "react";
import { SetMaterial, SettleFollowed } from "@/components/send-feeds";
import { ThreadFeed } from "@/components/thread-feed";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/input";
import { COOLANTS, rpmText, type FeedForm, type LineText } from "@/lib/feeds/form";
import { suggest, withSuggestion, type SuggestTool } from "@/lib/feeds/suggest";
import { cn } from "@/lib/cn";
import { LINE_MATERIALS, lineMaterialLabel, type LineMaterial } from "@/lib/materials";

export type FeedRow = {
  id: string;
  material: LineMaterial | null;
  operation: string | null;
  text: LineText;
  /** What it runs at on the faster machines, when that differs. */
  elsewhere: string[];
  notes: string | null;
  /** Why someone should look at it. */
  review: string | null;
  form: FeedForm;
  /** The line for small pockets that can go next to this one. */
  pocket: FeedForm | null;
  /** The cutter, on a thread mill's line that can be worked out for another thread. */
  threadCutterMm: number | null;
  /** A change Fusion doesn't have yet. */
  pending: { kind: "add" | "change" | "remove"; says: string[]; canUndo: boolean } | null;
  /** Took over a change made in Fusion that nobody has looked at yet. */
  followed: { isNew: boolean; says: string[] } | null;
};

/** The tool as the suggestions need it. Null: there are none for it. */
type SuggestFor = { tool: SuggestTool; maxRpm: number | null } | null;

type Has = { cut: boolean; plunge: "rev" | "min" | null; ramp: boolean; retract: boolean };

const PENDING = { add: "New, not in Fusion yet", change: "Changed, not in Fusion yet", remove: "Deleted, still in Fusion" };

/** An RTA's feeds and speeds, a line per material and operation, and the form that changes one. `missing`: materials it's for that have none yet. */
export function FeedsCard({ rtaId, rows, blank, suggestFor, has, missing, cutsNothing, readOnly }: { rtaId: string; rows: FeedRow[]; blank: FeedForm; suggestFor: SuggestFor; has: Has; missing: string[]; cutsNothing: boolean; readOnly: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  const { save, pending, error } = useSave();
  const url = `/api/rtas/${rtaId}/feeds`;

  async function send(method: "POST" | "PUT" | "DELETE", to: string, body?: object) {
    if (await save(method, to, body)) setEditing(null);
  }
  const addTo = (material: string) => `new ${material}`;
  const threadOf = (id: string) => `thread ${id}`;
  const isNew = (key: string) => key.startsWith("new ");
  const form = (key: string, start: FeedForm) => (
    <FeedLineForm
      key={key}
      start={start}
      suggestFor={isNew(key) ? suggestFor : null}
      has={has}
      pending={pending}
      error={error}
      onCancel={() => setEditing(null)}
      onSave={(line) => void (isNew(key) ? send("POST", url, line) : send("PUT", `${url}/${key}`, { action: "save", line }))}
      onDelete={isNew(key) ? undefined : () => void send("DELETE", `${url}/${key}`)}
    />
  );

  return (
    <div>
      {rows.length === 0 ? (
        missing.length === 0 && <p className="text-sm text-ink-soft">None yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-ink-soft">
              <tr>
                <th scope="col" className="py-2 pr-4">Operation</th>
                <th scope="col" className="py-2 pr-4">Speed</th>
                <th scope="col" className="py-2 pr-4">{has.plunge === "rev" ? "Plunge feed" : "Feed"}</th>
                <th scope="col" className="whitespace-nowrap py-2 pr-4">Depth · width</th>
                <th scope="col" className="py-2 pr-4">Coolant</th>
                <th scope="col" className="py-2"><span className="sr-only">Change</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <Fragment key={r.id}>
                  {!(cutsNothing && r.material === null) && (i === 0 || rows[i - 1].material !== r.material) && (
                    <tr>
                      <th scope="colgroup" colSpan={6} className={cn("border-b border-line pb-1 pt-3 text-left font-medium", r.material === null ? "text-warning" : "text-ink")}>
                        {r.material ? lineMaterialLabel(r.material) : "Material not set"}
                      </th>
                    </tr>
                  )}
                  {editing === threadOf(r.id) && r.threadCutterMm ? (
                    <tr>
                      <td colSpan={6} className="py-3">
                        <ThreadFeed form={r.form} cutterMm={r.threadCutterMm} pending={pending} error={error} onAdd={(line) => void send("POST", url, sentOf(line, has))} onCancel={() => setEditing(null)} />
                      </td>
                    </tr>
                  ) : editing === r.id ? (
                    <tr>
                      <td colSpan={6} className="py-3">{form(r.id, r.form)}</td>
                    </tr>
                  ) : (
                    <tr className={cn("border-b border-line align-top", (r.pending || r.followed || r.review) && "border-b-0", r.pending?.kind === "remove" && "text-ink-soft")}>
                      <td className="py-2 pr-4">
                        {r.operation ?? "Any"}
                        {r.notes && <span className="mt-0.5 block text-xs text-ink-soft">{r.notes}</span>}
                        {r.elsewhere.map((t) => (
                          <span key={t} className="mt-0.5 block text-xs text-ink-soft">
                            {t}
                          </span>
                        ))}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-4 font-mono">
                        {r.text.speed}
                        <span className="block text-xs text-ink-soft">{r.text.surface}</span>
                      </td>
                      <td className="py-2 pr-4 font-mono">
                        <span className="whitespace-nowrap">{r.text.feed}</span>
                        <span className="block whitespace-nowrap text-xs text-ink-soft">{r.text.each}</span>
                        {r.text.more && <span className="block text-xs text-ink-soft">{r.text.more}</span>}
                      </td>
                      <td className="py-2 pr-4 font-mono">{r.text.cut}</td>
                      <td className="py-2 pr-4">{r.text.coolant}</td>
                      <td className="py-2 text-right">
                        {!readOnly &&
                          (r.pending?.kind === "remove" ? (
                            <Button size="sm" variant="ghost" disabled={pending} onClick={() => void send("PUT", `${url}/${r.id}`, { action: "undo" })}>
                              Keep it
                            </Button>
                          ) : (
                            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setEditing(r.id)} aria-label={`Edit ${[r.material, r.operation].filter(Boolean).join(" ") || "this line"}`}>
                              Edit
                            </Button>
                          ))}
                        {!readOnly && r.pocket && (
                          <Button size="sm" variant="ghost" className="whitespace-nowrap" disabled={pending} onClick={() => void send("POST", url, sentOf(r.pocket!, has))} aria-label={`Add a small pocket line, from ${[r.material, r.operation].filter(Boolean).join(" ") || "this line"}`}>
                            Add small pocket
                          </Button>
                        )}
                        {!readOnly && r.threadCutterMm && (
                          <Button size="sm" variant="ghost" className="whitespace-nowrap" disabled={pending} onClick={() => setEditing(threadOf(r.id))} aria-label={`Feed for another thread size, from ${[r.material, r.operation].filter(Boolean).join(" ") || "this line"}`}>
                            Other thread
                          </Button>
                        )}
                      </td>
                    </tr>
                  )}
                  {editing !== r.id && r.review && (
                    <tr className="border-b border-line">
                      <td colSpan={6} className="pb-3">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] bg-surface-sunk px-3 py-2">
                          <Says title="Review this one" says={[r.review]} />
                          {!readOnly && (
                            <Button size="sm" variant="ghost" disabled={pending} onClick={() => void send("PUT", `${url}/${r.id}`, { action: "reviewed" })}>
                              It&apos;s fine as it is
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                  {editing !== r.id && (r.pending || r.followed || (r.material === null && !readOnly && !cutsNothing)) && (
                    <tr className="border-b border-line">
                      <td colSpan={6} className="pb-3">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] bg-surface-sunk px-3 py-2">
                          {r.pending ? (
                            <>
                              <Says title={PENDING[r.pending.kind]} says={r.pending.says} />
                              {r.pending.canUndo && !readOnly && (
                                <Button size="sm" variant="ghost" disabled={pending} onClick={() => void send("PUT", `${url}/${r.id}`, { action: "undo" })}>
                                  Take back
                                </Button>
                              )}
                            </>
                          ) : r.followed ? (
                            <>
                              <Says title={r.followed.isNew ? "New in Fusion. Was that you?" : "Changed in Fusion. Was that you?"} says={r.followed.says} />
                              <SettleFollowed rtaId={rtaId} lineId={r.id} isNew={r.followed.isNew} />
                            </>
                          ) : (
                            <>
                              <Says title="What material is this for?" says={[]} />
                              <SetMaterial rtaId={rtaId} lineId={r.id} />
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing.map((m) => (
        <div key={m} className="mt-3 text-sm">
          <h3 className="border-b border-line pb-1 font-medium text-ink">{m}</h3>
          {editing === addTo(m) ? (
            <div className="mt-3">{form(addTo(m), { ...blank, material: m })}</div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="text-warning">No feeds and speeds for this yet.</span>
              {!readOnly && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => setEditing(addTo(m))} aria-label={`Add feeds and speeds for ${m}`}>
                  Add
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
      {editing === null && <FieldError>{error ?? undefined}</FieldError>}
      {editing === addTo("any") ? (
        <div className="mt-4">{form(addTo("any"), blank)}</div>
      ) : (
        !readOnly && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => setEditing(addTo("any"))}>
              Add an operation
            </Button>
          </div>
        )
      )}
    </div>
  );
}

function Says({ title, says }: { title: string; says: string[] }) {
  return (
    <div className="text-sm">
      <p className="font-medium text-warning">{title}</p>
      {says.map((t) => (
        <p key={t} className="text-ink">
          {t}
        </p>
      ))}
    </div>
  );
}

const number = (text: string) => (text.trim() === "" ? null : Number(text));
const entry = (e: { by: string; value: string }) => (e.value.trim() === "" ? null : { by: e.by, value: Number(e.value) });

/** The form as the server takes it: only the feeds this tool has. */
const sentOf = (f: FeedForm, has: Has) => ({
  unit: f.unit,
  material: f.material,
  operation: f.operation,
  speed: entry(f.speed),
  feed: has.cut ? entry(f.feed) : null,
  plunge: has.plunge ? entry(f.plunge) : null,
  ramp: has.ramp ? number(f.ramp) : null,
  retract: has.retract ? number(f.retract) : null,
  depth: number(f.depth),
  width: number(f.width),
  coolant: f.coolant,
  notes: f.notes,
});

/** Numbers to start with, once the form says the material and what it's for. */
function Suggested({ f, suggestFor, onUse }: { f: FeedForm; suggestFor: NonNullable<SuggestFor>; onUse: (f: FeedForm) => void }) {
  const material = LINE_MATERIALS.find((m) => m === f.material);
  if (!material) return null;
  const s = suggest(suggestFor.tool, material, f.operation, suggestFor.maxRpm);
  if ("missing" in s) return <p className="w-full text-sm text-ink-soft">{s.missing}</p>;
  const used = withSuggestion(f, s);
  const inForm = (["speed", "feed"] as const).every((k) => f[k].by === used[k].by && f[k].value === used[k].value) && f.ramp === used.ramp;
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2 text-sm" aria-label="Suggested feeds and speeds" role="group">
      <div>
        <p className="font-medium text-ink">
          To start with: {s.surfaceMPerMin} m/min ({rpmText(s.rpm)}), {s.feedPerToothMm} mm / tooth
        </p>
        {s.notes.map((n) => (
          <p key={n} className="text-ink-soft">
            {n}
          </p>
        ))}
      </div>
      <Button type="button" size="sm" variant="secondary" disabled={inForm} onClick={() => onUse(used)}>
        {inForm ? "Filled in" : "Use these"}
      </Button>
    </div>
  );
}

function FeedLineForm({
  start,
  suggestFor,
  has,
  pending,
  error,
  onSave,
  onCancel,
  onDelete,
}: {
  start: FeedForm;
  /** Only for a new line. */
  suggestFor: SuggestFor;
  has: Has;
  pending: boolean;
  error: string | null;
  onSave: (line: object) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const uid = useId();
  const [f, setF] = useState(start);
  const set = (part: Partial<FeedForm>) => setF({ ...f, ...part });

  const text = (key: "ramp" | "retract" | "depth" | "width", label: string, required = false) => (
    <div className="w-32">
      <Label htmlFor={`${uid}-${key}`}>{label}</Label>
      <Input id={`${uid}-${key}`} type="number" step="any" min="0" required={required} value={f[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </div>
  );
  // Changing how it's given empties the number: it would mean something else.
  const pair = <K extends "speed" | "feed" | "plunge">(key: K, label: string, required: boolean, ways: [FeedForm[K]["by"], string][]) => (
    <div className="w-64">
      <Label htmlFor={`${uid}-${key}`}>{label}</Label>
      <div className="flex gap-1">
        <Input id={`${uid}-${key}`} type="number" step="any" min="0" required={required} value={f[key].value} onChange={(e) => set({ [key]: { ...f[key], value: e.target.value } })} />
        {ways.length > 1 ? (
          <Select aria-label={`${label}: how it's given`} className="w-32 shrink-0" value={f[key].by} onChange={(e) => set({ [key]: { by: e.target.value, value: e.target.value === start[key].by ? start[key].value : "" } })}>
            {ways.map(([by, name]) => (
              <option key={by} value={by}>
                {name}
              </option>
            ))}
          </Select>
        ) : (
          <span className="self-center pl-1 text-sm text-ink-soft">{ways[0][1]}</span>
        )}
      </div>
    </div>
  );
  return (
    <form
      className="rounded-[var(--radius-card)] border border-line bg-surface-sunk p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(sentOf(f, has));
      }}
    >
      <div className="flex flex-wrap gap-3">
        <div className="w-48">
          <Label htmlFor={`${uid}-material`}>Material</Label>
          <Select id={`${uid}-material`} required value={f.material} onChange={(e) => set({ material: e.target.value })}>
            <option value="">Choose one</option>
            {LINE_MATERIALS.map((m) => (
              <option key={m} value={m}>
                {lineMaterialLabel(m)}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-64">
          <Label htmlFor={`${uid}-operation`}>Operation (blank: any)</Label>
          <Input id={`${uid}-operation`} maxLength={40} placeholder="Roughing, Wall finishing…" value={f.operation} onChange={(e) => set({ operation: e.target.value })} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {suggestFor && <Suggested f={f} suggestFor={suggestFor} onUse={setF} />}
        {pair("speed", "Speed", true, [["surface", "m/min"], ["rpm", "rpm"]])}
        {has.plunge === "rev" && pair("plunge", "Plunge feed", true, [["rev", "mm / rev"], ["min", "mm/min"]])}
        {has.cut && pair("feed", "Feed", true, [["tooth", "mm / tooth"], ["min", "mm/min"]])}
        {has.plunge === "min" && pair("plunge", "Plunge", true, [["min", "mm/min"]])}
        {has.ramp && text("ramp", "Ramp (mm/min)", true)}
        {has.retract && text("retract", "Retract (mm/min)", true)}
      </div>
      {has.plunge === null && <p className="mt-2 text-sm text-ink-soft">A tap feeds at its pitch, so it only needs a speed.</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        {has.cut && text("depth", "Depth (mm)")}
        {has.cut && text("width", "Width (mm)")}
        <div className="w-48">
          <Label htmlFor={`${uid}-coolant`}>Coolant</Label>
          <Select id={`${uid}-coolant`} value={f.coolant} onChange={(e) => set({ coolant: e.target.value })}>
            {Object.entries(COOLANTS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-56 flex-1">
          <Label htmlFor={`${uid}-notes`}>Note</Label>
          <Input id={`${uid}-notes`} maxLength={500} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        {onDelete && (
          <Button type="button" variant="ghost" disabled={pending} className="ml-auto text-danger" onClick={onDelete}>
            Delete this line
          </Button>
        )}
      </div>
      <FieldError>{error ?? undefined}</FieldError>
    </form>
  );
}
