import { MACHINE } from "@/lib/config";

// Large and heavy tools in the changer. Pure.
//
// The control keeps the mark on the pocket. A Haas doesn't let anything outside it read or set
// that, so the app only knows which tools are, and reminds.

const HAAS = MACHINE.connection === "haas-mtconnect";

/** A large tool counts as heavy too, a heavy one isn't large. */
export type ChangerSize = "HEAVY" | "LARGE";
export const CHANGER_SIZES = ["HEAVY", "LARGE"] as const satisfies readonly ChangerSize[];

/** The widest a tool may be with full pockets beside it. */
export const LARGE_OVER_MM = MACHINE.largeOverMm;

export const CHANGER_SIZE_LABEL: Record<ChangerSize, string> = { HEAVY: "Heavy", LARGE: "Large" };
export const CHANGER_SIZE_CHOICE: Record<ChangerSize | "", string> = {
  "": "Normal",
  HEAVY: "Heavy: 4 lb or more",
  LARGE: `Large: over ${LARGE_OVER_MM} mm across`,
};

/** What a new tool starts as. Weight isn't known, so only size counts. */
export const startingChangerSize = (diameterMm: number | null | undefined): ChangerSize | null => ((diameterMm ?? 0) > LARGE_OVER_MM ? "LARGE" : null);

/** The pockets on both sides. The carousel is a ring, so the last one is next to the first. */
export function pocketsBeside(pocket: number, pocketCount: number): number[] {
  return [pocket === 1 ? pocketCount : pocket - 1, pocket === pocketCount ? 1 : pocket + 1];
}

type InPocket = { toolNumber: number; pocket: number | "SPINDLE" | null };

/** The tools in the pockets beside this one. A tool in the spindle has no pocket to look at. */
export function toolsBeside(pocket: InPocket["pocket"], tools: InPocket[], pocketCount: number): number[] {
  if (typeof pocket !== "number") return [];
  const beside = pocketsBeside(pocket, pocketCount);
  return tools
    .filter((t) => typeof t.pocket === "number" && beside.includes(t.pocket))
    .map((t) => t.toolNumber)
    .sort((a, b) => a - b);
}

const names = (tools: number[]) => tools.map((t) => `T${t}`).join(" and ");

/** What to do at the control when it's loaded. */
export const markPocket = (size: ChangerSize): string =>
  size === "LARGE"
    ? `Large: mark its pocket at the control.${HAAS ? " On a Haas: Current Commands, Tools, Tool Table, go to the pocket and press L." : ""} The pockets on both sides have to be empty.`
    : `Heavy: mark its pocket at the control.${HAAS ? " On a Haas: Current Commands, Tools, Tool Table, go to the pocket and press H." : ""}`;

/** What to say for one tool of a changeover. */
export function changerNotes(o: { size: ChangerSize | null; toLoad: boolean; beside: number[] }): string[] {
  if (!o.size) return [];
  return [
    ...(o.toLoad ? [markPocket(o.size)] : []),
    ...(o.size === "LARGE" && o.beside.length > 0 ? [`It's large, and ${names(o.beside)} ${o.beside.length === 1 ? "is" : "are"} right beside it. Move one of them: the pockets on both sides have to be empty before you run.`] : []),
  ];
}

/** Pockets nothing may be loaded into, the ones beside a large tool that's in the changer, and what's in them now. */
export function keepEmpty(large: InPocket[], tools: InPocket[], pocketCount: number): string[] {
  return large.flatMap((t) => {
    // The control has its pocket then, but doesn't say which one it is.
    if (t.pocket === "SPINDLE") return [`T${t.toolNumber} is large, and in the spindle now. Keep its own pocket and the ones on both sides of it empty.`];
    if (t.pocket === null) return [];
    const [a, b] = pocketsBeside(t.pocket, pocketCount).sort((x, y) => x - y);
    const beside = toolsBeside(t.pocket, tools, pocketCount);
    const now = beside.length > 0 ? ` ${names(beside)} ${beside.length === 1 ? "is in one" : "are in them"} now.` : "";
    return [`Keep pockets ${a} and ${b} empty: T${t.toolNumber} is large, in pocket ${t.pocket}.${now}`];
  });
}

/** Check's notes on a large tool. Without either, it was marked after Check, and the take-out list doesn't know. */
export const ROOM_LEFT = "Room is left for it, with the pockets on both sides empty.";
export const NO_ROOM = "It's large, and there may not be room for all of this job's tools with the pockets beside it empty.";
export const MARKED_LATER = "It was marked Large after Check, so the list of tools to take out may be too short. Run Check again.";
export const MORE_MAY_COME_OUT = "It was marked Large after Check, so more tools may have to come out than the list says.";
