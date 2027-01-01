"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/input";
import type { FreeBins } from "@/lib/bins";
import { BLANK_CUTTER, CUTTER_TYPE_IDS, CUTTER_TYPES, cutterShape, fieldsOf, LENGTH_STYLES, type CutterDraft, type CutterField, type CutterTypeId } from "@/lib/cutter-form";
import { binName, isOversizeBin, isSmallBin, SMALL_LIMIT, smallBinDrawer, smallFit } from "@/lib/small-bins";

type TextKey = { [K in keyof CutterDraft]: CutterDraft[K] extends string ? K : never }[keyof CutterDraft];
const LENGTH = { STANDARD: "Standard", STUB: "Stub", LONG: "Long", REACH: "Reach" } as const;

/** Adds a cutter, or corrects one that isn't in Fusion yet. */
export function CutterForm({ id = null, values = BLANK_CUTTER, makers, nextCt, freeBins, onDone }: { id?: string | null; values?: CutterDraft; makers: string[]; nextCt?: number; freeBins?: FreeBins; onDone?: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [v, setV] = useState(values);
  const { save, pending, error } = useSave();
  const has = (f: CutterField) => fieldsOf(v.type).includes(f);
  const shape = cutterShape(v);
  const suggested = shape?.name ?? null;
  const drill = v.type === "drill";
  // A small cutter starts in a small bin, unless the person picks another. Null: the bin with its own number.
  const [picked, setPicked] = useState<number | null | undefined>(undefined);
  const fit = shape ? smallFit(shape.geometry) : "unknown";
  const bins = [...(fit === "fits" ? (freeBins?.small ?? []) : []), ...(freeBins?.freed ?? []), ...(freeBins?.oversize.slice(0, 1) ?? [])];
  const bin = picked === null || (picked !== undefined && bins.includes(picked)) ? picked : fit === "fits" ? (freeBins?.small[0] ?? null) : null;

  const field = (k: TextKey, label: string, hint?: string, max = 20, mono = false) => (
    <div>
      <Label htmlFor={`${uid}-${k}`}>{label}</Label>
      <Input id={`${uid}-${k}`} value={v[k]} maxLength={max} placeholder={hint} autoComplete="off" className={mono ? "font-mono" : undefined} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </div>
  );
  const tick = (k: "tsc" | "back", label: string) => (
    <label className="flex h-10 items-center gap-2 self-end text-sm">
      <input type="checkbox" checked={v[k]} className="accent-accent" onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      {label}
    </label>
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await save<{ id?: string }>(id ? "PUT" : "POST", id ? `/api/components/${id}/cutter` : "/api/components/cutters", id ? v : { ...v, bin });
    if (!r) return;
    if (r.id) router.push(`/components/${r.id}`);
    else onDone?.();
  }

  return (
    <form onSubmit={submit} aria-label={id ? "Edit this cutter" : "New cutter"} className="grid gap-4 sm:grid-cols-3">
      <div>
        <Label htmlFor={`${uid}-type`}>What it is</Label>
        <Select id={`${uid}-type`} value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as CutterTypeId })}>
          {CUTTER_TYPE_IDS.map((t) => (
            <option key={t} value={t}>
              {CUTTER_TYPES[t].label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${uid}-maker`}>Maker</Label>
        <Input id={`${uid}-maker`} value={v.manufacturer} maxLength={60} list={`${uid}-makers`} autoComplete="off" onChange={(e) => setV({ ...v, manufacturer: e.target.value })} />
        <datalist id={`${uid}-makers`}>
          {makers.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>
      {field("partNumber", "Part number", undefined, 60, true)}

      {field("diameter", "Diameter", `1/4" or 6mm`)}
      {field("flutes", "Flutes", undefined, 3)}
      {has("cornerRadius") && field("cornerRadius", "Corner radius", ".015, or blank if sharp")}
      {has("thread") && field("thread", "Thread", "M6x1 or 1/4-20")}
      {has("tipAngle") && field("tipAngle", "Tip angle (degrees)", drill ? "140" : "142", 6)}
      {has("includedAngle") && field("includedAngle", "Included angle (degrees)", "90", 6)}
      {has("depth") && field("depth", "Depth rating (xD)", "5", 3)}
      {drill && tick("tsc", "Coolant through the tool")}
      {has("back") && tick("back", "Back chamfer")}
      {has("lengthStyle") && (
        <div>
          <Label htmlFor={`${uid}-style`}>Length</Label>
          <Select id={`${uid}-style`} value={v.lengthStyle} onChange={(e) => setV({ ...v, lengthStyle: e.target.value as CutterDraft["lengthStyle"] })}>
            {LENGTH_STYLES.map((s) => (
              <option key={s} value={s}>
                {LENGTH[s]}
              </option>
            ))}
          </Select>
        </div>
      )}
      {has("lengthStyle") && v.lengthStyle === "REACH" && field("lbs", "Length below shank (LBS)", ".75")}
      {field("fluteLength", drill ? "Usable length" : "Flute length")}
      {field("shank", "Shank diameter")}
      {field("overall", "Overall length")}

      <div className="sm:col-span-3">
        <Label htmlFor={`${uid}-name`}>Name</Label>
        <Input id={`${uid}-name`} value={v.name} maxLength={60} autoComplete="off" placeholder={suggested ?? "Filled in from the sizes"} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <p className="mt-1 text-sm text-ink-soft">{suggested ? "Leave it blank to use the standard name shown." : "The standard name shows here once the sizes are in."}</p>
      </div>

      {freeBins && (
        <div className="sm:col-span-3">
          <Label htmlFor={`${uid}-bin`}>Bin</Label>
          <Select id={`${uid}-bin`} className="sm:max-w-xs" value={bin ?? ""} onChange={(e) => setPicked(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{nextCt ? `Bin ${nextCt}, its own number` : "The bin with its own number"}</option>
            {bins.map((b) => (
              <option key={b} value={b}>
                {isOversizeBin(b) ? `Bin ${binName(b)}, oversize drawer` : isSmallBin(b) ? `Bin ${binName(b)}, small, drawer ${smallBinDrawer(b)}` : `Bin ${b}, free again`}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-sm text-ink-soft">
            {bin !== null && isOversizeBin(bin)
              ? "It goes in the oversize drawer, so it doesn't use up a standard bin."
              : fit === "fits"
              ? "It should fit a small front-row bin in its tube."
              : fit === "too-big"
                ? `Too big for a small bin, which takes cutters up to ${SMALL_LIMIT}.`
                : "Fill in the diameter, shank and overall length to see if it fits a small bin."}
          </p>
        </div>
      )}

      {field("supplierName", "Supplier", undefined, 80)}
      {field("supplierPartNumber", "Supplier's part number", undefined, 60)}
      {field("unitCost", "Price each ($)", "12.50", 12)}
      <div className="sm:col-span-3">
        <Label htmlFor={`${uid}-notes`}>Notes</Label>
        <Textarea id={`${uid}-notes`} rows={2} maxLength={500} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : id ? "Save" : nextCt ? `Add it as CT #${nextCt}` : "Add it"}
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
