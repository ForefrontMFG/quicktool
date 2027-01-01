import { describe, expect, it } from "vitest";
import { staleLines, staleMessage, toStaleBuild, type StaleBuild, type StaleLine } from "@/lib/changeover/stale";

const created = new Date("2026-12-01T10:00:00Z");
const build = (over: Partial<StaleBuild> = {}): StaleBuild => ({
  id: "b1",
  builtAt: new Date("2026-11-20T10:00:00Z"),
  needsTouchOff: false,
  ...over,
});
const ready = (action: string, b: StaleBuild | null, over: Partial<StaleLine> = {}): StaleLine => ({
  action,
  toolNumber: 53,
  rtaNumber: 53,
  needsBuild: false,
  build: b,
  ...over,
});
/** A guest in T5. */
const guest = (over: Partial<StaleLine> = {}) => ready("READY", build(), { toolNumber: 5, rtaNumber: 210, ...over });
const stale = (l: StaleLine) => staleLines(created, [l]).length === 1;

describe("READY and LOAD_POCKET lines", () => {
  it.each(["READY", "LOAD_POCKET"])("%s is fine with a build made before the plan", (a) => {
    expect(stale(ready(a, build()))).toBe(false);
  });

  it.each(["READY", "LOAD_POCKET"])("%s is out of date with no build", (a) => {
    expect(stale(ready(a, null))).toBe(true);
  });

  it.each(["READY", "LOAD_POCKET"])("%s is out of date when the build needs touch-off", (a) => {
    expect(stale(ready(a, build({ needsTouchOff: true })))).toBe(true);
  });

  it.each(["READY", "LOAD_POCKET"])("%s is out of date when built after the plan was made", (a) => {
    expect(stale(ready(a, build({ builtAt: new Date("2026-12-01T10:00:01Z") })))).toBe(true);
    expect(stale(ready(a, build({ builtAt: created })))).toBe(false);
  });
});

describe("other lines", () => {
  it("to load or touch off are out of date only when the tool was taken apart since", () => {
    expect(stale(ready("BUILD_TOUCH_OFF", null))).toBe(true);
    expect(stale(ready("BUILD_TOUCH_OFF", null, { needsBuild: true }))).toBe(false);
    expect(stale(ready("BUILD_TOUCH_OFF", build({ needsTouchOff: true })))).toBe(false);
  });

  it("are never out of date", () => {
    expect(stale(ready("JOB_BUILD", null))).toBe(false);
    expect(stale(ready("SOMETHING_ELSE", build({ needsTouchOff: true })))).toBe(false);
  });

  it("are skipped without a tool number, but an RTA that can't be found counts as changed", () => {
    expect(staleLines(created, [guest({ toolNumber: null, build: null })])).toEqual([]);
    const lost = guest({ rtaNumber: null, build: null });
    expect(staleLines(created, [lost])).toEqual([lost]);
    expect(staleMessage([lost])).toMatch(/^T5 changed since Check/);
  });

  it("returns only the stale ones among many", () => {
    const a = guest();
    const b = guest({ toolNumber: 6, build: null });
    expect(staleLines(created, [a, b])).toEqual([b]);
    expect(staleLines(created, [])).toEqual([]);
  });
});

describe("staleMessage", () => {
  const l = (tool: number, rta: number) => guest({ toolNumber: tool, rtaNumber: rta });
  const tail = "changed since Check: rebuilt, taken apart or measured again.";

  it("names one tool", () => {
    expect(staleMessage([l(5, 210)])).toBe(`T5 (RTA #210) ${tail}`);
  });

  it("names two and three tools", () => {
    expect(staleMessage([l(5, 210), l(53, 53)])).toBe(`T5 (RTA #210) and T53 (RTA #53) ${tail}`);
    expect(staleMessage([l(5, 210), l(53, 53), l(7, 8)])).toBe(`T5 (RTA #210), T53 (RTA #53) and T7 (RTA #8) ${tail}`);
  });

  it("names a tool once even when two lines share it", () => {
    expect(staleMessage([l(5, 210), l(5, 210)])).toBe(`T5 (RTA #210) ${tail}`);
  });

  it("is empty with nothing stale", () => {
    expect(staleMessage([])).toBe("");
  });
});

describe("toStaleBuild", () => {
  it("keeps only what matters here", () => {
    const at = new Date("2026-11-20T10:00:00Z");
    const row = { id: "b1", builtAt: at, needsTouchOff: false, lengthTrusted: true };
    expect(toStaleBuild(row)).toEqual(build({ builtAt: at }));
  });
});
