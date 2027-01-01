"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Textarea } from "@/components/ui/input";
import { colletSeries } from "@/lib/collets";

export type HolderDraft = Record<"name" | "manufacturer" | "partNumber" | "gaugeLength" | "location" | "supplierName" | "supplierPartNumber" | "unitCost" | "notes", string>;
export const BLANK_HOLDER: HolderDraft = { name: "", manufacturer: "", partNumber: "", gaugeLength: "", location: "", supplierName: "", supplierPartNumber: "", unitCost: "", notes: "" };

/** Adds a holder, or corrects one that isn't in Fusion yet. */
export function HolderForm({ id = null, values = BLANK_HOLDER, makers, onDone }: { id?: string | null; values?: HolderDraft; makers: string[]; onDone?: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [v, setV] = useState(values);
  const { save, pending, error } = useSave();
  const series = colletSeries(v.name);

  const field = (k: keyof HolderDraft, label: string, hint?: string, max = 60) => (
    <div>
      <Label htmlFor={`${uid}-${k}`}>{label}</Label>
      <Input id={`${uid}-${k}`} value={v[k]} maxLength={max} placeholder={hint} autoComplete="off" list={k === "manufacturer" ? `${uid}-makers` : undefined} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </div>
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await save<{ id?: string }>(id ? "PUT" : "POST", id ? `/api/components/${id}/holder` : "/api/components/holders", v);
    if (!r) return;
    if (r.id) router.push(`/components/${r.id}`);
    else onDone?.();
  }

  return (
    <form onSubmit={submit} aria-label={id ? "Edit this holder" : "New holder"} className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        {field("name", "Name", `ER16 4" GL`)}
        <p className="mt-1 text-sm text-ink-soft">
          {series ? `The app will list ${series} collets with it.` : "Use the same name for it in Fusion. A collet holder needs its size in the name, like ER16."}
        </p>
      </div>
      {field("manufacturer", "Maker")}
      {field("partNumber", "Part number")}
      <datalist id={`${uid}-makers`}>
        {makers.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {field("gaugeLength", "Gauge length", `100mm or 4"`, 20)}
      {field("location", "Where it's kept")}
      {field("supplierName", "Supplier", undefined, 80)}
      {field("supplierPartNumber", "Supplier's part number")}
      {field("unitCost", "Price each ($)", "12.50", 12)}
      <div className="sm:col-span-2">
        <Label htmlFor={`${uid}-notes`}>Notes</Label>
        <Textarea id={`${uid}-notes`} rows={2} maxLength={500} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : id ? "Save" : "Add it"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
            Cancel
          </Button>
        )}
        <FieldError>{error ?? undefined}</FieldError>
      </div>
    </form>
  );
}
