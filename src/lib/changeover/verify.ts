import type { ToolTableRow } from "@/lib/machine-connections/types";

// When a loading plan's line is done. Pure.
// - READY / LOAD_POCKET: the tool is in the changer, the control has a length for
//   it, and the slot holds this RTA's build: not waiting for a touch-off and, if
//   trusted, with the length the control has. One the program doesn't measure
//   (program-measures.ts) also waits while the reader says it isn't checked: the
//   program would stop for it.
// - BUILD_TOUCH_OFF: a touch-off (new length) after loading started, with this
//   RTA's build in the slot and no longer waiting for one. One the program measures
//   itself is also done once it went in, unless the reader has it marked as checked:
//   then the program won't measure it. JOB_BUILD: a new length.

export type LineToCheck = {
  rtaDefinitionId: string | null;
  action: "READY" | "LOAD_POCKET" | "BUILD_TOUCH_OFF" | "SHORTAGE" | "JOB_BUILD";
  /** The program doesn't measure it at the start (program-measures.ts). */
  manualTouchOff: boolean;
};

/** The slot the line's tool number is, and the build in it, as the database holds them after this poll. */
export type SlotForCheck = {
  build: { rtaDefinitionId: string; needsTouchOff: boolean; lengthTrusted: boolean; measuredLengthMm: number | null } | null;
  /** The control showed a tool going in at this number for this changeover: not the old one that was there. */
  wentIn: boolean;
  /** The reader: touched off at the control's length and not released by hand since. Null when it can't say. */
  checked: boolean | null;
};

export function lineOutcome(
  line: LineToCheck,
  control: ToolTableRow,
  newLength: boolean,
  tolMm: number,
  slot: SlotForCheck,
): "DONE" | null {
  const own = slot.build !== null && line.rtaDefinitionId !== null && slot.build.rtaDefinitionId === line.rtaDefinitionId ? slot.build : null;
  switch (line.action) {
    case "READY":
    case "LOAD_POCKET": {
      if (control.pocket === null) return null;
      if (control.lengthMm <= 0 || !own || own.needsTouchOff) return null;
      if (line.manualTouchOff && slot.checked === false && !newLength) return null;
      if (own.lengthTrusted && (own.measuredLengthMm === null || Math.abs(control.lengthMm - own.measuredLengthMm) > tolMm)) return null;
      return "DONE";
    }
    case "BUILD_TOUCH_OFF":
      if (!own) return null;
      if (newLength && !own.needsTouchOff) return "DONE";
      return !line.manualTouchOff && control.pocket !== null && slot.wentIn && slot.checked !== true ? "DONE" : null;
    case "JOB_BUILD":
      return newLength ? "DONE" : null;
    default:
      return null;
  }
}
