import type { FusionHolder, FusionTool } from "@/lib/fusion/snapshot";
import type { ChangerSize } from "@/lib/changer-size";
import type { PocketPosition } from "@/lib/machine-connections/types";

// Shapes for the changeover planner. The planner
// is pure: the Fusion document's tools + the library + the machine's state
// in, plan lines out. src/lib/changeover/store.ts does the database side.

type HolderSegment = FusionHolder["profile"][number];

/** One distinct tool the selected setups use, as the add-in reads it. */
export type DocumentTool = FusionTool & {
  /** Setups that use it. */
  setups: string[];
  operations: number;
  /** tool.toJson() as Fusion sent it, kept so a job tool can become an RTA. */
  source?: unknown;
};

/** What the planner needs to know about an RTA. */
export type LibraryRta = {
  id: string;
  rtaNumber: number | null;
  name: string;
  stockingStatus: "PREBUILT" | "BUILD_ON_DEMAND" | "JOB_TEMP" | "RETIRED";
  /** The T21–T200 slot it lives in, if it's a resident. */
  residentToolNumber: number | null;
  fusionGuid: string | null;
  /** Retired by "Replace cutter": the guid it had, which its replacement has now. */
  formerFusionGuid: string | null;
  manufacturer: string;
  partNumber: string | null;
  /** The body an insert tool is built on: its part # doesn't say which inserts are in it. Null for a solid cutter. */
  bodyId?: string | null;
  cutterDiameterMm: number | null;
  stickoutMm: number;
  holderDescription: string;
  /** The holder's length and outline, to see if a program has the same one. Null when the library doesn't know them. */
  holderShape?: { gaugeLengthMm: number; profile: HolderSegment[] } | null;
  touchOff: "AUTO" | "MANUAL";
  /** Large or heavy in the tool changer. */
  changerSize?: ChangerSize | null;
  supersededByRtaNumber: number | null;
  /** The current build, if it's built. */
  build: {
    id: string;
    buildSeq: number;
    trusted: boolean;
    /** Built in the app and not touched off since: the control's length isn't this build's. */
    needsTouchOff: boolean;
    lengthMm: number | null;
    lengthWearMm: number;
    diameterWearMm: number;
  } | null;
};

/** One tool number (T#) on the machine, as the library and the control see it. */
export type SlotState = {
  toolNumber: number;
  kind: "PROBE" | "FLEX" | "RESIDENT";
  /** The build in it, if any. */
  occupant: { buildId: string; rtaId: string; jobTemp: boolean } | null;
  /** A large tool is in the changer under this number. It can still be the one the slot had before. */
  largeIn?: boolean;
  /** A plan holds it: an open plan (not DONE / CANCELLED) can't lose it. */
  heldByOpenPlan: boolean;
  /** When it was last assigned, for picking the longest-unused guest to evict. */
  assignedAt: Date | null;
  /** The control: length on the offset page and where the tool is. */
  control: { lengthMm: number; lengthWearMm: number; diameterWearMm: number; pocket: PocketPosition } | null;
  /**
   * The tool reader: touched off at the control's length and not released by hand since, so the
   * program takes that length as it is. Null when the reader can't say.
   */
  checked?: boolean | null;
  /** The control showed a tool going in here since its build was made in the app and given this number. If not, the one in there can be another tool. */
  wentInSinceBuilt?: boolean;
  /** The job tool this document's last changeover had here, when nothing has used the number since. */
  jobTool?: JobToolInSlot | null;
};

export type JobToolInSlot = {
  fusionGuid: string;
  /** The document tool as Fusion gave it then. */
  toolJson: unknown;
  startedAt: Date;
  /** The control showed it going in (or a new length) after that changeover started, and it's still in. */
  inMachine: boolean;
  /** Its length, if it was touched off since it went in and the control still has it. */
  lengthMm: number | null;
  /** Its length changed when none of this document's changeovers was loading: it may be another tool. */
  lengthChanged: boolean;
  /** The person said it's this tool ("Already in the machine?"), and nothing happened to it since. */
  confirmed?: boolean;
  /** Nobody said so: its number, its length and the tool reader did. How much longer it measures than in Fusion. */
  recognizedOverMm?: number;
  /** `lengthMm` is from a touch-off after that changeover was over, and it hasn't been released by hand since. */
  touchedOffLater?: boolean;
  /** Released by hand since it was measured, or the reader can't vouch for it. */
  released?: boolean;
};

/** The person says a draft's job tool is in the machine under its document number, at the length they saw. */
export type AlreadyIn = { lineId: string; toolNumber: number; lengthMm: number };
/** They take it back: the tool in Tn isn't this one. */
export type NotIn = { fusionGuid: string; toolNumber: number };

export type MachineConfig = {
  pocketCount: number;
  flexFirst: number;
  flexLast: number;
  programMeasuresUpToMm: number;
  /** A control length within this of the build's stored length is the same length. */
  lengthMatchTolMm: number;
};

export type LineAction = "READY" | "LOAD_POCKET" | "BUILD_TOUCH_OFF" | "JOB_BUILD";

export type PlanLine = {
  /** The document tool this line serves. */
  tool: { guid: string; toolNumber: number; description: string; diameterMm: number | null; stickoutMm: number | null; setups: string[]; source?: unknown };
  rtaId: string | null;
  rtaNumber: number | null;
  rtaName: string | null;
  /** The slot it runs in: the T#, H# and D# Prepare writes into the document. */
  toolNumber: number | null;
  action: LineAction;
  /** The program doesn't measure it at the start: it has to be touched off by hand (program-measures.ts). */
  manualTouchOff: boolean;
  /** The build to load: needs building first when there isn't one. False for a job tool that's already in the machine. */
  needsBuild: boolean;
  /** JOB_BUILD: loaded and touched off before this Check, so there's nothing left to do. */
  doneLengthMm: number | null;
  /** Evicting a guest to free this slot. */
  evicts: { toolNumber: number; rtaId: string } | null;
  notes: string[];
  /** The document's copy doesn't match the library: why, and to update it. */
  outOfDate: string | null;
};

export type PlanResult = {
  lines: PlanLine[];
  /** Tools in the carousel the job doesn't use, to take out when pockets run short. */
  removals: { toolNumber: number; reason: string }[];
  /** Why the plan can't be used as is (e.g. more than 19 flex tools). */
  errors: string[];
};
