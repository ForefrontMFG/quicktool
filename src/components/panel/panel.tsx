"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowLeftRight, Factory, Frame, Wrench } from "lucide-react";
import { FixturesTab } from "@/components/panel/fixtures-tab";
import { HeightHandle } from "@/components/panel/height-handle";
import { MachineTab } from "@/components/panel/machine-tab";
import { Message, errorText } from "@/components/panel/parts";
import { ToolSwapTab } from "@/components/panel/tool-swap-tab";
import { cn } from "@/lib/cn";
import { askFusion, fusionReady } from "@/lib/panel/bridge";

// The docked panel: a strip of buttons on the right edge, and the chosen
// section beside it.

const TABS = [
  { id: "swap", label: "Tool swap", icon: ArrowLeftRight },
  { id: "fixtures", label: "QuickStack", icon: Frame },
  { id: "machine", label: "Machine", icon: Factory },
] as const;
type TabId = (typeof TABS)[number]["id"];

// Fusion rebuilds the panel when the workspace changes, so the open section is remembered.
const KEY = "qt.tab";
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
const savedTab = (): TabId => TABS.find((t) => t.id === localStorage.getItem(KEY))?.id ?? "swap";
const saveTab = (id: TabId) => {
  localStorage.setItem(KEY, id);
  listeners.forEach((f) => f());
};

// Folded is simply "too narrow for a section": the add-in sets the width, or
// the person drags the edge.
const FOLDED_BELOW = 240;
const onResize = (f: () => void) => {
  window.addEventListener("resize", f);
  return () => window.removeEventListener("resize", f);
};
const isFolded = () => window.innerWidth < FOLDED_BELOW;

const railButton = "flex w-full flex-col items-center gap-1 rounded-[var(--radius-control)] px-1 py-2.5 text-[11px] leading-tight font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

function Logo() {
  return (
    <div className="-mx-1.5 -mt-1.5 mb-1.5 flex h-12 items-center justify-center border-b border-line">
      <span className="text-center text-xs leading-tight font-semibold text-accent">
        Quick
        <br />
        Tool
      </span>
    </div>
  );
}

export function Panel() {
  const tab = useSyncExternalStore(subscribe, savedTab, () => null);
  const folded = useSyncExternalStore(onResize, isFolded, () => false);
  const [inFusion, setInFusion] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void fusionReady().then((ok) => live && setInFusion(ok));
    return () => {
      live = false;
    };
  }, []);

  async function openPage(path: string) {
    setError(null);
    try {
      await askFusion("openPage", { path });
    } catch (e) {
      setError(errorText(e));
      if (isFolded()) await askFusion("fold", { folded: false }).catch(() => {});
    }
  }

  /** The open section's button folds the panel down to the buttons; any of them opens it again. */
  async function choose(id: TabId) {
    const fold = !folded && tab === id;
    if (!fold) saveTab(id);
    if (!fold && !folded) return;
    setError(null);
    try {
      await askFusion("fold", { folded: fold });
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div className="flex flex-1">
      <div hidden={folded} className="min-w-0 flex-1 overflow-x-hidden p-3 pb-6">
        {inFusion === false && (
          <Message tone="warning">
            <p>This page is made for the QuickTool panel inside Fusion. Here, only the machine list works.</p>
          </Message>
        )}
        {error && (
          <Message tone="danger">
            <p>{error}</p>
          </Message>
        )}
        {/* Stays mounted behind the other sections, so a write or a Check in progress keeps its result. */}
        {tab !== null && (
          <div hidden={tab !== "swap"}>
            <ToolSwapTab openPage={openPage} />
          </div>
        )}
        {tab === "fixtures" && <FixturesTab />}
        {tab === "machine" && <MachineTab openPage={openPage} />}
      </div>
      <nav aria-label="Panel sections" className={cn("sticky top-0 h-screen shrink-0 space-y-1 border-l border-line bg-surface p-1.5", folded ? "w-full" : "w-[74px]")}>
        <Logo />
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-expanded={tab === id && !folded}
            title={tab === id && !folded ? "Click again to fold the panel" : undefined}
            onClick={() => void choose(id)}
            className={cn(railButton, tab === id && !folded ? "bg-accent/10 text-accent" : "text-ink-soft hover:bg-surface-sunk hover:text-ink")}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {label}
          </button>
        ))}
        <button
          type="button"
          title="Opens in your browser"
          onClick={() => void openPage("/rtas")}
          className={cn(railButton, "text-ink-soft hover:bg-surface-sunk hover:text-ink")}
        >
          <Wrench className="h-5 w-5" aria-hidden="true" />
          Tool library
        </button>
      </nav>
      {inFusion && <HeightHandle onError={setError} />}
    </div>
  );
}
