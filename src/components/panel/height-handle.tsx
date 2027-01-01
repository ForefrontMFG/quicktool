"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { errorText } from "@/components/panel/parts";
import { askFusion } from "@/lib/panel/bridge";
import { dragHeight, type HeightRequest } from "@/lib/panel/drag-height";

// Fusion gives a docked panel the whole side of the view and no edge to drag,
// so the panel has its own along the bottom.

const ask = (data: HeightRequest) => askFusion<{ height?: number }>("height", data);
const STEP = 20;

export function HeightHandle({ onError }: { onError: (message: string | null) => void }) {
  const drag = useRef<((screenY: number, done: boolean) => void) | null>(null);

  const failed = (e: unknown) => onError(errorText(e));

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    onError(null);
    drag.current = dragHeight(e.screenY, ask, failed);
  }

  function end(e: PointerEvent<HTMLDivElement>) {
    drag.current?.(e.screenY, true);
    drag.current = null;
  }

  async function step(e: KeyboardEvent<HTMLDivElement>) {
    const by = e.key === "ArrowUp" ? -STEP : e.key === "ArrowDown" ? STEP : 0;
    if (by === 0) return;
    e.preventDefault();
    try {
      const { height } = await ask({});
      if (height !== undefined) await ask({ height: height + by, save: true });
    } catch (err) {
      failed(err);
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Panel height"
      tabIndex={0}
      title="Drag to change the panel's height. Double-click to reset it."
      onPointerDown={start}
      onPointerMove={(e) => drag.current?.(e.screenY, false)}
      onPointerUp={end}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => void ask({ reset: true }).catch(failed)}
      onKeyDown={(e) => void step(e)}
      className="group fixed inset-x-0 bottom-0 z-10 flex h-3.5 cursor-ns-resize touch-none items-center justify-center border-t border-line bg-surface select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
    >
      <span className="h-1 w-10 rounded-full bg-ink-soft/50 group-hover:bg-accent" />
    </div>
  );
}
