"use client";

import { FIRST_PERMANENT, MACHINE } from "@/lib/config";
import { useId, useState } from "react";
import Link from "next/link";
import { insertDraft, InsertFields, insertPick, type InsertChoice, type InsertDraft } from "@/components/insert-fields";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/input";
import { CHANGER_SIZE_CHOICE, CHANGER_SIZES, LARGE_OVER_MM, markPocket, type ChangerSize } from "@/lib/changer-size";
import { sameLength } from "@/lib/changeover/length";
import { COLLET_TYPE_LABEL, COLLET_TYPES } from "@/lib/collets";
import { MATERIALS, type Material } from "@/lib/materials";
import { formatMm, fromMm, toMm, type LengthUnit } from "@/lib/units";

type Kept = "slot" | "shelf" | "on-demand" | "job";

export type RtaEditData = {
  id: string;
  /** Its updatedAt, so an older page can't overwrite a newer change. */
  version: string;
  name: string;
  materials: Material[];
  holderId: string;
  stickoutMm: number;
  lbsMm: number | null;
  unit: LengthUnit;
  /** Null when the tool has no collet. */
  collet: { type: string | null; size: string; worksOut: string | null } | null;
  extensions: { extensionId: string; stickoutMm: number }[];
  /** Empty unless it's a body with inserts. */
  seats: { seat: string; insertId: string }[];
  touchOff: "AUTO" | "MANUAL";
  /** The cutter's size when it's over the limit for the automatic touch-off. */
  overLimit: { size: string; limit: string } | null;
  /** Large or heavy in the tool changer. */
  changerSize: ChangerSize | null;
  cutterDiameterMm: number | null;
  kept: Kept;
  toolNumber: number | null;
  home: { rack: string; position: number } | null;
  built: boolean;
  /** Made in the app and not in Fusion yet. */
  waiting: boolean;
};
export type RtaEditChoices = {
  holders: { id: string; name: string; gaugeLengthMm: number | null }[];
  extensions: { id: string; name: string }[];
  inserts: InsertChoice[];
  racks: string[];
};

/** Inserts nobody has chosen yet can wait; the rest of the form saves without them. */
const blankInserts = (seats: RtaEditData["seats"], picks: Record<string, InsertDraft>) =>
  seats.every((s) => !s.insertId) && Object.values(picks).every((d) => Object.values(d).every((v) => v === ""));
const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-line pt-4">
      <legend className="float-left mb-3 w-full text-sm font-semibold text-ink">{title}</legend>
      <div className="clear-both">{children}</div>
    </fieldset>
  );
}

/** "Edit" on an RTA's page: everything about it except its cutter. */
export function RtaEditForm({ rta, choices, onClose }: { rta: RtaEditData; choices: RtaEditChoices; onClose: () => void }) {
  const uid = useId();
  // What the person started from, also when the page behind the form is refreshed.
  const [was] = useState(rta);
  const { save, pending, error } = useSave();
  const [name, setName] = useState(was.name);
  const [materials, setMaterials] = useState(was.materials);
  const [holderId, setHolderId] = useState(was.holderId);
  const [stickout, setStickout] = useState(String(was.stickoutMm));
  const lbsWas = was.lbsMm === null ? "" : String(Number(fromMm(was.lbsMm, was.unit).toFixed(4)));
  /** Null until it's typed in: then it follows the length. */
  const [lbsTyped, setLbs] = useState<string | null>(null);
  /** The answer, and the parts it was about: another change asks again. */
  const [answer, setAnswer] = useState<{ about: string; toolChanged: boolean } | null>(null);
  const [ext, setExt] = useState(was.extensions.map((e) => ({ id: e.extensionId, out: String(e.stickoutMm) })));
  const [picks, setPicks] = useState(Object.fromEntries(was.seats.map((s) => [s.seat, insertDraft({ existingId: s.insertId })])));
  const [colletType, setColletType] = useState(was.collet?.type ?? "");
  const [colletSize, setColletSize] = useState(was.collet?.size ?? "");
  const [touchOff, setTouchOff] = useState(was.touchOff);
  const [changerSize, setChangerSize] = useState<ChangerSize | "">(was.changerSize ?? "");
  const [kept, setKept] = useState(was.kept);
  const [toolNumber, setToolNumber] = useState(was.toolNumber === null ? "" : String(was.toolNumber));
  const [rack, setRack] = useState(was.home?.rack ?? "");
  const [position, setPosition] = useState(was.home ? String(was.home.position) : "");

  const gauge = choices.holders.find((h) => h.id === holderId)?.gaugeLengthMm ?? null;
  const out = ext.reduce((n, e) => n + (Number(e.out) || 0), 0);
  const total = num(stickout);
  const otherHolder = holderId !== was.holderId;
  const otherStickout = total > 0 && !sameLength(total, was.stickoutMm);
  const otherLength = otherHolder || otherStickout;
  // LBS is measured from the CAT40 flange, so it moves with the length.
  const gaugeWas = choices.holders.find((h) => h.id === was.holderId)?.gaugeLengthMm ?? null;
  const longer = total > 0 && gauge !== null && gaugeWas !== null ? gauge + total - gaugeWas - was.stickoutMm : 0;
  const lbs = lbsTyped ?? (was.lbsMm === null || !otherLength ? lbsWas : String(Number(fromMm(was.lbsMm + longer, was.unit).toFixed(4))));
  const otherExt =
    ext.length !== was.extensions.length || ext.some((x, i) => x.id !== was.extensions[i].extensionId || !sameLength(num(x.out), was.extensions[i].stickoutMm));
  const otherInserts = !blankInserts(was.seats, picks) && was.seats.some((s) => picks[s.seat].existingId !== s.insertId || s.insertId === "");
  // Built, as the page has it now: the buttons in Builds work while this is open.
  const { built } = rta;
  const parts = JSON.stringify([ext, picks]);
  const toolChanged = answer?.about === parts ? answer.toolChanged : null;
  const asks = built && !otherLength && (otherExt || otherInserts);
  const rebuilt = otherLength || (asks && toolChanged === true);
  const t = kept === "slot" ? num(toolNumber) : null;
  const moves = t !== was.toolNumber && !(t !== null && Number.isNaN(t));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await save("PUT", `/api/rtas/${was.id}`, {
      seen: was.version,
      name,
      materials,
      holderId,
      stickoutMm: total,
      ...(was.lbsMm !== null && { lbsMm: lbs === lbsWas ? was.lbsMm : toMm(num(lbs), was.unit) }),
      extensions: ext.map((x) => ({ extensionId: x.id, stickoutMm: num(x.out) })),
      ...(was.seats.length > 0 && !blankInserts(was.seats, picks) && { inserts: was.seats.map((s) => insertPick(s.seat, picks[s.seat])) }),
      ...(asks && toolChanged !== null && { toolChanged }),
      ...(was.collet && { collet: { type: colletType || null, size: colletSize } }),
      touchOff,
      changerSize: changerSize || null,
      ...(kept !== "job" && { kept: kept === "slot" ? { how: "slot", toolNumber: t } : { how: kept } }),
      home: rack.trim() ? { rack, position: num(position) } : null,
    });
    if (ok) onClose();
  }

  const setOneExt = (i: number, over: object) => setExt(ext.map((y, j) => (j === i ? { ...y, ...over } : y)));
  const inFusion = kept !== "job" && [otherHolder && "holder", otherStickout && "stickout", moves && t !== null && "T number"].filter(Boolean).join(" and ");

  return (
    <form onSubmit={submit} aria-label="Edit this RTA" className="max-w-2xl space-y-5 rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-3">
          <Label htmlFor={`${uid}-name`}>Description</Label>
          <Input id={`${uid}-name`} value={name} required maxLength={60} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </div>
        <fieldset className="sm:col-span-3">
          <legend className="mb-1.5 text-sm font-medium text-ink">Materials it&apos;s for</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {MATERIALS.map((m) => (
              <label key={m} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={materials.includes(m)}
                  onChange={(e) => setMaterials(e.target.checked ? [...materials, m] : materials.filter((x) => x !== m))}
                  className="accent-accent"
                />
                {m}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <Section title="What it's built from">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Label htmlFor={`${uid}-holder`}>Holder</Label>
            <Select id={`${uid}-holder`} value={holderId} onChange={(e) => setHolderId(e.target.value)}>
              {choices.holders.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor={`${uid}-stickout`}>Stickout, holder to tip (mm)</Label>
            <Input
              id={`${uid}-stickout`}
              type="number"
              step="any"
              min="1"
              required
              value={stickout}
              className="font-mono"
              onChange={(e) => setStickout(e.target.value)}
            />
          </div>
          {was.collet && (
            <>
              <div>
                <Label htmlFor={`${uid}-type`}>Collet type</Label>
                <Select id={`${uid}-type`} value={colletType} onChange={(e) => setColletType(e.target.value)}>
                  <option value="">Not set</option>
                  {COLLET_TYPES.map((c) => (
                    <option key={c} value={c}>
                      {COLLET_TYPE_LABEL[c]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor={`${uid}-size`}>Collet size</Label>
                <Input
                  id={`${uid}-size`}
                  value={colletSize}
                  maxLength={20}
                  placeholder={was.collet.worksOut ? `${was.collet.worksOut}, from the shank` : `1/4" or 6mm`}
                  onChange={(e) => setColletSize(e.target.value)}
                />
              </div>
            </>
          )}
          {was.lbsMm !== null && (
            <div>
              <Label htmlFor={`${uid}-lbs`}>LBS ({was.unit === "INCH" ? "in" : "mm"})</Label>
              <Input id={`${uid}-lbs`} type="number" step="any" min="0" required value={lbs} className="font-mono" onChange={(e) => setLbs(e.target.value)} />
            </div>
          )}
        </div>

        {ext.map((x, i) => (
          <div key={i} className="mt-3 grid items-end gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Label htmlFor={`${uid}-ext-${i}`}>{i === 0 ? "Extension" : "Extension in that one"}</Label>
              <Select id={`${uid}-ext-${i}`} value={x.id} required onChange={(e) => setOneExt(i, { id: e.target.value })}>
                <option value="">Choose an extension</option>
                {choices.extensions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor={`${uid}-out-${i}`}>Sticks out of the {i === 0 ? "holder" : "first one"} (mm)</Label>
              <Input
                id={`${uid}-out-${i}`}
                type="number"
                step="any"
                min="0.001"
                required
                value={x.out}
                className="font-mono"
                onChange={(e) => setOneExt(i, { out: e.target.value })}
              />
            </div>
          </div>
        ))}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          {ext.length < 2 && choices.extensions.length > 0 && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setExt([...ext, { id: "", out: "" }])}>
              {ext.length === 0 ? "Add an extension" : "Add a second extension"}
            </Button>
          )}
          {ext.length > 0 && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setExt(ext.slice(0, -1))}>
              {ext.length === 1 ? "Remove the extension" : "Remove the second extension"}
            </Button>
          )}
          {choices.extensions.length === 0 && (
            <span>
              Built with an extension?{" "}
              <Link href="/components/new?kind=EXTENSION" className="text-accent hover:underline">
                Add it to Components
              </Link>{" "}
              first.
            </span>
          )}
          {out > 0 && out < total && <span>The stickout is the whole tool&apos;s, so the cutter sticks out {formatMm(total - out)} of the extension.</span>}
        </div>

        {was.seats.map((s) => (
          <InsertFields
            key={s.seat}
            title={s.seat ? `${s.seat} inserts` : "Inserts"}
            value={picks[s.seat]}
            onChange={(d) => setPicks({ ...picks, [s.seat]: d })}
            choices={choices.inserts}
          />
        ))}
        {was.waiting && (
          <p className="mt-3 text-sm text-ink-soft">
            Another cutter is another RTA:{" "}
            <Link href="/rtas/new" className="text-accent hover:underline">
              make a new one
            </Link>
            .
          </p>
        )}
        {kept !== "job" && !was.waiting && (
          <p className="mt-3 text-sm text-ink-soft">
            Another cutter is another RTA: change the cutter in Fusion&apos;s Standard Tools, then press Replace on the{" "}
            <Link href="/import" className="text-accent hover:underline">
              Fusion import page
            </Link>
            .{was.seats.length > 0 && " To use this body with two kinds of inserts, add a second tool to Standard Tools with its own T number, then read Fusion again."}
          </p>
        )}
      </Section>

      <Section title="Where it's kept">
        <div className="grid gap-3 sm:grid-cols-3">
          {kept !== "job" && (
            <div className="sm:col-span-2">
              <Label htmlFor={`${uid}-kept`}>How it&apos;s kept</Label>
              <Select id={`${uid}-kept`} value={kept} onChange={(e) => setKept(e.target.value as Kept)}>
                <option value="slot">Built, with its own T number</option>
                <option value="shelf">Built, without a T number</option>
                <option value="on-demand">Built when a job needs it</option>
              </Select>
            </div>
          )}
          {kept === "slot" && (
            <div>
              <Label htmlFor={`${uid}-t`}>T number ({FIRST_PERMANENT} to {MACHINE.highestTool})</Label>
              <Input
                id={`${uid}-t`}
                type="number"
                step="1"
                min="21"
                max={MACHINE.highestTool}
                required
                value={toolNumber}
                className="font-mono"
                onChange={(e) => setToolNumber(e.target.value)}
              />
            </div>
          )}
          <div className="sm:col-span-2 sm:col-start-1">
            <Label htmlFor={`${uid}-rack`}>Rack or cart (blank: not set)</Label>
            <Input id={`${uid}-rack`} value={rack} maxLength={40} list={`${uid}-racks`} autoComplete="off" onChange={(e) => setRack(e.target.value)} />
            <datalist id={`${uid}-racks`}>
              {choices.racks.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </div>
          {rack.trim() !== "" && (
            <div>
              <Label htmlFor={`${uid}-position`}>Position</Label>
              <Input
                id={`${uid}-position`}
                type="number"
                step="1"
                min="1"
                max="100"
                required
                value={position}
                className="font-mono"
                onChange={(e) => setPosition(e.target.value)}
              />
            </div>
          )}
        </div>
      </Section>

      <Section title="Touch-off">
        <Select aria-label="Touch-off" value={touchOff} className="sm:w-64" onChange={(e) => setTouchOff(e.target.value as "AUTO" | "MANUAL")}>
          <option value="AUTO">Automatic (OTS)</option>
          <option value="MANUAL">Manual</option>
        </Select>
        {touchOff === "AUTO" && was.overLimit && (
          <p className="mt-2 text-sm text-warning">
            The cutter is {was.overLimit.size}, over the {was.overLimit.limit} limit. Automatic is only right for a pointed drill, a ball, a tap, or a tip that&apos;s
            flat for less than that.
          </p>
        )}
      </Section>

      <Section title="In the tool changer">
        <Select aria-label="In the tool changer" value={changerSize} className="sm:w-64" onChange={(e) => setChangerSize(e.target.value as ChangerSize | "")}>
          {(["", ...CHANGER_SIZES] as const).map((c) => (
            <option key={c} value={c}>
              {CHANGER_SIZE_CHOICE[c]}
            </option>
          ))}
        </Select>
        {changerSize !== "" && <p className="mt-2 text-sm text-ink-soft">The app can&apos;t set this at the control. {markPocket(changerSize)}</p>}
        {changerSize === "" && was.changerSize !== null && <p className="mt-2 text-sm text-ink-soft">Clear the mark on its pocket at the control too.</p>}
        {changerSize !== "LARGE" && (was.cutterDiameterMm ?? 0) > LARGE_OVER_MM && (
          <p className="mt-2 text-sm text-warning">The cutter is {formatMm(was.cutterDiameterMm)} across, over 2.5&quot;. Leave it like this only if it folds smaller in the changer.</p>
        )}
      </Section>

      {asks && (
        <Section title={`You changed the ${[otherExt && "extension", otherInserts && "inserts"].filter(Boolean).join(" and ")}. Which is it?`}>
          {[
            { value: true, label: "The tool itself is different now. Its length has to be touched off again." },
            { value: false, label: "The tool was always like this, only the app had it wrong. Keep its length." },
          ].map((o) => (
            <label key={String(o.value)} className="flex items-start gap-2 py-1 text-sm">
              <input
                type="radio"
                name={`${uid}-changed`}
                required
                checked={toolChanged === o.value}
                onChange={() => setAnswer({ about: parts, toolChanged: o.value })}
                className="mt-0.5 accent-accent"
              />
              {o.label}
            </label>
          ))}
        </Section>
      )}

      {(rebuilt || otherLength || moves) && (
        <div role="status" className="space-y-2 border-t border-line pt-4 text-sm">
          {otherLength && gauge !== null && total > 0 && (
            <p className="text-warning">
              Its length changes to about {formatMm(gauge + total)}.{was.lbsMm !== null && " Check the LBS and the description too."}
            </p>
          )}
          {rebuilt && built && (
            <p className="text-warning">
              The app won&apos;t use the length it has now, and its wear starts at zero. Touch it off{t !== null && !Number.isNaN(t) ? ` in T${t}` : " before you use it"}
              .
            </p>
          )}
          {moves && built && t !== null && !rebuilt && <p className="text-warning">Put it in T{t} on the machine and touch it off there.</p>}
          {moves && was.toolNumber !== null && (
            <p className="text-warning">
              Programs already posted with T{was.toolNumber} still call T{was.toolNumber}. Post them again before you run them.
            </p>
          )}
          {otherLength && (
            <p className="text-warning">
              Programs you already have were made with the old {[otherHolder && "holder", otherStickout && "stickout"].filter(Boolean).join(" and ")}. Update the tool in
              them and check for collisions before you run them.
            </p>
          )}
          {inFusion && (
            <p>
              This only changes the app. Change the {inFusion} in Fusion&apos;s Standard Tools too
              {otherLength && ", or Tool Swap will say programs are out of date"}.
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
      </div>
      <FieldError>{error ?? undefined}</FieldError>
    </form>
  );
}
