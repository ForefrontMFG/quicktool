"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/input";
import { COLLET_TYPE_LABEL, COLLET_TYPES } from "@/lib/collets";

export type PartFormValues = {
  manufacturer: string;
  partNumber: string;
  description: string;
  size: string;
  series: string;
  colletType: string;
  length: string;
  grade: string;
  workMaterial: string;
  sizeText: string;
  location: string;
  supplierName: string;
  supplierPartNumber: string;
  unitCost: string;
  notes: string;
};

export const EMPTY_PART: PartFormValues = {
  manufacturer: "",
  partNumber: "",
  description: "",
  size: "",
  series: "",
  colletType: "",
  length: "",
  grade: "",
  workMaterial: "",
  sizeText: "",
  location: "",
  supplierName: "",
  supplierPartNumber: "",
  unitCost: "",
  notes: "",
};

/**
 * Adds or edits a part. `fromFusion`: what it is comes from Fusion, so only the
 * price, location and notes can change (and the part # when Fusion has none).
 */
export function PartForm({
  id,
  kind,
  values,
  fromFusion = false,
  canNamePart = false,
  onDone,
}: {
  id: string | null;
  kind: string;
  values: PartFormValues;
  fromFusion?: boolean;
  canNamePart?: boolean;
  onDone?: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const [v, setV] = useState(values);
  const { save, pending, error } = useSave();
  const set = (k: keyof PartFormValues) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  const field = (k: keyof PartFormValues, label: string, hint?: string, max = 60) => (
    <div>
      <Label htmlFor={`${uid}-${k}`}>{label}</Label>
      <Input id={`${uid}-${k}`} value={v[k]} maxLength={max} onChange={set(k)} placeholder={hint} autoComplete="off" />
    </div>
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = { ...v, kind, colletType: v.colletType || null };
    const r = await save<{ id?: string }>(id ? "PUT" : "POST", id ? `/api/components/${id}` : "/api/components", body);
    if (!r) return;
    if (!id && r.id) router.push(`/components/${r.id}`);
    else onDone?.();
  }

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      {!fromFusion && (
        <>
          {field("manufacturer", "Maker")}
          {field("partNumber", "Part number")}
          {kind === "COLLET" && (
            <>
              {field("series", "Series", "ER16", 10)}
              {field("size", "Size", `1/4" or 6mm`, 20)}
              <div>
                <Label htmlFor={`${uid}-type`}>Type</Label>
                <Select id={`${uid}-type`} value={v.colletType} onChange={set("colletType")}>
                  <option value="">Not set</option>
                  {COLLET_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {COLLET_TYPE_LABEL[t]}
                    </option>
                  ))}
                </Select>
              </div>
            </>
          )}
          {kind === "EXTENSION" && (
            <>
              {field("size", "Its shank", `3/4" or 20mm`, 20)}
              {field("series", "Collet it takes", "ER16, or blank if it takes none", 10)}
              {field("length", "Overall length", `6" or 150mm`, 20)}
            </>
          )}
          {kind === "INSERT" && (
            <>
              {field("grade", "Grade", undefined, 40)}
              {field("workMaterial", "For", "Aluminum, stainless…", 40)}
            </>
          )}
          {!["COLLET", "EXTENSION", "INSERT"].includes(kind) && field("sizeText", "Size", "M3x0.5, T15, ER16…", 40)}
          {field("description", kind === "COLLET" || kind === "INSERT" ? "Name (filled in if you leave it blank)" : "Name", undefined, 120)}
        </>
      )}
      {fromFusion && canNamePart && field("partNumber", "Part number (Fusion has none)")}
      {kind !== "INSERT" && kind !== "CUTTER" && field("location", "Where it's kept")}
      {field("supplierName", "Supplier", undefined, 80)}
      {field("supplierPartNumber", "Supplier's part number")}
      {field("unitCost", "Price each ($)", "12.50", 12)}
      <div className="sm:col-span-2">
        <Label htmlFor={`${uid}-notes`}>Notes</Label>
        <Textarea id={`${uid}-notes`} rows={2} maxLength={500} value={v.notes} onChange={set("notes")} />
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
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

/** "Edit" and, for a part added by hand, "Delete" on its page. */
export function PartControls({ canDelete, ...form }: Omit<React.ComponentProps<typeof PartForm>, "id" | "onDone"> & { id: string; canDelete: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { save, pending, error } = useSave();

  async function remove() {
    if (!window.confirm("Delete this part? It can't be undone.")) return;
    if (await save("DELETE", `/api/components/${form.id}`)) router.push(`/components?kind=${form.kind}`);
  }

  if (open) return <PartForm {...form} onDone={() => setOpen(false)} />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit
      </Button>
      {canDelete && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => void remove()}>
          Delete
        </Button>
      )}
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}
