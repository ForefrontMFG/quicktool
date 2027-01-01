import type { FusionHolder, FusionTool } from "@/lib/fusion/snapshot";
import type { PlannedHolder, ReviewItem, ReviewOption } from "@/lib/import/types";
import { ack, chosen, reviewTool } from "@/lib/import/review";

// Holders come from the Holders library. Each Fusion
// tool carries its own copy of its holder; a copy is matched to the library
// by guid, then by description. A copy whose gauge length differs from the
// library's is NOT folded in silently: holder definitions don't change until
// a physical check proves the holder is the cause (STICKOUT_CHECK.md), so
// the difference goes to review.

const GL_TOL_MM = 0.005;
const PROFILE_TOL_MM = 0.01;

export function holderKey(guid: string): string {
  return `holder:${guid}`;
}

function normDesc(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function sameProfile(a: FusionHolder, b: FusionHolder): boolean {
  if (a.profile.length !== b.profile.length) return false;
  return a.profile.every((s, i) => {
    const t = b.profile[i];
    return (
      Math.abs(s.heightMm - t.heightMm) <= PROFILE_TOL_MM &&
      Math.abs(s.lowerDiameterMm - t.lowerDiameterMm) <= PROFILE_TOL_MM &&
      Math.abs(s.upperDiameterMm - t.upperDiameterMm) <= PROFILE_TOL_MM
    );
  });
}

// A copy within this of a library holder, segment by segment, is offered as
// "this is that holder" (an inch-rounded copy, a renamed copy). A person decides.
const CLOSE_MM = 1.0;

type CloseMatch = { lib: FusionHolder; exact: boolean; option: ReviewOption };

/** Library holders with the same shape as a copy, closest first. */
export function closeLibraryMatches(copy: FusionHolder, library: FusionHolder[], exclude?: string): CloseMatch[] {
  return library
    .filter((lib) => lib.guid !== exclude && lib.profile.length === copy.profile.length)
    .filter((lib) => Math.abs(lib.gaugeLengthMm - copy.gaugeLengthMm) <= CLOSE_MM)
    .filter((lib) =>
      lib.profile.every((s, i) => {
        const t = copy.profile[i];
        return (
          Math.abs(s.heightMm - t.heightMm) <= CLOSE_MM &&
          Math.abs(s.lowerDiameterMm - t.lowerDiameterMm) <= CLOSE_MM &&
          Math.abs(s.upperDiameterMm - t.upperDiameterMm) <= CLOSE_MM
        );
      }),
    )
    .sort((a, b) => Math.abs(a.gaugeLengthMm - copy.gaugeLengthMm) - Math.abs(b.gaugeLengthMm - copy.gaugeLengthMm))
    .map((lib) => {
      const exact = Math.abs(lib.gaugeLengthMm - copy.gaugeLengthMm) <= GL_TOL_MM && sameProfile(lib, copy);
      const diff = copy.gaugeLengthMm - lib.gaugeLengthMm;
      return {
        lib,
        exact,
        option: {
          id: `use:${lib.guid}`,
          label: exact
            ? `Use the Holders library's "${lib.description}" (${lib.gaugeLengthMm.toFixed(3)} mm): same outline and gauge length as Fusion's copy`
            : `Use the Holders library's "${lib.description}" (${lib.gaugeLengthMm.toFixed(3)} mm): same shape; Fusion's copy is ${signed(diff)} mm`,
        },
      };
    });
}

/**
 * A program's copy of a holder against the library's: the same outline, or the same
 * name at the same length (copies of one holder differ a little, in inches or detail).
 */
export function isSameHolder(copy: FusionHolder, lib: { description: string; gaugeLengthMm: number; profile: FusionHolder["profile"] }): boolean {
  if (Math.abs(copy.gaugeLengthMm - lib.gaugeLengthMm) > CLOSE_MM) return false;
  return normDesc(copy.description) === normDesc(lib.description) || closeLibraryMatches(copy, [{ ...copy, ...lib }]).length > 0;
}

/** The holder a "use:<guid>" choice points at. */
function usedLibraryKey(choice: string): string | null {
  return choice.startsWith("use:") ? holderKey(choice.slice(4)) : null;
}

function toPlanned(h: FusionHolder, key: string, existing: Set<string>, description = h.description): PlannedHolder {
  return {
    key,
    fusionGuid: h.guid,
    manufacturer: h.vendor,
    partNumber: h.productId,
    description,
    nativeUnit: h.unit,
    gaugeLengthMm: h.gaugeLengthMm,
    profile: h.profile,
    exists: existing.has(key),
  };
}

function signed(mm: number): string {
  return `${mm >= 0 ? "+" : ""}${mm.toFixed(3)}`;
}

export type HolderPlan = {
  holders: PlannedHolder[];
  /** Fusion tool guid → the holder item it will use (null: none). */
  holderKeyByTool: Map<string, string | null>;
  review: ReviewItem[];
};

export function planHolders(
  libraryHolders: FusionHolder[],
  tools: FusionTool[],
  resolutions: Record<string, string>,
  existingKeys: Set<string>,
): HolderPlan {
  const holders = new Map<string, PlannedHolder>();
  for (const h of libraryHolders) holders.set(holderKey(h.guid), toPlanned(h, holderKey(h.guid), existingKeys));
  const byGuid = new Map(libraryHolders.map((h) => [h.guid, h]));
  const byDesc = new Map(libraryHolders.map((h) => [normDesc(h.description), h]));

  const holderKeyByTool = new Map<string, string | null>();
  // Grouped so one decision covers every tool with the same copy.
  const variants = new Map<string, { lib: FusionHolder; copy: FusionHolder; tools: FusionTool[] }>();
  const profileOnly = new Map<string, { lib: FusionHolder; tools: FusionTool[] }>();
  const missing = new Map<string, { copy: FusionHolder; tools: FusionTool[] }>();
  const noHolder: FusionTool[] = [];

  for (const tool of tools) {
    const copy = tool.holder;
    if (!copy) {
      noHolder.push(tool);
      holderKeyByTool.set(tool.guid, null);
      continue;
    }
    const lib = byGuid.get(copy.guid) ?? byDesc.get(normDesc(copy.description));
    if (!lib) {
      const k = `${normDesc(copy.description)}@${copy.gaugeLengthMm.toFixed(3)}`;
      const g = missing.get(k) ?? { copy, tools: [] };
      g.tools.push(tool);
      missing.set(k, g);
      continue;
    }
    if (Math.abs(copy.gaugeLengthMm - lib.gaugeLengthMm) > GL_TOL_MM) {
      const k = `${lib.guid}:${copy.gaugeLengthMm.toFixed(3)}`;
      const g = variants.get(k) ?? { lib, copy, tools: [] };
      g.tools.push(tool);
      variants.set(k, g);
      continue;
    }
    if (!sameProfile(copy, lib)) {
      const g = profileOnly.get(lib.guid) ?? { lib, tools: [] };
      g.tools.push(tool);
      profileOnly.set(lib.guid, g);
    }
    holderKeyByTool.set(tool.guid, holderKey(lib.guid));
  }

  const review: ReviewItem[] = [];

  for (const [k, { lib, copy, tools: ts }] of variants) {
    const key = `holder-variant:${k}`;
    const diff = copy.gaugeLengthMm - lib.gaugeLengthMm;
    const matches = closeLibraryMatches(copy, libraryHolders, lib.guid);
    const options = [
      { id: "library", label: `Use the Holders library's "${lib.description}" (${lib.gaugeLengthMm.toFixed(3)} mm)` },
      ...matches.map((m) => m.option),
      { id: "separate", label: `Add Fusion's copy as its own holder item (${copy.gaugeLengthMm.toFixed(3)} mm)` },
      { id: "skip", label: "Leave these tools out for now" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "holder-variant",
      blocking: true,
      title: `${lib.description}: Fusion's copy in ${ts.length} tool${ts.length === 1 ? "" : "s"} is ${signed(diff)} mm from the Holders library`,
      detail: [
        `Holders library gauge length ${lib.gaugeLengthMm.toFixed(3)} mm; the copy inside these tools says ${copy.gaugeLengthMm.toFixed(3)} mm.`,
        `Using the library holder changes these RTAs' nominal gauge length by ${signed(-diff)} mm. Fusion's own assembly length is still imported on the build as NOMINAL, so nothing is lost.`,
        ...matches
          .filter((m) => m.exact)
          .map((m) => `Fusion's copy matches "${m.lib.description}" exactly; linking to it keeps Fusion's lengths.`),
        "No holder definition is changed either way. Settle which one is right with the holder check in STICKOUT_CHECK.md.",
      ],
      tools: ts.map(reviewTool),
      options,
      suggested: matches.find((m) => m.exact)?.option.id ?? "library",
      resolution: choice,
    });
    const copyKey = `holder:copy:${lib.guid}@${copy.gaugeLengthMm.toFixed(3)}`;
    const effective = choice ?? matches.find((m) => m.exact)?.option.id ?? "library";
    if (effective === "separate" && !holders.has(copyKey)) {
      holders.set(
        copyKey,
        toPlanned(
          { ...copy, productId: null },
          copyKey,
          existingKeys,
          `${copy.description} (Fusion copy, GL ${copy.gaugeLengthMm.toFixed(3)} mm)`,
        ),
      );
    }
    for (const t of ts) {
      holderKeyByTool.set(
        t.guid,
        effective === "separate"
          ? copyKey
          : effective === "skip"
            ? null
            : (usedLibraryKey(effective) ?? holderKey(lib.guid)),
      );
    }
  }

  for (const { lib, tools: ts } of profileOnly.values()) {
    const key = `holder-profile:${lib.guid}`;
    review.push({
      key,
      kind: "holder-profile",
      blocking: false,
      title: `${lib.description}: ${ts.length} tool${ts.length === 1 ? " carries" : "s carry"} a different holder outline, same gauge length`,
      detail: [
        "The gauge length matches the Holders library, so these RTAs use the library holder.",
        "Only the outline (segments) differs, which matters for collision checks in Fusion, not for offsets.",
      ],
      tools: ts.map(reviewTool),
      ...ack(resolutions, key),
    });
  }

  for (const [k, { copy, tools: ts }] of missing) {
    const key = `holder-missing:${k}`;
    const matches = closeLibraryMatches(copy, libraryHolders);
    const options = [
      ...matches.map((m) => m.option),
      { id: "create", label: `Add "${copy.description}" (${copy.gaugeLengthMm.toFixed(3)} mm) as a holder item from Fusion's definition` },
      { id: "skip", label: "Leave these tools out for now" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "holder-missing",
      blocking: true,
      title: `${copy.description}: not in the Holders library (${ts.length} tool${ts.length === 1 ? "" : "s"})`,
      detail: [
        `Fusion's copy: ${copy.vendor || "no vendor"}, gauge length ${copy.gaugeLengthMm.toFixed(3)} mm.`,
        matches.length > 0
          ? "It has the same shape as a library holder below; if it's the same physical holder, use that one."
          : "Add it to the Holders library in Fusion and re-capture, or add it here from the copy.",
      ],
      tools: ts.map(reviewTool),
      options,
      suggested: matches[0]?.option.id ?? "create",
      resolution: choice,
    });
    const copyKey = `holder:copy:${k}`;
    const effective = choice ?? matches[0]?.option.id ?? "create";
    if (effective === "create" && !holders.has(copyKey)) {
      holders.set(copyKey, toPlanned({ ...copy, productId: null }, copyKey, existingKeys));
    }
    for (const t of ts) {
      holderKeyByTool.set(t.guid, effective === "create" ? copyKey : usedLibraryKey(effective));
    }
  }

  if (noHolder.length > 0) {
    const key = "holder-missing:none";
    const options = [{ id: "skip", label: "Leave these tools out (an RTA needs a holder)" }];
    review.push({
      key,
      kind: "holder-missing",
      blocking: true,
      title: `${noHolder.length} tool${noHolder.length === 1 ? " has" : "s have"} no holder in Fusion`,
      detail: ["Give them a holder in Fusion and re-capture."],
      tools: noHolder.map(reviewTool),
      options,
      suggested: "skip",
      resolution: chosen(resolutions, key, options),
    });
  }

  const noPn = libraryHolders.filter((h) => !h.productId);
  if (noPn.length > 0) {
    const key = "missing-part-number:holders";
    review.push({
      key,
      kind: "missing-part-number",
      blocking: false,
      title: `${noPn.length} of ${libraryHolders.length} holders have no part number`,
      detail: [
        "They're imported, one item per Holders library entry. Without a part number a duplicate can't be caught, so add one in the library when you can.",
        ...noPn.map((h) => `${h.description} (${h.vendor || "no vendor"})`),
      ],
      tools: [],
      ...ack(resolutions, key),
    });
  }

  return { holders: [...holders.values()], holderKeyByTool, review };
}
