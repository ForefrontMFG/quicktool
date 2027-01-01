// Is a plan's stored line still true? A plan is made at Check and loaded hours
// later; the RTA may have been rebuilt, taken apart or measured again since.
// Pure: callers read the builds.

export type StaleBuild = {
  id: string;
  builtAt: Date;
  needsTouchOff: boolean;
};

export type StaleLine = {
  action: string;
  toolNumber: number | null;
  rtaNumber: number | null;
  /** Check said to build it first. */
  needsBuild: boolean;
  /** The line's RTA's current BUILT build, or null when it has none. */
  build: StaleBuild | null;
};

/** What matters here of a build row. */
export function toStaleBuild(b: {
  id: string;
  builtAt: Date;
  needsTouchOff: boolean;
}): StaleBuild {
  return {
    id: b.id,
    builtAt: b.builtAt,
    needsTouchOff: b.needsTouchOff,
  };
}

function isStale(planCreatedAt: Date, l: StaleLine): boolean {
  const b = l.build;
  if (l.action === "READY" || l.action === "LOAD_POCKET") {
    return !b || b.needsTouchOff || b.builtAt.getTime() > planCreatedAt.getTime();
  }
  // Check found it built, and it has been taken apart since.
  return l.action === "BUILD_TOUCH_OFF" && !l.needsBuild && !b;
}

/**
 * The lines whose RTA changed since the plan was made. A line whose RTA can't
 * be found counts as changed: when in doubt, refuse.
 */
export function staleLines(planCreatedAt: Date, lines: StaleLine[]): StaleLine[] {
  return lines.filter((l) => l.toolNumber !== null && isStale(planCreatedAt, l));
}

/** One sentence naming each stale tool once; "" when none. The caller adds what to do. */
export function staleMessage(stale: StaleLine[]): string {
  const seen = new Set<number>();
  const names: string[] = [];
  for (const l of stale) {
    if (l.toolNumber === null || seen.has(l.toolNumber)) continue;
    seen.add(l.toolNumber);
    names.push(l.rtaNumber === null ? `T${l.toolNumber}` : `T${l.toolNumber} (RTA #${l.rtaNumber})`);
  }
  if (names.length === 0) return "";
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${who} changed since Check: rebuilt, taken apart or measured again.`;
}
