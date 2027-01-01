"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CutterForm } from "@/components/cutter-form";
import { HolderForm } from "@/components/holder-form";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/input";
import type { CutterDraft } from "@/lib/cutter-form";
import type { HolderDraft } from "@/components/holder-form";

/** "Edit" (and "Delete", for a holder nothing uses) on the page of a cutter or holder made in the app. */
export function MadeHereControls({ id, makers, ...item }: { id: string; makers: string[] } & ({ cutter: CutterDraft } | { holder: HolderDraft; canDelete: boolean })) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { save, pending, error } = useSave();
  const close = () => setOpen(false);

  async function remove() {
    if (!window.confirm("Delete this holder? It can't be undone.")) return;
    if (await save("DELETE", `/api/components/${id}`)) router.push("/components?kind=HOLDER");
  }

  if (open) return "cutter" in item ? <CutterForm id={id} values={item.cutter} makers={makers} onDone={close} /> : <HolderForm id={id} values={item.holder} makers={makers} onDone={close} />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit
      </Button>
      {"holder" in item && item.canDelete && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => void remove()}>
          Delete
        </Button>
      )}
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}

/** "It was a mistake" on an RTA made in the app that was never built. */
export function WithdrawRta({ id, rtaNumber }: { id: string; rtaNumber: number }) {
  const { save, pending, error } = useSave();
  return (
    <div className="mt-3">
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (window.confirm(`Retire RTA #${rtaNumber}? Its number isn't used again.`)) void save("POST", `/api/rtas/${id}/withdraw`);
        }}
      >
        Made by mistake? Retire it
      </Button>
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}
