"use client";

import { useState } from "react";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Select } from "@/components/ui/input";
import { binName } from "@/lib/small-bins";

export type BinCandidate = { id: string; ct: number; name: string; bin: number; note: string | null };

/** Picks the cutter for a free small or oversize bin. Its old bin is free after that. */
export function SmallBinPicker({ bin, groups }: { bin: number; groups: { label: string; cutters: BinCandidate[] }[] }) {
  const [id, setId] = useState("");
  const { save, pending, error } = useSave();
  const picked = groups.flatMap((g) => g.cutters).find((c) => c.id === id);
  return (
    <form
      className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (picked) void save("POST", `/api/components/${picked.id}/bin`, { action: "take", bin, holder: null, useUpFirst: false });
      }}
    >
      <Select value={picked ? id : ""} aria-label={`Cutter for bin ${binName(bin)}`} className="max-w-lg" disabled={pending} onChange={(e) => setId(e.target.value)}>
        <option value="">Free. Pick a cutter…</option>
        {groups
          .filter((g) => g.cutters.length > 0)
          .map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.cutters.map((c) => (
                <option key={c.id} value={c.id}>
                  {[`CT #${c.ct}`, c.name, `bin ${c.bin}`, c.note].filter(Boolean).join(" · ")}
                </option>
              ))}
            </optgroup>
          ))}
      </Select>
      {picked && (
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Moving…" : `Move it and free bin ${picked.bin}`}
        </Button>
      )}
      <FieldError>{error ?? undefined}</FieldError>
    </form>
  );
}
