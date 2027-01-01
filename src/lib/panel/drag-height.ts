/** What the page asks the add-in about the panel's height; nothing set just asks for it. */
export type HeightRequest = { height?: number; save?: boolean; reset?: boolean };

/**
 * One drag of the panel's bottom edge, from `startY` on the screen (the page's
 * own coordinates move with the edge). Call the result with each new position,
 * `done` on release.
 *
 * One request at a time, and only the newest position waits, so the panel never
 * falls behind the pointer. A drag that's over before Fusion has said how tall
 * the panel was still counts.
 */
export function dragHeight(
  startY: number,
  ask: (data: HeightRequest) => Promise<{ height?: number }>,
  onError: (e: unknown) => void,
): (screenY: number, done: boolean) => void {
  let from: number | undefined;
  let next: { by: number; done: boolean } | null = null;
  let moved = false;
  let busy = false;
  let failed = false;

  const send = async () => {
    busy = true;
    try {
      from ??= (await ask({})).height;
      while (next && from !== undefined) {
        const { by, done } = next;
        next = null;
        await ask({ height: from + by, save: done });
      }
    } catch (e) {
      failed = true; // the rest of this drag does nothing
      onError(e);
    }
    busy = false;
  };

  void send();
  return (screenY, done) => {
    moved ||= screenY !== startY;
    if (!moved || failed) return; // a click, or Fusion said no
    next = { by: screenY - startY, done };
    if (!busy) void send();
  };
}
