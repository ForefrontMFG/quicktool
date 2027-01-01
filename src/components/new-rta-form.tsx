"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/input";
import { CHANGER_SIZE_CHOICE, CHANGER_SIZES, markPocket, type ChangerSize } from "@/lib/changer-size";
import { colletSeries } from "@/lib/collets";
import { MATERIALS, type Material } from "@/lib/materials";
import { formatMm } from "@/lib/units";

export type NewRtaChoices = {
  cutters: { id: string; label: string; name: string; touchOff: "AUTO" | "MANUAL"; changerSize: ChangerSize | null; materials: Material[]; isBody: boolean; milling: boolean }[];
  holders: { id: string; name: string; gaugeLengthMm: number | null }[];
  freeT: number[];
};
type Kept = "slot" | "shelf" | "on-demand";
const JOBS = ["Rough", "Finish", "Face"] as const;

/** "NF Rough", "F Finish": how the shop's end mills say what they're for. */
const purpose = (materials: Material[], job: string) => {
  const nf = materials.includes("Non-Ferrous");
  const steel = materials.includes("Ferrous") || materials.includes("Stainless");
  return [nf === steel ? null : nf ? "NF" : "F", job].filter(Boolean).join(" ");
};

/** A new RTA from a cutter and a holder the library has. */
export function NewRtaForm({ choices, cutterId: first, nextNumber }: { choices: NewRtaChoices; cutterId: string; nextNumber: number }) {
  const router = useRouter();
  const uid = useId();
  const { save, pending, error } = useSave();
  const start = choices.cutters.find((c) => c.id === first);
  const [cutterId, setCutterId] = useState(start?.id ?? "");
  const [holderId, setHolderId] = useState("");
  const [stickout, setStickout] = useState("");
  /** Null until it's chosen by hand: then it follows the cutter. */
  const [picked, setPicked] = useState<Material[] | null>(null);
  const [touched, setTouched] = useState<"AUTO" | "MANUAL" | null>(null);
  const [sized, setSized] = useState<ChangerSize | "" | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [job, setJob] = useState("");
  const [kept, setKept] = useState<Kept>("slot");
  const [toolNumber, setToolNumber] = useState("");

  const cutter = choices.cutters.find((c) => c.id === cutterId);
  const holder = choices.holders.find((h) => h.id === holderId);
  const materials = picked ?? cutter?.materials ?? [];
  const touchOff = touched ?? cutter?.touchOff ?? "AUTO";
  const changerSize = sized ?? cutter?.changerSize ?? "";
  const name = typed ?? (cutter ? [cutter.name, cutter.milling && purpose(materials, job)].filter(Boolean).join(" ") : "");
  const out = Number(stickout);
  const series = holder ? colletSeries(holder.name) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await save<{ id: string }>("POST", "/api/rtas", {
      name,
      materials,
      cutterId,
      holderId,
      stickoutMm: out,
      touchOff,
      changerSize: changerSize || null,
      kept: kept === "slot" ? { how: "slot", toolNumber: Number(toolNumber) } : { how: kept },
    });
    if (r) router.push(`/rtas/${r.id}`);
  }

  return (
    <form onSubmit={submit} aria-label="New RTA" className="grid gap-4 sm:grid-cols-3">
      <div className="sm:col-span-3">
        <Label htmlFor={`${uid}-cutter`}>Cutter</Label>
        <Select id={`${uid}-cutter`} value={cutterId} required onChange={(e) => {
            // What was filled in by hand was for the other cutter.
            setCutterId(e.target.value);
            setPicked(null);
            setTouched(null);
            setSized(null);
            setTyped(null);
          }}>
          <option value="">Choose a cutter</option>
          {choices.cutters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-sm text-ink-soft">
          Not in the list?{" "}
          <Link href="/components/new?kind=CUTTER" className="text-accent hover:underline">
            Add the cutter
          </Link>{" "}
          first.{cutter?.isBody && " This one is a body: choose its inserts on the RTA's page afterwards."}
        </p>
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor={`${uid}-holder`}>Holder</Label>
        <Select id={`${uid}-holder`} value={holderId} required onChange={(e) => setHolderId(e.target.value)}>
          <option value="">Choose a holder</option>
          {choices.holders.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-sm text-ink-soft">
          Not in the list?{" "}
          <Link href="/components/new?kind=HOLDER" className="text-accent hover:underline">
            Add the holder
          </Link>{" "}
          first.{series && ` It takes an ${series} collet, which the app works out.`}
        </p>
      </div>
      <div>
        <Label htmlFor={`${uid}-stickout`}>Stickout, holder to tip (mm)</Label>
        <Input id={`${uid}-stickout`} type="number" step="any" min="1" required value={stickout} className="font-mono" onChange={(e) => setStickout(e.target.value)} />
        {holder?.gaugeLengthMm && out > 0 && <p className="mt-1 text-sm text-ink-soft">About {formatMm(holder.gaugeLengthMm + out, 1)} long in all.</p>}
      </div>

      <fieldset className="sm:col-span-3">
        <legend className="mb-1.5 text-sm font-medium text-ink">Materials it&apos;s for</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {MATERIALS.map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={materials.includes(m)} className="accent-accent" onChange={(e) => setPicked(e.target.checked ? [...materials, m] : materials.filter((x) => x !== m))} />
              {m}
            </label>
          ))}
        </div>
      </fieldset>

      {cutter?.milling && typed === null && (
        <div>
          <Label htmlFor={`${uid}-job`}>Used for</Label>
          <Select id={`${uid}-job`} value={job} onChange={(e) => setJob(e.target.value)}>
            <option value="">Anything</option>
            {JOBS.map((j) => (
              <option key={j}>{j}</option>
            ))}
          </Select>
        </div>
      )}
      <div className="sm:col-span-2">
        <Label htmlFor={`${uid}-name`}>Description</Label>
        <Input id={`${uid}-name`} value={name} required maxLength={60} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
      </div>

      <div className="sm:col-start-1">
        <Label htmlFor={`${uid}-kept`}>How it&apos;s kept</Label>
        <Select id={`${uid}-kept`} value={kept} onChange={(e) => setKept(e.target.value as Kept)}>
          <option value="slot">Built, with its own T number</option>
          <option value="shelf">Built, without a T number</option>
          <option value="on-demand">Built when a job needs it</option>
        </Select>
      </div>
      {kept === "slot" && (
        <div>
          <Label htmlFor={`${uid}-t`}>T number</Label>
          <Select id={`${uid}-t`} value={toolNumber} required className="font-mono" onChange={(e) => setToolNumber(e.target.value)}>
            <option value="">Choose a free one</option>
            {choices.freeT.map((n) => (
              <option key={n} value={n}>
                T{n}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div>
        <Label htmlFor={`${uid}-touch`}>Touch-off</Label>
        <Select id={`${uid}-touch`} value={touchOff} onChange={(e) => setTouched(e.target.value as "AUTO" | "MANUAL")}>
          <option value="AUTO">Automatic</option>
          <option value="MANUAL">Manual</option>
        </Select>
      </div>
      <div className="sm:col-start-1">
        <Label htmlFor={`${uid}-size`}>In the tool changer</Label>
        <Select id={`${uid}-size`} value={changerSize} onChange={(e) => setSized(e.target.value as ChangerSize | "")}>
          {(["", ...CHANGER_SIZES] as const).map((c) => (
            <option key={c} value={c}>
              {CHANGER_SIZE_CHOICE[c]}
            </option>
          ))}
        </Select>
      </div>
      {changerSize !== "" && <p className="self-end text-sm text-ink-soft sm:col-span-2">{markPocket(changerSize)}</p>}

      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : `Add it as RTA #${nextNumber}`}
        </Button>
        <FieldError>{error ?? undefined}</FieldError>
      </div>
    </form>
  );
}
