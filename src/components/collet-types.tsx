"use client";

import Link from "next/link";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Select } from "@/components/ui/input";
import { COLLET_TYPE_LABEL, COLLET_TYPES } from "@/lib/collets";

type Use = { id: string; rtaNumber: number | null; name: string; type: string | null };
export type ColletGroup = { label: string; addHref: string; stocked: { id: string; name: string; where: string | null }[]; uses: Use[] };

function TypeSelect({ value, label, onPick, disabled }: { value: string | null; label: string; onPick: (type: string | null) => void; disabled: boolean }) {
  return (
    <Select value={value ?? ""} disabled={disabled} aria-label={label} className="h-8 w-40" onChange={(e) => onPick(e.target.value || null)}>
      <option value="">Not set</option>
      {COLLET_TYPES.map((t) => (
        <option key={t} value={t}>
          {COLLET_TYPE_LABEL[t]}
        </option>
      ))}
    </Select>
  );
}

/** The collets the tools use, worked out from holder and shank, with the one thing that isn't known: the type. */
export function ColletTypes({ groups }: { groups: ColletGroup[] }) {
  const { save, pending, error } = useSave();
  const unset = groups.flatMap((g) => g.uses).filter((u) => u.type === null);
  const total = groups.reduce((n, g) => n + g.uses.length, 0);
  const set = (rtaIds: string[], type: string | null) => void save("POST", "/api/rtas/collets", { rtaIds, type });

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold text-ink">Collets your tools use</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Worked out from each tool&apos;s holder and shank. {unset.length === 0 ? `All ${total} have a type.` : `${unset.length} of ${total} tools have no collet type yet.`}
      </p>
      {unset.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`Set the ${unset.length} tools without a type to Standard? Set the sealed, coolant port and tap ones first.`)) set(unset.map((u) => u.id), "STANDARD");
            }}
          >
            Set the other {unset.length} to Standard
          </Button>
          <span className="text-sm text-ink-soft">Set the special ones first.</span>
        </div>
      )}
      <FieldError>{error ?? undefined}</FieldError>
      <div className="mt-4 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
        {groups.map((g) => (
          <details key={g.label} className="group">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm hover:bg-surface-sunk">
              <span className="font-medium text-ink">{g.label}</span>
              <span className="text-ink-soft">
                {g.uses.length} tool{g.uses.length === 1 ? "" : "s"}
                {g.uses.some((u) => u.type === null) && `, ${g.uses.filter((u) => u.type === null).length} without a type`}
              </span>
              <span className="ml-auto text-ink-soft">{g.stocked.length > 0 ? g.stocked.map((s) => s.where ?? s.name).join(", ") : "Not in the parts list"}</span>
            </summary>
            <div className="px-4 pb-3">
              <ul className="divide-y divide-line text-sm">
                {g.uses.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <Link href={`/rtas/${u.id}`} className="hover:text-accent">
                      <span className="font-mono font-medium">#{u.rtaNumber ?? "—"}</span> {u.name}
                    </Link>
                    <TypeSelect value={u.type} label={`Collet type for RTA ${u.rtaNumber ?? ""} ${u.name}`} disabled={pending} onPick={(t) => set([u.id], t)} />
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                {g.uses.length > 1 && (
                  <span className="flex items-center gap-2 text-ink-soft">
                    All {g.uses.length}:
                    <TypeSelect
                      value={g.uses.every((u) => u.type === g.uses[0].type) ? g.uses[0].type : null}
                      label={`Collet type for all ${g.uses.length} tools with ${g.label}`}
                      disabled={pending}
                      onPick={(t) => set(g.uses.map((u) => u.id), t)}
                    />
                  </span>
                )}
                {g.stocked.map((s) => (
                  <Link key={s.id} href={`/components/${s.id}`} className="text-accent hover:underline">
                    {s.name}
                  </Link>
                ))}
                <Link href={g.addHref} className="text-accent hover:underline">
                  Add this collet to the parts list
                </Link>
              </div>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
