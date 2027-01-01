import { MACHINE } from "@/lib/config";

// The spindle probe isn't managed by this app: it
// has its own calibration routine and stays in the machine. The app shows it in
// the library and on the machine view, and otherwise leaves it alone: no plan
// line, no tool number or offset written, no length, wear or build recorded.

/** The probe's tool number. No other tool ever gets it. 0: the machine has no probe. */
export const PROBE_TOOL_NUMBER = MACHINE.probeTool ?? 0;

export const PROBE_NOT_MANAGED = "The probe isn't managed here: it has its own calibration routine.";

/** A Fusion tool's type (`tool.type` in its JSON). */
export const isProbeType = (fusionType: unknown): boolean => fusionType === "probe";

/** The library's probe: the RTA whose home is the probe's slot. */
export const isProbeRta = (rta: { residentToolNumber: number | null }): boolean => rta.residentToolNumber === PROBE_TOOL_NUMBER;
