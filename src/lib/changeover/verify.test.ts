import { describe, expect, it } from "vitest";
import { lineOutcome, type LineToCheck, type SlotForCheck } from "@/lib/changeover/verify";
import type { ToolTableRow } from "@/lib/machine-connections/types";

const control = (o: Partial<ToolTableRow> = {}): ToolTableRow => ({
  toolNumber: 5,
  pocket: null,
  toolType: "END_MILL",
  lengthMm: 0,
  lengthWearMm: 0,
  diameterGeometryMm: 0,
  diameterWearMm: 0,
  actualDiameterMm: 0,
  ...o,
});
const slotWith = (over: Partial<NonNullable<SlotForCheck["build"]>> | null = {}): SlotForCheck => ({
  build: over === null ? null : { rtaDefinitionId: "r5", needsTouchOff: false, lengthTrusted: true, measuredLengthMm: 127.1, ...over },
  wentIn: false,
  checked: null,
});
const OWN = slotWith();
const TOL = 0.05;
const lineOf = (action: LineToCheck["action"]): LineToCheck => ({ rtaDefinitionId: "r5", action, manualTouchOff: false });

describe("lineOutcome", () => {
  it("marks a touch-off done only when a new length arrives and the slot holds this RTA's build, no longer waiting for one", () => {
    const touch = lineOf("BUILD_TOUCH_OFF");
    const at = control({ lengthMm: 142.2 });
    expect(lineOutcome(touch, at, true, TOL, slotWith({ needsTouchOff: false }))).toBe("DONE");
    expect(lineOutcome(touch, at, false, TOL, slotWith({ needsTouchOff: false }))).toBeNull();
    // A length that arrives while the slot is empty, holds another RTA's build, or the build still waits for its touch-off.
    expect(lineOutcome(touch, at, true, TOL, slotWith(null))).toBeNull();
    expect(lineOutcome(touch, at, true, TOL, slotWith({ rtaDefinitionId: "r9" }))).toBeNull();
    expect(lineOutcome(touch, at, true, TOL, slotWith({ needsTouchOff: true }))).toBeNull();
    expect(lineOutcome({ ...touch, rtaDefinitionId: null }, at, true, TOL, OWN)).toBeNull();
  });

  describe("a tool the program measures itself", () => {
    const load = lineOf("BUILD_TOUCH_OFF");
    const waiting = { ...slotWith({ needsTouchOff: true }), wentIn: true };
    const at = control({ pocket: 12 });

    it("is done once it went in, before it has a length", () => {
      expect(lineOutcome(load, at, false, TOL, waiting)).toBe("DONE");
      expect(lineOutcome(load, at, false, TOL, { ...waiting, checked: false })).toBe("DONE");
    });

    it("isn't done by the tool that was there before, one that came out again, or another build", () => {
      expect(lineOutcome(load, at, false, TOL, { ...waiting, wentIn: false })).toBeNull();
      expect(lineOutcome(load, control(), false, TOL, waiting)).toBeNull();
      expect(lineOutcome(load, at, false, TOL, { ...waiting, build: null })).toBeNull();
      expect(lineOutcome(load, at, false, TOL, { ...slotWith({ rtaDefinitionId: "r9" }), wentIn: true })).toBeNull();
    });

    it("isn't done while it's marked as checked: the program wouldn't measure it", () => {
      expect(lineOutcome(load, at, false, TOL, { ...waiting, checked: true })).toBeNull();
    });

    it("needs its touch-off when the program doesn't measure it", () => {
      expect(lineOutcome({ ...load, manualTouchOff: true }, at, false, TOL, waiting)).toBeNull();
    });
  });

  it("holds a tool that's touched off by hand until the reader has it as checked, or a new length arrives", () => {
    const at = control({ pocket: 12, lengthMm: 127.1 });
    for (const action of ["READY", "LOAD_POCKET"] as const) {
      const big = { ...lineOf(action), manualTouchOff: true };
      expect(lineOutcome(big, at, false, TOL, { ...OWN, checked: false })).toBeNull();
      expect(lineOutcome(big, at, true, TOL, { ...OWN, checked: false })).toBe("DONE");
      expect(lineOutcome(big, at, false, TOL, { ...OWN, checked: true })).toBe("DONE");
      expect(lineOutcome(big, at, false, TOL, OWN)).toBe("DONE"); // the reader can't say
      expect(lineOutcome(lineOf(action), at, false, TOL, { ...OWN, checked: false })).toBe("DONE"); // the program measures it
    }
  });

  it("marks a job build done on any new length", () => {
    expect(lineOutcome(lineOf("JOB_BUILD"), control({ lengthMm: 99 }), true, TOL, slotWith(null))).toBe("DONE");
    expect(lineOutcome(lineOf("JOB_BUILD"), control({ lengthMm: 99 }), false, TOL, slotWith(null))).toBeNull();
  });

  describe.each(["READY", "LOAD_POCKET"] as const)("a %s line", (action) => {
    const line = lineOf(action);
    const inChanger = (o: Partial<ToolTableRow> = {}) => control({ pocket: 12, lengthMm: 127.1, ...o });

    it("is done when the tool is in the changer (or spindle) with this RTA's build and its length", () => {
      expect(lineOutcome(line, inChanger(), false, TOL, OWN)).toBe("DONE");
      expect(lineOutcome(line, inChanger({ pocket: "SPINDLE", lengthMm: 127.14 }), false, TOL, OWN)).toBe("DONE");
      expect(lineOutcome(line, inChanger({ pocket: null }), false, TOL, OWN)).toBeNull();
    });

    it("never verifies a tool whose offset was zeroed", () => {
      expect(lineOutcome(line, inChanger({ lengthMm: 0 }), false, TOL, OWN)).toBeNull();
      expect(lineOutcome(line, inChanger({ lengthMm: 0 }), false, TOL, slotWith({ lengthTrusted: false }))).toBeNull();
    });

    it("needs a build in the slot that is this RTA's and isn't waiting for a touch-off", () => {
      expect(lineOutcome(line, inChanger(), false, TOL, slotWith(null))).toBeNull();
      expect(lineOutcome(line, inChanger(), false, TOL, slotWith({ rtaDefinitionId: "r9" }))).toBeNull();
      expect(lineOutcome(line, inChanger(), false, TOL, slotWith({ needsTouchOff: true }))).toBeNull();
    });

    it("needs a trusted build's length to be the control's within tolerance, an untrusted build's doesn't", () => {
      expect(lineOutcome(line, inChanger({ lengthMm: 127.14 }), false, TOL, OWN)).toBe("DONE");
      expect(lineOutcome(line, inChanger({ lengthMm: 127.16 }), false, TOL, OWN)).toBeNull();
      expect(lineOutcome(line, inChanger(), false, TOL, slotWith({ measuredLengthMm: null }))).toBeNull();
      // An imported build: nominal length, untrusted, the control holds the real one.
      expect(lineOutcome(line, inChanger({ lengthMm: 131.2 }), false, TOL, slotWith({ lengthTrusted: false, measuredLengthMm: 130 }))).toBe("DONE");
    });
  });
});
