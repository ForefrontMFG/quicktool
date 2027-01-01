"use client";

import { useId } from "react";
import { Input, Label, Select } from "@/components/ui/input";

export type InsertChoice = { id: string; ct: number | null; name: string };
export type InsertDraft = { existingId: string; manufacturer: string; partNumber: string; description: string; grade: string; workMaterial: string };

export const NEW_INSERT = "";
export const insertDraft = (over: Partial<InsertDraft> = {}): InsertDraft => ({ existingId: NEW_INSERT, manufacturer: "", partNumber: "", description: "", grade: "", workMaterial: "", ...over });
/** What the app is sent for one seat. */
export const insertPick = (seat: string, { existingId, ...insert }: InsertDraft) => ({ seat, ...(existingId ? { existingId } : { insert }) });

/** One kind of insert: one that's in the library, or a new one. */
export function InsertFields({
  title,
  value,
  onChange,
  choices,
  children,
}: {
  title: string;
  value: InsertDraft;
  onChange: (d: InsertDraft) => void;
  choices: InsertChoice[];
  children?: React.ReactNode;
}) {
  const uid = useId();
  const field = (k: keyof InsertDraft, label: string, hint?: string, max = 60) => (
    <div>
      <Label htmlFor={`${uid}-${k}`}>{label}</Label>
      <Input id={`${uid}-${k}`} value={value[k]} maxLength={max} placeholder={hint} autoComplete="off" onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
    </div>
  );
  return (
    <fieldset className="mt-4">
      <legend className="text-sm font-semibold text-ink">{title}</legend>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {choices.length > 0 && (
          <div className="sm:col-span-2">
            <Label htmlFor={`${uid}-existing`}>Which inserts</Label>
            <Select id={`${uid}-existing`} value={value.existingId} onChange={(e) => onChange({ ...value, existingId: e.target.value })}>
              <option value={NEW_INSERT}>New to the library</option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  CT #{c.ct ?? "?"} {c.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        {value.existingId === NEW_INSERT && (
          <>
            {field("manufacturer", "Maker")}
            {field("partNumber", "Insert part number")}
            {field("grade", "Grade", undefined, 40)}
            {field("workMaterial", "For", "Aluminum, stainless…", 40)}
            {field("description", "Name (filled in if you leave it blank)", undefined, 120)}
          </>
        )}
        {children}
      </div>
    </fieldset>
  );
}
