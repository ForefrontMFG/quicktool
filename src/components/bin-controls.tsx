"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { BinChoice } from "@/lib/bins";
import { binName, isOversizeBin, isSmallBin, parseBin, SMALL_LIMIT, type SmallFit } from "@/lib/small-bins";

/** Take over another cutter's bin, or stop stocking this one. */
export function BinControls({
  itemId,
  ct,
  status,
  bin,
  replacedBy,
  waitingFor,
  rtas,
  choices,
  fit,
  canBeOversize,
}: {
  itemId: string;
  ct: number;
  status: "ACTIVE" | "PHASING_OUT" | "RETIRED";
  bin: number | null;
  /** While it's being used up: who gets its bin. */
  replacedBy: number | null;
  /** The bin held for this cutter, and who's still in it. */
  waitingFor: { ct: number; bin: number | null } | null;
  /** RTAs in use that have this cutter. */
  rtas: number;
  choices: BinChoice[];
  /** Whether it fits a small bin in its tube. */
  fit: SmallFit;
  /** A cutter, not an insert, that wouldn't fit a small bin. */
  canBeOversize: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [useUpFirst, setUseUpFirst] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choice = choices.find((c) => c.bin === parseBin(text)) ?? null;
  const nextOversize = choices.find((c) => isOversizeBin(c.bin) && !c.holder)?.bin ?? null;
  const free = choices.filter((c) => !c.holder && c.bin !== bin && (isOversizeBin(c.bin) ? c.bin === nextOversize : isSmallBin(c.bin) ? fit === "fits" : c.last));
  const blocked = !choice || choice.bin === bin || choice.heldFor !== null;

  async function act(body: object, question?: string) {
    if (question && !window.confirm(question)) return;
    setPending(true);
    setError(null);
    const res = await fetch(`/api/components/${itemId}/bin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const reply = await res?.json().catch(() => ({}));
    setPending(false);
    if (!res?.ok) {
      setError(typeof reply?.error === "string" ? reply.error : "That didn't save.");
      return;
    }
    setOpen(false);
    setText("");
    setUseUpFirst(false);
    router.refresh();
  }

  function note(): string {
    if (!text.trim()) return free.length > 0 ? `Free bins: ${free.map((c) => binName(c.bin)).join(", ")}` : "No bin has been freed yet. Pick the bin of the cutter this one replaces.";
    if (!choice) return `There's no bin ${text.trim().toUpperCase()} yet.`;
    if (choice.bin === bin) return `It's already in bin ${binName(choice.bin)}.`;
    if (choice.heldFor !== null) return `Bin ${binName(choice.bin)} is held for CT #${choice.heldFor}.`;
    if (choice.holder) return `Holds CT #${choice.holder.ct}, ${choice.holder.name}.`;
    return choice.last ? `Free. It last held CT #${choice.last.ct}, ${choice.last.name}.` : "Free. No cutter has used it.";
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      {bin !== null && isSmallBin(bin) && fit === "too-big" && (
        <p className="mb-3 text-sm text-warning">It&apos;s probably too big for a small bin, which takes cutters up to {SMALL_LIMIT}.</p>
      )}
      {status === "PHASING_OUT" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm text-ink">
            Being used up. CT #{replacedBy} gets bin {bin !== null && binName(bin)} after that.
          </p>
          <Button
            size="sm"
            disabled={pending}
            onClick={() => act({ action: "used-up" }, `Are all the CT #${ct} cutters gone from bin ${bin !== null && binName(bin)}? CT #${ct} is retired and CT #${replacedBy} takes the bin.`)}
          >
            It&apos;s used up
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => act({ action: "keep" })}>
            Keep stocking it
          </Button>
        </div>
      ) : waitingFor ? (
        <p className="text-sm text-ink">
          Moves to bin {waitingFor.bin !== null && binName(waitingFor.bin)} once CT #{waitingFor.ct} is used up.
        </p>
      ) : open ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (blocked) return;
            void act({ action: "take", bin: choice.bin, holder: choice.holder?.ct ?? null, useUpFirst: choice.holder !== null && useUpFirst });
          }}
        >
          <Label htmlFor="take-bin">Put CT #{ct} in bin</Label>
          <Input
            id="take-bin"
            value={text}
            autoComplete="off"
            autoFocus
            onChange={(e) => setText(e.target.value)}
            aria-describedby="take-bin-note"
            className="max-w-24"
          />
          <p id="take-bin-note" className="mt-1 text-sm text-ink-soft">
            {note()}
          </p>
          {choice && !blocked && isSmallBin(choice.bin) && fit !== "fits" && (
            <p className="mt-1 text-sm text-warning">
              {fit === "too-big"
                ? `It's probably too big: a small bin takes cutters up to ${SMALL_LIMIT}, in their tubes. Try it first.`
                : "The app doesn't have all its sizes, so try whether it fits in its tube first."}
            </p>
          )}
          {choice?.holder && !blocked && (
            <fieldset className="mt-3 grid gap-2 text-sm text-ink">
              <legend className="mb-1 font-medium">What happens to CT #{choice.holder.ct}?</legend>
              <label className="flex items-start gap-2">
                <input type="radio" name="old" className="mt-1" checked={!useUpFirst} onChange={() => setUseUpFirst(false)} />
                <span>It&apos;s gone. Retire it and take the bin now.</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="old" className="mt-1" checked={useUpFirst} onChange={() => setUseUpFirst(true)} />
                <span>Use it up first. The bin is held for CT #{ct} until then.</span>
              </label>
              {choice.holder.rtas > 0 && (
                <p className="text-warning">
                  {choice.holder.rtas} {choice.holder.rtas === 1 ? "RTA still uses" : "RTAs still use"} CT #{choice.holder.ct}. This doesn&apos;t change{" "}
                  {choice.holder.rtas === 1 ? "it" : "them"}.
                </p>
              )}
            </fieldset>
          )}
          <div className="mt-3 flex gap-2">
            <Button type="submit" size="sm" disabled={pending || blocked}>
              {pending ? "Saving…" : choice?.holder && useUpFirst ? `Hold bin ${binName(choice.bin)}` : `Take ${choice && !blocked ? `bin ${binName(choice.bin)}` : "the bin"}`}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => setOpen(true)}>
            {status === "RETIRED" ? "Stock it again in a bin" : "Take over another bin"}
          </Button>
          {status === "ACTIVE" && nextOversize !== null && canBeOversize && (bin === null || !isOversizeBin(bin)) && (
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => act({ action: "take", bin: nextOversize, holder: null, useUpFirst: false })}>
              Too big: move it to bin {binName(nextOversize)}
            </Button>
          )}
          {status === "ACTIVE" && (
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                act(
                  { action: "stop" },
                  `Stop stocking CT #${ct}? It's retired${bin !== null ? ` and bin ${binName(bin)} is free for another cutter` : ""}.${
                    rtas > 0 ? ` ${rtas} ${rtas === 1 ? "RTA still uses" : "RTAs still use"} it; ${rtas === 1 ? "it stays" : "they stay"} as ${rtas === 1 ? "it is" : "they are"}.` : ""
                  }`,
                )
              }
            >
              Stop stocking it
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
