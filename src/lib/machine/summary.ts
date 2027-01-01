import type { ChangerSize } from "@/lib/changer-size";
import { ATTENTION, type MachineView, type SlotFlag, type SlotRow } from "@/lib/machine/view";

// The machine view cut down to what's in the changer now. Pure.

export type SummaryTool = {
  toolNumber: number;
  /** "SPINDLE" or a pocket number. */
  pocket: "SPINDLE" | number;
  rtaNumber: number | null;
  /** The RTA's name; null for a job tool or one the library doesn't know. */
  name: string | null;
  /** "EXT 60 mm" when it has an extension. */
  extension: string | null;
  /** Large or heavy in the tool changer. */
  changerSize: ChangerSize | null;
  /** Null when the control has none, and for the probe (its length is its own calibration). */
  lengthMm: number | null;
  probe: boolean;
  /** Needs a look at the machine. */
  attention: SlotFlag[];
};

export type MachineSummary = {
  name: string;
  runStatus: string | null;
  program: string | null;
  lastReadAt: string | null;
  /** The reading is too old to trust. */
  stale: boolean;
  places: number;
  /** Spindle first, then by tool number. */
  tools: SummaryTool[];
  /** Tools that need a look but aren't in the changer. */
  attentionElsewhere: number;
};

type MachineInfo = {
  name: string;
  runStatus: string | null;
  program: string | null;
  lastGoodPollAt: Date | null;
  stale: boolean;
  pocketCount: number;
};

export function machineSummary(machine: MachineInfo, view: MachineView): MachineSummary {
  const inChanger = view.rows.filter((r): r is SlotRow & { pocket: "SPINDLE" | number } => r.pocket !== null);
  const tools = inChanger
    .map((r) => {
      const probe = r.kind === "PROBE";
      const length = r.reading?.lengthMm ?? 0;
      return {
        toolNumber: r.toolNumber,
        pocket: r.pocket,
        rtaNumber: r.rta?.rtaNumber ?? null,
        name: r.rta?.name ?? null,
        extension: r.rta?.extension ?? null,
        changerSize: r.rta?.changerSize ?? null,
        lengthMm: probe || length <= 0 ? null : length,
        probe,
        attention: r.flags.filter((f) => ATTENTION.includes(f)),
      };
    })
    .sort((a, b) => Number(b.pocket === "SPINDLE") - Number(a.pocket === "SPINDLE") || a.toolNumber - b.toolNumber);
  return {
    name: machine.name,
    runStatus: machine.runStatus,
    program: machine.program,
    lastReadAt: machine.lastGoodPollAt?.toISOString() ?? null,
    stale: machine.stale,
    places: machine.pocketCount + 1,
    tools,
    attentionElsewhere: view.attention.filter((r) => r.pocket === null).length,
  };
}
