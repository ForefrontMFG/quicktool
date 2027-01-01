import type { CutterGeometry, FusionLibrarySnapshot, HolderSegment } from "@/lib/fusion/snapshot";
import type { LengthUnit } from "@/lib/units";

// Shapes shared by the Standard Tools import planner (plan.ts), its loader
// and its commit step (apply.ts). Planning is pure; only load/apply touch
// the database.

/** One row of data/old-tools.json, if you had a tool list before. */
export type OldListTool = {
  fusionGuid: string;
  cuttingToolNumber: number | null;
  manufacturer: string | null;
  partNumber: string | null;
  supplier: string | null;
  unitCost: number | null;
  leadTimeDays: number | null;
};

/** What the library already holds, so a re-run keeps numbers and skips what exists. */
export type ExistingLibrary = {
  /** importKeys of ComponentItems already in the library. */
  itemKeys: Set<string>;
  /** Maker + part # key → the item's own key, for items that got their part # in the app. */
  keyByPart?: Map<string, string>;
  /** CT # per existing item importKey. */
  ctByItemKey: Map<string, number>;
  usedCts: Set<number>;
  usedRtaNumbers: Set<number>;
  /** Existing RTAs by Fusion guid, with the import keys of their parts. */
  rtasByGuid: Map<
    string,
    {
      rtaNumber: number | null;
      holderKey: string | null;
      cutterKey: string | null;
      stickoutMm: number;
      manufacturer: string;
      retired: boolean;
      /** The T# it lives in, if it's a resident. */
      residentToolNumber: number | null;
      /** Its T# in Standard Tools when it was imported; null for a kept job tool, which was never there. */
      fusionToolNumber: number | null;
    }
  >;
  /** T# → the RTA that lives there. Edit can give an RTA any free T#, not only the one like its RTA #. */
  homes?: Map<number, { rtaNumber: number | null; name: string }>;
  /** Guids whose cutter was replaced: what the old list says about them is the old cutter's. */
  replacedGuids: Set<string>;
  /** RTAs made in the app that Fusion doesn't have yet. */
  waiting?: WaitingRta[];
  /** Holders made in the app that Fusion doesn't have yet. */
  appHolders?: AppHolder[];
  /** Cutters made in the app that Fusion doesn't have yet, by importKey. */
  appCutters?: Map<string, { description: string; diameterMm: number | null; flutes: number | null; cornerRadiusMm: number | null }>;
};

export type WaitingRta = {
  id: string;
  /** Takes inserts: the same body, holder and stickout can be another RTA. */
  isBody: boolean;
  rtaNumber: number;
  name: string;
  holderKey: string | null;
  cutterKey: string | null;
  stickoutMm: number;
  residentToolNumber: number | null;
};
export type AppHolder = { key: string; manufacturer: string; partNumber: string | null; description: string; gaugeLengthMm: number };

export const EMPTY_LIBRARY: ExistingLibrary = {
  itemKeys: new Set(),
  ctByItemKey: new Map(),
  usedCts: new Set(),
  usedRtaNumbers: new Set(),
  rtasByGuid: new Map(),
  replacedGuids: new Set(),
};

export type ImportConfig = {
  /**
   * When two Fusion tools share a T#, the one that keeps it, by Fusion guid
   * A probe always keeps its T#.
   */
  numberKeepers: Record<number, string>;
  /** OTS automatic touch-off limit (Machine.programMeasuresUpToMm). */
  programMeasuresUpToMm: number;
  /** Vendor names as Fusion spells them → the correct name ("Acmteal" → "Acmetal"). */
  vendorAliases: Record<string, string>;
  /** Fusion tool guid → corrections where Fusion is wrong (part #, cutter material). */
  toolCorrections: Record<
    string,
    {
      /**
       * The part # of the cutter this is about ("" for none). The correction is
       * ignored once Fusion has another cutter in that tool ("Replace cutter").
       */
      forPart?: string;
      productId?: string;
      /**
       * The wrong part # Fusion had, given with `productId`, and the tool's
       * size. Programs keep their own copy of a tool for ever, so that part #
       * still means this tool while the size is the same
       * (src/lib/fusion/document-tool.ts). With a corner radius the shape alone
       * says which tool it is, also in a copy that got another guid: only give
       * one when no other tool with that part # has the same radius.
       */
      inPrograms?: { productId: string; diameterMm: number; tipAngleDeg?: number; cornerRadiusMm?: number };
      /** The right maker for a program's copy, when Fusion had that wrong too. The import reads Fusion's own. */
      vendor?: string;
      toolMaterial?: string;
      nativeUnit?: LengthUnit;
      flutes?: number;
      description?: string;
      /** The Holders library holder it's really built in; Fusion's copy is wrong. */
      holderGuid?: string;
    }
  >;
  /**
   * Fusion's current guid → the tool's original guid, where Fusion re-issued
   * a guid. The original is kept: existing documents and the old list's CT #
   * refer to it.
   */
  guidAliases: Record<string, string>;
  /** Fusion tool guids whose vendor info you confirmed over the old list's. */
  vendorInfoConfirmed: string[];
  /**
   * Fusion tool guid → the tool that replaces it. The retired one is still
   * imported (its RTA # and CT # are never reused, history stays) but as
   * RETIRED, with no build, slot or bin.
   */
  retirements: Record<string, { replacedBy: string }>;
  /**
   * Fusion tool guid → why it isn't imported at all: entries that were never
   * a real tool (put in Fusion, never built). Listed in the review queue.
   */
  excludedTools: Record<string, string>;
};

/** One entry of data/naming-specs.json: facts Fusion doesn't carry, with a source. */
export type NamingSpec = {
  lbsIn?: number;
  lbsMm?: number;
  /** Corner-chamfer end mills: the maker's chamfer size. */
  cornerChamferIn?: number;
  cornerChamferMm?: number;
  /** The maker's corner radius, where Fusion has none. */
  cornerRadiusIn?: number;
  /** Drills: the maker's depth rating, coolant-through and usable length. */
  xD?: number;
  tsc?: boolean;
  luIn?: number;
  luMm?: number;
  /** The maker's size designation where it isn't a plain diameter: "#29", "#7". */
  sizeLabel?: string;
  purpose?: string;
  note?: string;
  source?: string;
};

export type NamingSpecs = {
  /** By `manufacturer|part #` (lowercase, after corrections): a property of the cutter. */
  cutters: Record<string, NamingSpec>;
  /** By Fusion tool guid: a property of the assembly. */
  rtas: Record<string, NamingSpec>;
};

export const NO_NAMING_SPECS: NamingSpecs = { cutters: {}, rtas: {} };

export type PlanInput = {
  snapshot: FusionLibrarySnapshot;
  oldList: OldListTool[];
  namingSpecs: NamingSpecs;
  /** reviewKey → chosen option id (ImportResolution rows). */
  resolutions: Record<string, string>;
  existing: ExistingLibrary;
  config: ImportConfig;
};

export type ReviewKind =
  | "holder-variant"
  | "holder-profile"
  | "holder-missing"
  | "cutter-conflict"
  | "cutter-lookalike"
  | "rta-number"
  | "rta-duplicate"
  | "slot-taken"
  | "made-in-app"
  | "app-sizes"
  | "missing-stickout"
  | "names-to-check"
  | "excluded"
  | "fusion-changed"
  | "cutter-changed"
  | "missing-part-number"
  | "ct-merged"
  | "old-list-mismatch"
  | "vendor-spelling";

export type ReviewTool = { guid: string; toolNumber: number; description: string };

export type ReviewOption = { id: string; label: string };

/**
 * One entry in the review queue. A blocking item holds back the RTAs it
 * names until it's resolved; a warning is imported anyway and just needs a
 * look. `key` is stable across re-runs so a decision sticks.
 */
export type ReviewItem = {
  key: string;
  kind: ReviewKind;
  blocking: boolean;
  title: string;
  detail: string[];
  tools: ReviewTool[];
  options: ReviewOption[];
  suggested: string;
  /** The saved choice, or null while open. */
  resolution: string | null;
};

export type PlannedHolder = {
  key: string;
  fusionGuid: string | null;
  manufacturer: string;
  partNumber: string | null;
  description: string;
  nativeUnit: LengthUnit;
  gaugeLengthMm: number;
  profile: HolderSegment[];
  /** Already in the library: nothing to create. */
  exists: boolean;
};

export type PlannedCutter = {
  key: string;
  kind: "CUTTER" | "OTHER";
  manufacturer: string;
  partNumber: string | null;
  description: string;
  nativeUnit: LengthUnit;
  geometry: CutterGeometry;
  /** CUTTER only; initial bin # = CT #. */
  cuttingToolNumber: number | null;
  supplierName: string | null;
  /** Dollars. */
  unitCost: number | null;
  leadTimeDays: number | null;
  /** Fusion tools this item came from. */
  sourceGuids: string[];
  /** The name it had in Fusion; `description` is the standard name. */
  fusionName: string;
  lengthStyle: "STUB" | "STANDARD" | "LONG" | "REACH" | null;
  /** Reach cutters: length below shank (maker's l3). */
  lbsMm: number | null;
  /** RETIRED when every tool using it is retired on import. */
  status: "ACTIVE" | "RETIRED";
  /** The replacing cutter's key, when retired. */
  supersededByKey: string | null;
  exists: boolean;
};

export type RtaPlanStatus =
  /** Will be created on commit. */
  | "ready"
  /** Already in the library and unchanged. */
  | "exists"
  /** Waiting on a blocking review item. */
  | "blocked"
  /** A review decision left it out. */
  | "skipped";

export type PlannedRta = {
  fusionGuid: string;
  fusionToolNumber: number;
  library: string;
  description: string;
  rtaNumber: number | null;
  name: string;
  holderKey: string | null;
  cutterKey: string;
  stickoutMm: number;
  /**
   * Set when RTAs with the same parts and stickout are kept apart on purpose
   * (a rougher and a finisher on one cutter, so wear stays separate). Part of
   * the signature.
   */
  variant: string | null;
  nominalGaugeLengthMm: number | null;
  /** Fusion's assembly gauge length, imported as the build's NOMINAL length. */
  fusionGaugeLengthMm: number | null;
  stockingStatus: "PREBUILT" | "BUILD_ON_DEMAND" | "RETIRED";
  /** RETIRED: the Fusion guid of the RTA that replaces it. */
  supersededByGuid: string | null;
  /** `F Rough`, `NF Finish`, `M6x1`…; part of the name. */
  purpose: string | null;
  /** LBS that belongs to the assembly (face mill on an arbor). */
  lbsMm: number | null;
  /** The name the tool had in Fusion; `name` is the standard name. */
  fusionName: string;
  /** What the namer wasn't sure of (also listed in the names-to-check warning). */
  nameDoubts: string[];
  touchOff: "AUTO" | "MANUAL";
  /** T# of the resident (or probe) slot it takes, if any. */
  slotToolNumber: number | null;
  status: RtaPlanStatus;
  /** Open blocking review keys (status "blocked") or the skip decision's key. */
  reviewKeys: string[];
};

/**
 * Fusion has another cutter in a tool the library already has ("Replace
 * cutter"): what the replacement RTA would be.
 */
export type PlannedReplacement = {
  /** The RTA it replaces. */
  rtaNumber: number;
  /** That RTA's Fusion guid. The same as `rta.fusionGuid` when the tool was edited in place. */
  oldGuid: string;
  rta: PlannedRta;
  cutter: PlannedCutter;
  /** Null only with a problem. Added to the library by the replacement when it isn't there yet. */
  holder: PlannedHolder | null;
  /** Why it can't be done yet. */
  problem: string | null;
};

/** What was made in the app first and is in Fusion now. A commit notes which Fusion tool it is, and takes Fusion's sizes of its parts. */
export type PlannedLinks = {
  holders: { from: string; holder: PlannedHolder }[];
  cutters: PlannedCutter[];
  rtas: { id: string; rtaNumber: number; name: string; fusionGuid: string; fusionToolNumber: number; fusionName: string }[];
};

export type ImportPlan = {
  source: string;
  capturedAt: string | null;
  holders: PlannedHolder[];
  cutters: PlannedCutter[];
  rtas: PlannedRta[];
  replacements: PlannedReplacement[];
  links: PlannedLinks;
  review: ReviewItem[];
};
