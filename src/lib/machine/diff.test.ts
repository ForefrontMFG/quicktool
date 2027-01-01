import { describe, expect, it } from "vitest";
import { diffReadings, pocketForEvent, type PreviousReading } from "@/lib/machine/diff";
import type { ToolTableRow } from "@/lib/machine-connections/types";

const row = (o: Partial<ToolTableRow> & { toolNumber: number }): ToolTableRow => ({
  pocket: null,
  toolType: "END_MILL",
  lengthMm: 120,
  lengthWearMm: 0,
  diameterGeometryMm: 0,
  diameterWearMm: 0,
  actualDiameterMm: 0,
  ...o,
});
const prev = (o: Partial<PreviousReading> = {}): PreviousReading => ({
  pocket: null,
  lengthMm: 120,
  lengthWearMm: 0,
  diameterWearMm: 0,
  ...o,
});

describe("diffReadings", () => {
  it("logs nothing the first time a tool number is seen, or when nothing changed", () => {
    expect(diffReadings(new Map(), [row({ toolNumber: 21, pocket: 3 })])).toEqual([]);
    expect(diffReadings(new Map([[21, prev({ pocket: 3 })]]), [row({ toolNumber: 21, pocket: 3 })])).toEqual([]);
  });

  it("logs a tool entering and leaving the carousel", () => {
    expect(diffReadings(new Map([[21, prev()]]), [row({ toolNumber: 21, pocket: 7 })])).toEqual([
      { type: "POCKET_IN", toolNumber: 21, pocket: 7 },
    ]);
    expect(diffReadings(new Map([[21, prev({ pocket: 7 })]]), [row({ toolNumber: 21, pocket: null })])).toEqual([
      { type: "POCKET_OUT", toolNumber: 21, pocket: 7 },
    ]);
  });

  it("doesn't log ordinary tool changes between a pocket and the spindle", () => {
    expect(diffReadings(new Map([[21, prev({ pocket: 7 })]]), [row({ toolNumber: 21, pocket: "SPINDLE" })])).toEqual([]);
  });

  it("logs a new length as MEASURED, a zeroed one as OFFSET_CLEARED, and ignores a 0.0001 mm wobble", () => {
    const p = new Map([[103, prev({ lengthMm: 146.08 })]]);
    expect(diffReadings(p, [row({ toolNumber: 103, lengthMm: 146.064 })])).toEqual([
      { type: "MEASURED", toolNumber: 103, lengthMm: 146.064, previousLengthMm: 146.08 },
    ]);
    // T46 / T52: zeroed to be touched off on next use.
    expect(diffReadings(p, [row({ toolNumber: 103, lengthMm: 0 })])).toEqual([
      { type: "OFFSET_CLEARED", toolNumber: 103, previousLengthMm: 146.08 },
    ]);
    expect(diffReadings(new Map([[103, prev({ lengthMm: 0 })]]), [row({ toolNumber: 103, lengthMm: 0 })])).toEqual([]);
    expect(diffReadings(p, [row({ toolNumber: 103, lengthMm: 146.0801 })])).toEqual([]);
  });

  it("logs wear changes, including the OTS resetting length wear to 0", () => {
    const p = new Map([[20, prev({ lengthMm: 111.111, lengthWearMm: 0.012, diameterWearMm: -0.034 })]]);
    // PHASE0 check d: the OTS sets length wear to 0 and leaves diameter wear.
    expect(diffReadings(p, [row({ toolNumber: 20, lengthMm: 164.213, lengthWearMm: 0, diameterWearMm: -0.034 })])).toEqual([
      { type: "MEASURED", toolNumber: 20, lengthMm: 164.213, previousLengthMm: 111.111 },
      { type: "WEAR_CAPTURED", toolNumber: 20, lengthWearMm: 0, diameterWearMm: -0.034 },
    ]);
  });

  it("handles N tools at once, in tool-number order", () => {
    const p = new Map([
      [21, prev()],
      [22, prev({ pocket: 1 })],
      [23, prev({ lengthMm: 100 })],
    ]);
    const changes = diffReadings(p, [
      row({ toolNumber: 21, pocket: 2 }),
      row({ toolNumber: 22, pocket: null }),
      row({ toolNumber: 23, lengthMm: 101 }),
      row({ toolNumber: 24, pocket: 9 }),
    ]);
    expect(changes.map((c) => [c.type, c.toolNumber])).toEqual([
      ["POCKET_IN", 21],
      ["POCKET_OUT", 22],
      ["MEASURED", 23],
    ]);
  });
});

describe("pocketForEvent", () => {
  it("writes pockets the way SlotEvent stores them", () => {
    expect([pocketForEvent("SPINDLE"), pocketForEvent(12), pocketForEvent(null)]).toEqual(["SPINDLE", "12", null]);
  });
});
