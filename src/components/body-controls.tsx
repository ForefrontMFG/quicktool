"use client";

import { useId, useState } from "react";
import { insertDraft, InsertFields, insertPick, NEW_INSERT, type InsertChoice } from "@/components/insert-fields";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/input";
import { binName, isOversizeBin } from "@/lib/small-bins";

/** On a cutter's page: solid, or a body with inserts. Choosing the body splits it in two. */
export function SplitBodyControl({ itemId, ct, bin, name, qty, location, choices }: { itemId: string; ct: number; bin: number | null; name: string; qty: number; location: string | null; choices: InsertChoice[] }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [two, setTwo] = useState(false);
  const [first, setFirst] = useState(insertDraft());
  const [second, setSecond] = useState(insertDraft());
  const [firstQty, setFirstQty] = useState(String(qty));
  const [secondQty, setSecondQty] = useState("1");
  const [kept, setKept] = useState(location ?? (bin !== null && isOversizeBin(bin) ? `Bin ${binName(bin)}` : ""));
  const { save, pending, error } = useSave();
  const newOnes = [first, ...(two ? [second] : [])].filter((d) => d.existingId === NEW_INSERT).length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const inserts = two
      ? [{ ...insertPick("Center", first), qty: Number(firstQty) }, { ...insertPick("Outer", second), qty: Number(secondQty) }]
      : [{ ...insertPick("", first), qty: Number(firstQty) }];
    if (await save("POST", `/api/components/${itemId}/body`, { action: "split", location: kept, inserts })) setOpen(false);
  }

  const qtyField = (id: string, value: string, set: (v: string) => void) => (
    <div>
      <Label htmlFor={`${uid}-${id}`}>How many the body takes</Label>
      <Input id={`${uid}-${id}`} type="number" min={1} max={50} required value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  return (
    <div>
      <div role="radiogroup" aria-label="Solid or body with inserts" className="flex flex-wrap gap-2">
        <Button type="button" role="radio" aria-checked={!open} size="sm" variant={open ? "secondary" : "primary"} disabled={pending} onClick={() => setOpen(false)}>
          Solid
        </Button>
        <Button type="button" role="radio" aria-checked={open} size="sm" variant={open ? "primary" : "secondary"} disabled={pending} onClick={() => setOpen(true)}>
          Body with inserts
        </Button>
      </div>
      {open && (
        <form onSubmit={submit} className="mt-4">
          <p className="text-sm text-ink-soft">
            {name} becomes a body, on the Bodies tab.{" "}
            {newOnes > 0
              ? `${two && newOnes === 2 ? "The center inserts keep" : "The new inserts keep"} CT #${ct}${bin !== null ? ` and bin ${binName(bin)}` : ""}${two && newOnes === 2 ? "; the outer ones get the next CT #" : ""}.`
              : `Its inserts have their own CT #, so CT #${ct} isn't used any more${bin !== null ? ` and bin ${binName(bin)} is free` : ""}.`}{" "}
            Nothing changes in Fusion or in its RTAs&apos; lengths.
          </p>
          <label className="mt-4 flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={two} onChange={(e) => setTwo(e.target.checked)} />
            It takes two different inserts, a center and an outer one
          </label>
          <InsertFields title={two ? "Center inserts" : "Inserts in it now"} value={first} onChange={setFirst} choices={choices}>
            {qtyField("first", firstQty, setFirstQty)}
          </InsertFields>
          {two && (
            <InsertFields title="Outer inserts" value={second} onChange={setSecond} choices={choices}>
              {qtyField("second", secondQty, setSecondQty)}
            </InsertFields>
          )}
          <div className="mt-4 max-w-sm">
            <Label htmlFor={`${uid}-kept`}>Where the body is kept</Label>
            <Input id={`${uid}-kept`} value={kept} maxLength={60} onChange={(e) => setKept(e.target.value)} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Split it"}
            </Button>
            <FieldError>{error ?? undefined}</FieldError>
          </div>
        </form>
      )}
    </div>
  );
}

/** On a body's page: takes the split back. */
export function JoinBodyControl({ bodyId, formerCt }: { bodyId: string; formerCt: number }) {
  const { save, pending, error } = useSave();
  return (
    <div className="mt-4 border-t border-line pt-4">
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (window.confirm(`Make it a solid cutter again? It gets CT #${formerCt} back, and what you typed in for those inserts is gone.`)) void save("POST", `/api/components/${bodyId}/body`, { action: "join" });
        }}
      >
        It&apos;s a solid cutter after all
      </Button>
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}

/** The nut, stud, screws and wrench that go with a holder, extension or body. */
export function CompanionControl({ ownerId, parts, choices }: { ownerId: string; parts: { id: string; name: string; qty: number }[]; choices: { id: string; label: string }[] }) {
  const uid = useId();
  const [partId, setPartId] = useState("");
  const [qty, setQty] = useState("1");
  const { save, pending, error } = useSave();
  const url = `/api/components/${ownerId}/companions`;
  const free = choices.filter((c) => !parts.some((p) => p.id === c.id));

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await save("PUT", url, { partId, qty: Number(qty) })) {
      setPartId("");
      setQty("1");
    }
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      {free.length > 0 && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <div className="min-w-56">
            <Label htmlFor={`${uid}-part`}>Part</Label>
            <Select id={`${uid}-part`} value={partId} required onChange={(e) => setPartId(e.target.value)}>
              <option value="">Choose a part</option>
              {free.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-24">
            <Label htmlFor={`${uid}-qty`}>How many</Label>
            <Input id={`${uid}-qty`} type="number" min={1} max={50} required value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <Button type="submit" variant="secondary" disabled={pending || !partId}>
            Add
          </Button>
        </form>
      )}
      {parts.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {parts.map((p) => (
            <Button key={p.id} size="sm" variant="ghost" disabled={pending} onClick={() => void save("PUT", url, { partId: p.id, qty: 0 })}>
              Take off {p.name}
            </Button>
          ))}
        </div>
      )}
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}
