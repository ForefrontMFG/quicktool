"use client";

import { useState } from "react";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/input";

/** The fastest the machine may turn, and the field that changes it. */
export function SpindleCapControl({ machineId, maxRpm }: { machineId: string; maxRpm: number }) {
  const { save, pending, error } = useSave();
  const [value, setValue] = useState<string | null>(null);

  if (value === null) {
    return (
      <p className="mt-1 text-sm text-ink-soft">
        Fastest spindle speed: <span className="text-ink">{maxRpm.toLocaleString("en-US")} rpm</span>
        <Button size="sm" variant="ghost" className="ml-1" onClick={() => setValue(String(maxRpm))}>
          Change
        </Button>
      </p>
    );
  }
  return (
    <form
      className="mt-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await save("PUT", `/api/machines/${machineId}`, { maxSpindleRpm: Number(value) })) setValue(null);
      }}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
        <label htmlFor="spindle-cap">Fastest spindle speed (rpm)</label>
        <Input id="spindle-cap" type="number" required min="1000" max="60000" step="1" className="w-28" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button size="sm" type="submit" disabled={pending}>
          Save
        </Button>
        <Button size="sm" type="button" variant="ghost" disabled={pending} onClick={() => setValue(null)}>
          Cancel
        </Button>
      </div>
      <FieldError>{error ?? undefined}</FieldError>
    </form>
  );
}
