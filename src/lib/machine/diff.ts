import type { PocketPosition, ToolTableRow } from "@/lib/machine-connections/types";

// What changed on the control between two polls.
// Pure, so the rules are tested without a machine:
// - a tool number entering or leaving the carousel → POCKET_IN / POCKET_OUT
//   (moves between a pocket and the spindle are ordinary tool changes and
//   aren't logged);
// - a new length geometry → MEASURED (a touch-off, or an offset entered);
// - a length set to 0 → OFFSET_CLEARED (zeroed to be touched off again);
// - a new length or diameter wear → WEAR_CAPTURED.
// The first sight of a tool number logs nothing: there's nothing to compare.

/** Below this a value hasn't changed (the control reports 0.001 mm). */
const SAME_MM = 0.0005;

export type PreviousReading = {
  pocket: PocketPosition;
  lengthMm: number;
  lengthWearMm: number;
  diameterWearMm: number;
};

export type MachineChange =
  | { type: "POCKET_IN"; toolNumber: number; pocket: PocketPosition }
  | { type: "POCKET_OUT"; toolNumber: number; pocket: PocketPosition }
  | { type: "MEASURED"; toolNumber: number; lengthMm: number; previousLengthMm: number }
  | { type: "OFFSET_CLEARED"; toolNumber: number; previousLengthMm: number }
  | { type: "WEAR_CAPTURED"; toolNumber: number; lengthWearMm: number; diameterWearMm: number };

const differs = (a: number, b: number) => Math.abs(a - b) > SAME_MM;

export function diffReadings(previous: Map<number, PreviousReading>, next: ToolTableRow[]): MachineChange[] {
  const changes: MachineChange[] = [];
  for (const row of next) {
    const prev = previous.get(row.toolNumber);
    if (!prev) continue;
    const wasIn = prev.pocket !== null;
    const isIn = row.pocket !== null;
    if (!wasIn && isIn) changes.push({ type: "POCKET_IN", toolNumber: row.toolNumber, pocket: row.pocket });
    if (wasIn && !isIn) changes.push({ type: "POCKET_OUT", toolNumber: row.toolNumber, pocket: prev.pocket });
    // A length set to 0 is an offset being cleared, not a measurement.
    if (row.lengthMm === 0 && prev.lengthMm > 0) {
      changes.push({ type: "OFFSET_CLEARED", toolNumber: row.toolNumber, previousLengthMm: prev.lengthMm });
    }
    if (row.lengthMm > 0 && differs(row.lengthMm, prev.lengthMm)) {
      changes.push({ type: "MEASURED", toolNumber: row.toolNumber, lengthMm: row.lengthMm, previousLengthMm: prev.lengthMm });
    }
    if (differs(row.lengthWearMm, prev.lengthWearMm) || differs(row.diameterWearMm, prev.diameterWearMm)) {
      changes.push({
        type: "WEAR_CAPTURED",
        toolNumber: row.toolNumber,
        lengthWearMm: row.lengthWearMm,
        diameterWearMm: row.diameterWearMm,
      });
    }
  }
  return changes;
}

/** How a pocket is written on a SlotEvent ("SPINDLE" | "12" | null). */
export function pocketForEvent(p: PocketPosition): string | null {
  return p === null ? null : String(p);
}
