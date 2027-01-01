// The add-in's post (addin/QuickTool/qt/depths.cps), with a stand-in for Fusion's post engine.
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

class Vector {
  constructor(public x: number, public y: number, public z: number) {}
  get length() { return Math.hypot(this.x, this.y, this.z); }
  static diff = (a: Vector, b: Vector) => new Vector(a.x - b.x, a.y - b.y, a.z - b.z);
  static sum = (a: Vector, b: Vector) => new Vector(a.x + b.x, a.y + b.y, a.z + b.z);
  static product = (a: Vector, n: number) => new Vector(a.x * n, a.y * n, a.z * n);
}

const CUT = 2, FINISH = 14, RAMP = 9, HELIX = 6, LINK = 4;
type Move = [movement: number, x: number, y: number, z: number];
const source = readFileSync(path.join(import.meta.dirname, "../../../addin/QuickTool/qt/depths.cps"), "utf8");

/** Runs one operation through the post: a T34-like reach tool, 9.5 mm with 21 mm flutes, in a part 40 mm high. */
function post(moves: Move[], parameters: Record<string, unknown> = {}, tool: Record<string, unknown> = {}, holes: [number, number, number][] = [], cycle = "tapping") {
  let at = new Vector(0, 0, 100);
  const lines: string[] = [];
  const all: Record<string, unknown> = {
    "operation-comment": "Contour 90°", "operation-strategy": "contour2d", "operation:tool_diameter": 9.5, "operation:surfaceZHigh": 40,
    "operation:topHeight_mode": "from stock top", "operation:topHeight_value": 41, "operation:maximumStepdown": 0, ...parameters,
  };
  const context = vm.createContext({
    Vector, MM: 1, CAPABILITY_MILLING: 1, TOOL_DRILL: 1, TOOL_DRILL_SPOT: 2, TOOL_TAP_RIGHT_HAND: 3, TOOL_TAP_LEFT_HAND: 4, TOOL_MILLING_CHAMFER: 6, spatial: (n: number) => n, toRad: (n: number) => (n * Math.PI) / 180,
    MOVEMENT_CUTTING: CUT, MOVEMENT_REDUCED: 13, MOVEMENT_FINISH_CUTTING: FINISH, MOVEMENT_RAMP: RAMP, MOVEMENT_RAMP_HELIX: HELIX, MOVEMENT_RAMP_PROFILE: 7, MOVEMENT_RAMP_ZIG_ZAG: 8,
    tool: { number: 34, type: 5, diameter: 9.5, shaftDiameter: 8.7, fluteLength: 21, shoulderLength: 21, taperAngle: 0, ...tool },
    hasParameter: (n: string) => all[n] !== undefined, getParameter: (n: string) => all[n], getCurrentPosition: () => at, movement: 0, cycle: {}, cycleType: "",
    currentSection: { isMultiAxis: () => false, workPlane: { right: new Vector(1, 0, 0), up: new Vector(0, 1, 0), forward: new Vector(0, 0, 1) }, workOrigin: new Vector(0, 0, 0) },
    writeln: (l: string) => lines.push(l),
  });
  vm.runInContext(source, context);
  const call = (code: string) => vm.runInContext(code, context);
  call("onOpen(); onSection()");
  for (const [x, y, z] of holes) call(`cycleType = "${cycle}"; cycle = { depth: 20 }; onCyclePoint(${x}, ${y}, ${z})`);
  for (const [movement, x, y, z] of moves) {
    call(`movement = ${movement}; onLinear(${x}, ${y}, ${z}, 100)`);
    at = new Vector(x, y, z);
  }
  call("onSectionEnd(); onClose()");
  expect(lines.at(-1)).toBe("END");
  expect(lines.join("")).toMatch(/^[\x20-\x7e]*$/);
  return JSON.parse(lines[0]) as { kind: string; depthMm?: number; holes: number; topMm?: number; partTopMm?: number; lowestMm: number; stepdownMm?: number; cuts: [number, number, number, number | null][] };
}

const around = (w: number, h: number, z: number, move = CUT): Move[] => [[LINK, 0, 0, z], [move, w, 0, z], [move, w, h, z], [move, 0, h, z], [move, 0, 0, z]];
const levels = (w: number, h: number, step: number) => Array.from({ length: Math.ceil(40 / step) }, (_, i) => around(w, h, 40 - step * (i + 1))).flat();
/** The furthest down it went at once among the places written; Infinity where nothing was cut above. */
const once = (moves: Move[]) => Math.max(...post(moves).cuts.filter((c) => c[2] < 0.1).map((c) => c[3] ?? Infinity));

describe("the depths post", () => {
  it("knows the pass above on a big chamfer, where each step also moves sideways", () => {
    // A 12 mm chamfer around a 60 x 40 pocket, cut in steps from the top down. T77 at 45 degrees, T86 at 60.
    for (const [diameter, step, slope] of [[9.525, 3, 1], [9.525, 3.8, 1], [6.35, 2.6, 1], [6.35, 1.4, Math.sqrt(3)], [12.7, 5, 1]]) {
      const count = Math.ceil(12 / step);
      const passes = Array.from({ length: count }, (_, i) => {
        const up = (count - 1 - i) * step;
        return around(60 + 2 * up * slope, 40 + 2 * up * slope, up).map(([m, x, y, z]): Move => [m, x - up * slope, y - up * slope, z]);
      }).flat();
      const cuts = post(passes, { "operation:tool_diameter": diameter }, { type: 6, diameter, fluteLength: step }).cuts;
      const lower = cuts.filter((c) => c[2] < (count - 1) * step - 0.1);
      expect(lower.length).toBeGreaterThan(50);
      expect(lower.filter((c) => c[3] === null || c[3] > step + 0.05), `${diameter} mm, ${step} mm steps`).toEqual([]);
    }
  });

  it("knows the pass above every place, however big the contour", () => {
    for (const [w, h, step] of [[60, 40, 2], [150, 100, 2], [300, 200, 2], [300, 200, 5]]) expect(once(levels(w, h, step)), `${w} × ${h}, ${step} mm`).toBe(step);
    expect(once(around(60, 40, 0))).toBe(Infinity);
  });

  it("keeps finishing apart from roughing, and areas apart from each other", () => {
    expect(once([...levels(60, 40, 5), ...around(60, 40, 0, FINISH)])).toBe(Infinity);
    const ledge = around(20, 20, 15).map(([m, x, y, z]): Move => [m, x + 200, y, z]);
    expect(once([...around(60, 40, 0), ...ledge])).toBe(Infinity);
  });

  it("counts a ramp down the same path, not a helix in the middle", () => {
    const ring = (r: number, move: number, height: (turn: number) => number, turns: number): Move[] =>
      Array.from({ length: turns * 36 + 1 }, (_, i): Move => [move, r * Math.cos((i * Math.PI) / 18), r * Math.sin((i * Math.PI) / 18), height(i / 36)]);
    const down = (t: number) => Math.max(0, 40 - 2 * t);
    expect(once([...ring(20, RAMP, down, 20), ...ring(20, CUT, () => 0, 1)])).toBeLessThanOrEqual(2.1);
    for (const pocket of [2.25, 3.25, 4.25, 5.25]) {
      expect(once([...ring(pocket - 1, HELIX, down, 20), [LINK, pocket, 0, 0], ...ring(pocket, CUT, () => 0, 1)]), `${pocket}`).toBe(Infinity);
    }
  });

  it("writes a place every 2 mm, so a narrow wall isn't stepped over", () => {
    expect(post(around(300, 200, 0)).cuts).toHaveLength(500);
  });

  it("writes one place when no wall can pass the flutes, and the lowest height always", () => {
    const shallow = post([...around(60, 40, 30), ...around(60, 40, 19)]);
    expect([shallow.cuts.length, shallow.lowestMm]).toEqual([1, 19]);
    expect(post(around(60, 40, 30), {}, { type: 6 }).cuts.length).toBeGreaterThan(50); // a chamfer mill's angle can be shorter
    expect(post(around(60, 40, 18.9)).cuts.length).toBeGreaterThan(50);
    expect(post(around(60, 40, 30), { "operation:surfaceZHigh": undefined }).cuts.length).toBeGreaterThan(50);
  });

  it("gives a tap's depth, and the bottom of every hole a chamfer mill drills", () => {
    for (const type of [3, 4]) expect(post([], {}, { type }, [[1, 2, 20]])).toMatchObject({ kind: "tap", depthMm: 20, holes: 1 });
    const drilled = post([], {}, {}, [[1, 2, 18], [5, 6, 18]]);
    expect([drilled.kind, drilled.holes, drilled.cuts.map((c) => c.slice(0, 3))]).toEqual(["other", 2, [[1, 2, 18], [5, 6, 18]]]);
    // A thread mill goes around that point, not down on it.
    expect(post([], {}, {}, [[1, 2, 18]], "thread-milling")).toMatchObject({ holes: 1, cuts: [] });
  });

  it("only gives a top height that says where it is, in mm", () => {
    const top = (mode: string, more = {}) => post(around(9, 9, 0), { "operation:topHeight_mode": mode, ...more }).topMm;
    expect([top("from stock top"), top("from surface top"), top("from point")]).toEqual([41, 41, 41]);
    expect([top("from hole top"), top("from contour"), top("from bottom")]).toEqual([undefined, undefined, undefined]);
    const inch = { "operation:tool_diameter": 9.5 / 25.4, "operation:topHeight_value": 2, "operation:surfaceZHigh": 1 };
    const read = post(around(9, 9, 0), inch);
    expect([read.topMm, read.partTopMm]).toEqual([expect.closeTo(50.8), expect.closeTo(25.4)]);
  });
});
