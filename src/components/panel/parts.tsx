"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export function Heading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3">
      <h1 className="text-base font-semibold text-ink">{title}</h1>
      {children && <p className="text-xs text-ink-soft">{children}</p>}
    </div>
  );
}

export function Message({ tone, children }: { tone: "danger" | "warning" | "success"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "success" ? "status" : "alert"}
      className={cn(
        "my-3 flex gap-2 rounded-[var(--radius-control)] border p-2.5 text-xs",
        tone === "danger" && "border-danger/40 bg-danger/10 text-danger",
        tone === "warning" && "border-warning/40 bg-warning/10 text-ink",
        tone === "success" && "border-success/40 bg-success/10 text-ink",
      )}
    >
      {tone !== "success" && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
}

/** A button that asks first, in the panel itself: a browser dialog would freeze Fusion. */
export function ConfirmButton({
  ask,
  confirm,
  onConfirm,
  children,
  ...button
}: { ask: React.ReactNode; confirm: string; onConfirm: () => void } & Omit<ButtonProps, "onClick">) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button size="sm" {...button} onClick={() => setAsking(true)}>
        {children}
      </Button>
    );
  }
  return (
    <div role="group" className="w-full rounded-[var(--radius-control)] border border-line-strong bg-surface p-3">
      <div className="space-y-1 text-xs text-ink">{ask}</div>
      <div className="mt-2 flex gap-2">
        <Button
          size="sm"
          variant={button.variant === "danger" ? "danger" : "primary"}
          disabled={button.disabled}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          {confirm}
        </Button>
        <Button size="sm" variant="ghost" autoFocus onClick={() => setAsking(false)}>
          Not now
        </Button>
      </div>
    </div>
  );
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "That didn't work.");

/** Other changeovers open for this document: their job tools keep their T2 to T20 numbers. */
export function OlderOpen({ count, openPage }: { count: number; openPage: (path: string) => void }) {
  if (count === 0) return null;
  return (
    <Message tone="warning">
      <p>
        {count} older changeover{count === 1 ? " is" : "s are"} still open for this document, holding tool numbers. Finish or cancel{" "}
        {count === 1 ? "it" : "them"} first, or a new check gives its job tools other numbers.{" "}
        <button type="button" className="underline" onClick={() => openPage("/changeovers")}>
          See {count === 1 ? "it" : "them"}
        </button>
      </p>
    </Message>
  );
}
