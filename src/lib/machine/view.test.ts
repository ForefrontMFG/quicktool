import { describe, expect, it } from "vitest";
import { buildMachineView, buildSlotRow, type SlotInput } from "@/lib/machine/view";

const TOL = 0.05;
const reading = (o: Partial<NonNullable<SlotInput["reading"]>> = {}) => ({
  pocket: null,
  toolType: "END_MILL",
  lengthMm: 146.064,
  lengthWearMm: 0,
  diameterGeometryMm: 0,
  diameterWearMm: 0,
  ...o,
});
const slot = (o: Partial<SlotInput> = {}): SlotInput => ({
  toolNumber: 103,
  kind: "RESIDENT",
  reading: reading(),
  rta: { id: "r", rtaNumber: 103, name: "3.8MM 5XD LU 29 TSC Drill 10-24", nominalMm: 143.742, rackLabel: null },
  build: { measuredMm: 138.9998, source: "NOMINAL", trusted: false, needsTouchOff: false, lengthWearMm: 0, diameterWearMm: 0 },
  ...o,
});

describe("buildSlotRow flags", () => {
  it("is quiet for a long-reading tool once its length is trusted", () => {
    const row = buildSlotRow(slot({ build: { measuredMm: 146.064, source: "CONTROL", trusted: true, needsTouchOff: false, lengthWearMm: 0, diameterWearMm: 0 } }), TOL);
    expect(row.flags).toEqual([]);
    expect(row.diffMm).toBe(0);
  });

  it("flags a tool shorter than holder + stickout (crash risk), but not one within 0.25 mm", () => {
    expect(buildSlotRow(slot({ reading: reading({ lengthMm: 143.4 }) }), TOL).flags).toContain("SHORT");
    expect(buildSlotRow(slot({ reading: reading({ lengthMm: 143.6 }) }), TOL).flags).not.toContain("SHORT");
  });

  it("flags a trusted length the control no longer matches", () => {
    const trusted = { measuredMm: 146.0, source: "CONTROL", trusted: true, needsTouchOff: false, lengthWearMm: 0, diameterWearMm: 0 };
    expect(buildSlotRow(slot({ build: trusted }), TOL).flags).toEqual(["MISMATCH"]);
  });

  it("marks a build still on Fusion's nominal length when the control has a real one", () => {
    expect(buildSlotRow(slot(), TOL).flags).toEqual(["NOMINAL_ONLY"]);
  });

  it("flags a build waiting for its touch-off instead of NOMINAL_ONLY or MISMATCH, and counts it for attention", () => {
    const wait = (o: object) => ({ measuredMm: 146.0, source: "CONTROL", trusted: true, needsTouchOff: true, lengthWearMm: 0, diameterWearMm: 0, ...o });
    expect(buildSlotRow(slot({ build: wait({}) }), TOL).flags).toEqual(["TOUCH_OFF"]);
    expect(buildSlotRow(slot({ build: wait({ trusted: false, source: "NOMINAL" }) }), TOL).flags).toEqual(["TOUCH_OFF"]);
    // Nothing on the control: there's no old length to warn about, only the missing offset.
    expect(buildSlotRow(slot({ build: wait({}), reading: reading({ lengthMm: 0 }) }), TOL).flags).toEqual(["NO_OFFSET"]);
    expect(buildMachineView([slot({ build: wait({}) })], 30, TOL).attention.map((r) => r.toolNumber)).toEqual([103]);
  });

  it("flags an RTA with no offset, diameter geometry, and a control tool that isn't in the library", () => {
    expect(buildSlotRow(slot({ reading: reading({ lengthMm: 0 }) }), TOL).flags).toEqual(["NO_OFFSET"]);
    expect(buildSlotRow(slot({ reading: reading({ diameterGeometryMm: -0.025 }) }), TOL).flags).toContain("DIAM_GEO");
    expect(buildSlotRow(slot({ toolNumber: 5, kind: "FLEX", rta: null, build: null }), TOL).flags).toEqual(["NOT_IN_LIBRARY"]);
  });

  it("only shows the probe: no flags and no stored length to compare, whatever the control has", () => {
    const rta = { id: "p", rtaNumber: 1, name: "OMP-40", nominalMm: 145, rackLabel: null };
    const build = { measuredMm: 146.6, source: "CONTROL", trusted: true, needsTouchOff: true, lengthWearMm: 0, diameterWearMm: 0 };
    for (const r of [reading({ lengthMm: 138.277 }), reading({ lengthMm: 0 }), reading({ lengthMm: 138.277, diameterGeometryMm: 6 })]) {
      expect(buildSlotRow(slot({ toolNumber: 1, kind: "PROBE", reading: r, rta, build }), TOL)).toMatchObject({ flags: [], diffMm: null, build: null, rta: { nominalMm: null } });
    }
    expect(buildSlotRow(slot({ toolNumber: 1, kind: "PROBE", rta: null, build: null }), TOL).flags).toEqual([]);
  });
});

describe("buildMachineView", () => {
  it("lays out the spindle, pockets, tools out of the machine and the attention list", () => {
    const v = buildMachineView(
      [
        slot({ toolNumber: 103, reading: reading({ pocket: "SPINDLE" }) }),
        slot({ toolNumber: 21, reading: reading({ pocket: 1 }) }),
        slot({ toolNumber: 22, reading: reading({ pocket: 30, lengthMm: 0 }) }),
        slot({ toolNumber: 23, reading: reading({ pocket: null }) }),
        slot({ toolNumber: 24, reading: reading({ pocket: 31 }) }), // beyond the carousel: ignored in the grid
      ],
      30,
      TOL,
    );
    expect(v.spindle?.toolNumber).toBe(103);
    expect(v.pockets[0]?.toolNumber).toBe(21);
    expect(v.pockets[29]?.toolNumber).toBe(22);
    expect(v.pockets.filter(Boolean)).toHaveLength(2);
    expect(v.outOfMachine.map((r) => r.toolNumber)).toEqual([23]);
    // No offset is a library state, listed apart from what needs a look at the machine.
    expect(v.attention.map((r) => r.toolNumber)).toEqual([]);
    expect(v.noOffset.map((r) => r.toolNumber)).toEqual([22]);
    expect(v.rows.map((r) => r.toolNumber)).toEqual([21, 22, 23, 24, 103]);
  });

  it("handles a machine with no readings yet", () => {
    const v = buildMachineView([slot({ reading: null })], 30, TOL);
    expect(v.spindle).toBeNull();
    expect(v.pockets.every((p) => p === null)).toBe(true);
    expect(v.rows[0].flags).toEqual(["NO_OFFSET"]);
  });
});

describe("large tools in the changer", () => {
  const at = (toolNumber: number, pocket: number | "SPINDLE" | null, changerSize: "LARGE" | "HEAVY" | null = null) =>
    slot({ toolNumber, largeIn: changerSize === "LARGE", reading: reading({ pocket, lengthMm: 150 }), rta: { id: `r${toolNumber}`, rtaNumber: toolNumber, name: "x", nominalMm: 143, rackLabel: null, changerSize }, build: null });
  const crowded = (tools: SlotInput[]) => buildMachineView(tools, 30, TOL).attention.map((r) => [r.toolNumber, r.flags]);

  it("flags one with a tool in a pocket beside it, all the way around the ring", () => {
    expect(crowded([at(100, 7, "LARGE"), at(101, 9), at(102, 5)])).toEqual([]);
    expect(crowded([at(100, 7, "LARGE"), at(101, 8)])).toEqual([[100, ["CROWDED"]]]);
    expect(crowded([at(100, 1, "LARGE"), at(101, 30)])).toEqual([[100, ["CROWDED"]]]);
    expect(crowded([at(100, 30, "LARGE"), at(101, 1)])).toEqual([[100, ["CROWDED"]]]);
  });

  it("doesn't for a heavy one, one in the spindle, or one that's out", () => {
    expect(crowded([at(100, 7, "HEAVY"), at(101, 8)])).toEqual([]);
    expect(crowded([at(100, "SPINDLE", "LARGE"), at(101, 1)])).toEqual([]);
    expect(crowded([at(100, null, "LARGE"), at(101, 1)])).toEqual([]);
  });
});
