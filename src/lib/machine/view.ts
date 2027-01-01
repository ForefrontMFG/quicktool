import { toolsBeside, type ChangerSize } from "@/lib/changer-size";
import type { PocketPosition } from "@/lib/machine-connections/types";

// The machine screen's rows: one per tool number, the
// control's values next to what the library holds, and the flags a person
// should look at. Pure; src/lib/machine/load.ts feeds it from the database.

/** Shorter than holder + stickout by more than this is flagged (crash risk). */
export const SHORT_TOL_MM = 0.25;

export type SlotFlag =
  /** The control's length is shorter than holder + stickout: check before running. */
  | "SHORT"
  /** Built in the app and not touched off since: the control's length isn't this build's. */
  | "TOUCH_OFF"
  /** A trusted stored length no longer matches the control. */
  | "MISMATCH"
  /** Still on Fusion's nominal length; the control has a real one. */
  | "NOMINAL_ONLY"
  /** An RTA is assigned but the control has no length for it. */
  | "NO_OFFSET"
  /** Diameter geometry is set; it should always be 0 in this shop. */
  | "DIAM_GEO"
  /** A large tool with something in a pocket beside it: they can hit in the changer. */
  | "CROWDED"
  /** The control has a tool here that isn't in the library (a job tool in T2–20, or unknown). */
  | "NOT_IN_LIBRARY";

export type SlotInput = {
  toolNumber: number;
  kind: "PROBE" | "FLEX" | "RESIDENT";
  /** The tool that's in the changer under this number is a large one (it can still be the one from before). */
  largeIn?: boolean;
  reading: {
    pocket: PocketPosition;
    toolType: string;
    lengthMm: number;
    lengthWearMm: number;
    diameterGeometryMm: number;
    diameterWearMm: number;
  } | null;
  rta: { id: string; rtaNumber: number | null; name: string; nominalMm: number | null; rackLabel: string | null; /** "EXT 60 mm" when it has an extension. */ extension?: string | null; changerSize?: ChangerSize | null } | null;
  build: { measuredMm: number | null; source: string | null; trusted: boolean; needsTouchOff: boolean; lengthWearMm: number; diameterWearMm: number } | null;
};

export type SlotRow = SlotInput & {
  pocket: PocketPosition;
  /** Control length − stored length, when both exist. */
  diffMm: number | null;
  flags: SlotFlag[];
};

export function buildSlotRow(s: SlotInput, lengthMatchTolMm: number): SlotRow {
  // The probe is only shown: its length is its calibration, so there's nothing to compare or flag.
  if (s.kind === "PROBE") {
    return { ...s, rta: s.rta && { ...s.rta, nominalMm: null }, build: null, pocket: s.reading?.pocket ?? null, diffMm: null, flags: [] };
  }
  const control = s.reading?.lengthMm ?? 0;
  const flags: SlotFlag[] = [];
  if (s.rta && control > 0 && s.rta.nominalMm !== null && control < s.rta.nominalMm - SHORT_TOL_MM) {
    flags.push("SHORT");
  }
  const stored = s.build?.measuredMm ?? null;
  // A build waiting for its touch-off has no length of its own to compare.
  const touchOff = !!s.build?.needsTouchOff && control > 0;
  if (touchOff) flags.push("TOUCH_OFF");
  else if (s.build?.trusted && stored !== null && control > 0 && Math.abs(control - stored) > lengthMatchTolMm) flags.push("MISMATCH");
  if (s.build && !s.build.trusted && control > 0 && !touchOff) flags.push("NOMINAL_ONLY");
  if (s.rta && control <= 0) flags.push("NO_OFFSET");
  if (s.reading && Math.abs(s.reading.diameterGeometryMm) > 0.0005) flags.push("DIAM_GEO");
  if (!s.rta && control > 0) flags.push("NOT_IN_LIBRARY");
  return {
    ...s,
    pocket: s.reading?.pocket ?? null,
    diffMm: stored !== null && control > 0 ? Math.round((control - stored) * 1e4) / 1e4 : null,
    flags,
  };
}

export type MachineView = {
  rows: SlotRow[];
  spindle: SlotRow | null;
  /** Index 0 = pocket 1. */
  pockets: (SlotRow | null)[];
  /** Resident RTAs that are built but not in the changer. */
  outOfMachine: SlotRow[];
  attention: SlotRow[];
  /** RTAs assigned to a slot that has no length on the control. */
  noOffset: SlotRow[];
};

/**
 * Flags worth a look at the machine. NOMINAL_ONLY is handled by "Use control
 * lengths"; NO_OFFSET is a library state (a resident RTA that isn't loaded),
 * counted on its own.
 */
export const ATTENTION: SlotFlag[] = ["CROWDED", "SHORT", "MISMATCH", "TOUCH_OFF", "DIAM_GEO"];

export function buildMachineView(inputs: SlotInput[], pocketCount: number, lengthMatchTolMm: number): MachineView {
  const rows = inputs.map((s) => buildSlotRow(s, lengthMatchTolMm)).sort((a, b) => a.toolNumber - b.toolNumber);
  for (const r of rows) if (r.largeIn && toolsBeside(r.pocket, rows, pocketCount).length > 0) r.flags.unshift("CROWDED");
  const pockets: (SlotRow | null)[] = Array.from({ length: pocketCount }, () => null);
  for (const r of rows) if (typeof r.pocket === "number" && r.pocket >= 1 && r.pocket <= pocketCount) pockets[r.pocket - 1] = r;
  return {
    rows,
    spindle: rows.find((r) => r.pocket === "SPINDLE") ?? null,
    pockets,
    outOfMachine: rows.filter((r) => r.kind === "RESIDENT" && r.rta && r.build && r.pocket === null),
    attention: rows.filter((r) => r.flags.some((f) => ATTENTION.includes(f))),
    noOffset: rows.filter((r) => r.flags.includes("NO_OFFSET")),
  };
}
