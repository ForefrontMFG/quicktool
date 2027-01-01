import type { FusionTool } from "@/lib/fusion/snapshot";
import type { ExistingLibrary, OldListTool, PlannedCutter, ReviewItem } from "@/lib/import/types";
import { ack, chosen, reviewTool, shortHash } from "@/lib/import/review";

// Cutters. The same cutter in several Fusion
// tools becomes one component item, matched on manufacturer + part number.
// Without a part number it's matched on geometry and sent to review instead
// of being guessed. Each cutter gets a permanent CT #: the old Tool Library
// Manager's number when it had one, else the next free number.

const DIA_TOL_MM = 0.001;

function normVendor(v: string): string {
  return v.trim().replace(/\s+/g, " ");
}

export const partKey = (vendor: string, productId: string) => `cutter:${normVendor(vendor).toLowerCase()}|${productId.toLowerCase()}`;

export function cutterKeyFor(tool: FusionTool): string {
  return tool.productId ? partKey(tool.vendor, tool.productId) : `cutter:tool:${tool.guid}`;
}

function sameCutter(a: FusionTool, b: FusionTool): boolean {
  const ga = a.geometry;
  const gb = b.geometry;
  return (
    ga.fusionType === gb.fusionType &&
    ga.flutes === gb.flutes &&
    ga.diameterMm !== null &&
    gb.diameterMm !== null &&
    Math.abs(ga.diameterMm - gb.diameterMm) <= DIA_TOL_MM
  );
}

function geometryKey(t: FusionTool): string {
  const g = t.geometry;
  const f = (n: number | null) => (n === null ? "-" : n.toFixed(3));
  return [
    normVendor(t.vendor).toLowerCase(),
    g.fusionType,
    f(g.diameterMm),
    g.flutes ?? "-",
    f(g.fluteLengthMm),
    f(g.oalMm),
    f(g.cornerRadiusMm),
    f(g.tipAngleDeg),
  ].join("|");
}

/** Levenshtein distance, for catching vendor-name typos ("Acmteal" / "Acmetal"). */
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

function byNumber(a: FusionTool, b: FusionTool): number {
  return a.toolNumber - b.toolNumber || a.description.localeCompare(b.description);
}

export type CutterPlan = {
  cutters: PlannedCutter[];
  /** Fusion tool guid → its cutter item key. */
  cutterKeyByTool: Map<string, string>;
  review: ReviewItem[];
};

export function planCutters(
  tools: FusionTool[],
  oldList: OldListTool[],
  resolutions: Record<string, string>,
  existing: ExistingLibrary,
): CutterPlan {
  const review: ReviewItem[] = [];
  const listedByGuid = new Map(oldList.map((t) => [t.fusionGuid, t]));
  const cutterKeyByTool = new Map<string, string>();
  const sorted = [...tools].sort(byNumber);

  // 1. Group on manufacturer + part number.
  const groups = new Map<string, FusionTool[]>();
  for (const t of sorted) {
    const own = cutterKeyFor(t);
    const k = existing.itemKeys.has(own) ? own : (existing.keyByPart?.get(own) ?? own);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }

  // 2. Same part #, different geometry: don't merge blindly.
  for (const [k, members] of [...groups]) {
    if (members.length < 2 || members.every((m) => sameCutter(m, members[0]))) continue;
    const key = `cutter-conflict:${k}`;
    const options = [
      { id: "merge", label: `One item: use T${members[0].toolNumber}'s geometry for all` },
      { id: "split", label: "Separate items (the others lose the part #)" },
      { id: "skip", label: "Leave these tools out for now" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "cutter-conflict",
      blocking: true,
      title: `${normVendor(members[0].vendor)} ${members[0].productId}: same part # on tools with different geometry`,
      detail: members.map(
        (m) => `T${m.toolNumber} ${m.description}: ${m.geometry.fusionType}, Ø ${m.geometry.diameterMm?.toFixed(3)} mm, ${m.geometry.flutes ?? "?"} fl`,
      ),
      tools: members.map(reviewTool),
      options,
      suggested: "split",
      resolution: choice,
    });
    if ((choice ?? "split") === "split") {
      groups.set(k, [members[0]]);
      for (const m of members.slice(1)) groups.set(`cutter:tool:${m.guid}`, [m]);
    }
  }

  // 3. No part #: possible duplicates by geometry.
  const lookalikes = new Map<string, FusionTool[]>();
  for (const [k, members] of groups) {
    // With a part # (typed in the app), there's nothing to guess.
    if (!k.startsWith("cutter:tool:") || members[0].productId) continue;
    const gk = geometryKey(members[0]);
    lookalikes.set(gk, [...(lookalikes.get(gk) ?? []), members[0]]);
  }
  for (const members of lookalikes.values()) {
    if (members.length < 2) continue;
    const key = `cutter-lookalike:${shortHash(members.map((m) => m.guid))}`;
    const options = [
      { id: "merge", label: "Same cutter: one item" },
      { id: "separate", label: "Different cutters: one item each" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "cutter-lookalike",
      blocking: true,
      title: `${members.length} tools with no part # have identical cutter geometry`,
      detail: [
        `${normVendor(members[0].vendor) || "No vendor"} ${members[0].geometry.fusionType}, Ø ${members[0].geometry.diameterMm?.toFixed(3)} mm.`,
        "Without a part number the import won't guess whether they're the same cutter.",
      ],
      tools: members.map(reviewTool),
      options,
      suggested: "merge",
      resolution: choice,
    });
    if ((choice ?? "merge") === "merge") {
      // The one the library has already: a copy with a lower T# doesn't make it another cutter.
      const into = members.map((m) => `cutter:tool:${m.guid}`).find((k) => existing.itemKeys.has(k)) ?? `cutter:tool:${members[0].guid}`;
      for (const m of members) groups.delete(`cutter:tool:${m.guid}`);
      groups.set(into, members);
    }
  }

  // 4. Items + CT #s, in tool-number order so numbering is deterministic.
  const ordered = [...groups].sort(([, a], [, b]) => byNumber(a[0], b[0]));
  const takenCts = new Set(existing.usedCts);
  const plannedCts = new Map<string, number | null>();
  const ctMerged: string[] = [];
  const ctMergedTools: FusionTool[] = [];
  // Existing items keep their CT # (a body has none), then old list numbers, then next free.
  for (const [k] of ordered) {
    if (existing.itemKeys.has(k) || existing.ctByItemKey.has(k)) plannedCts.set(k, existing.ctByItemKey.get(k) ?? null);
  }
  for (const [k, members] of ordered) {
    if (members[0].geometry.fusionType === "probe") continue;
    const old = members
      .map((m) => listedByGuid.get(m.guid)?.cuttingToolNumber)
      .filter((n): n is number => typeof n === "number")
      .sort((a, b) => a - b);
    let pick = plannedCts.get(k) ?? undefined;
    if (!plannedCts.has(k)) {
      pick = old.find((n) => !takenCts.has(n));
      if (pick !== undefined) {
        plannedCts.set(k, pick);
        takenCts.add(pick);
      }
    }
    if (old.length > 1) {
      ctMerged.push(
        `${members[0].description} (${normVendor(members[0].vendor)} ${members[0].productId ?? ""}): old CT #${old.join(", #")}. Keeping #${pick ?? "new"}; the rest stay unused (CT #s are never reused).`,
      );
      ctMergedTools.push(...members);
    }
  }
  let nextCt = Math.max(0, ...oldList.map((t) => t.cuttingToolNumber ?? 0), ...takenCts) + 1;
  for (const [k, members] of ordered) {
    if (plannedCts.has(k) || members[0].geometry.fusionType === "probe") continue;
    while (takenCts.has(nextCt)) nextCt++;
    plannedCts.set(k, nextCt);
    takenCts.add(nextCt++);
  }

  const cutters: PlannedCutter[] = ordered.map(([k, members]) => {
    const first = members[0];
    const listed = members.map((m) => listedByGuid.get(m.guid)).find((t) => t && (t.supplier || t.unitCost || t.leadTimeDays));
    for (const m of members) cutterKeyByTool.set(m.guid, k);
    const isProbe = first.geometry.fusionType === "probe";
    return {
      key: k,
      kind: isProbe ? "OTHER" : "CUTTER",
      manufacturer: normVendor(first.vendor),
      partNumber: k.startsWith("cutter:tool:") ? null : first.productId,
      description: first.description,
      nativeUnit: first.unit,
      geometry: first.geometry,
      cuttingToolNumber: isProbe ? null : (plannedCts.get(k) ?? null),
      supplierName: listed?.supplier ?? null,
      unitCost: listed?.unitCost ?? null,
      leadTimeDays: listed?.leadTimeDays ?? null,
      sourceGuids: members.map((m) => m.guid),
      fusionName: first.description,
      lengthStyle: null,
      lbsMm: null,
      status: "ACTIVE",
      supersededByKey: null,
      exists: existing.itemKeys.has(k),
    };
  });

  if (ctMerged.length > 0) {
    const key = "ct-merged";
    review.push({
      key,
      kind: "ct-merged",
      blocking: false,
      title: `${ctMerged.length} merged cutter${ctMerged.length === 1 ? " had" : "s had"} more than one old CT #`,
      detail: ctMerged,
      tools: ctMergedTools.map(reviewTool),
      ...ack(resolutions, key),
    });
  }

  // Warnings: no part number, old list disagrees, vendor spelling.
  const noPn = sorted.filter((t) => !t.productId);
  if (noPn.length > 0) {
    const key = "missing-part-number:cutters";
    review.push({
      key,
      kind: "missing-part-number",
      blocking: false,
      title: `${noPn.length} tools have no cutter part number in Fusion`,
      detail: [
        "Each is imported as its own cutter item (unless it's in a look-alike group). Add the part number later so duplicates can be caught and it can be reordered.",
      ],
      tools: noPn.map(reviewTool),
      ...ack(resolutions, key),
    });
  }

  const mismatches = sorted.filter((t) => {
    const old = listedByGuid.get(t.guid);
    if (!old?.partNumber) return false;
    return (
      old.partNumber.toLowerCase() !== (t.productId ?? "").toLowerCase() ||
      (old.manufacturer ?? "").toLowerCase() !== normVendor(t.vendor).toLowerCase()
    );
  });
  if (mismatches.length > 0) {
    const key = "old-list-mismatch";
    review.push({
      key,
      kind: "old-list-mismatch",
      blocking: false,
      title: `${mismatches.length} tool${mismatches.length === 1 ? "'s" : "s'"} vendor info differs between Fusion and the old tool list`,
      detail: [
        "Fusion's values are imported. Check which is right.",
        ...mismatches.map((t) => {
          const old = listedByGuid.get(t.guid)!;
          return `T${t.toolNumber} ${t.description}: Fusion ${normVendor(t.vendor)} ${t.productId ?? "(none)"}; old list ${old.manufacturer ?? ""} ${old.partNumber}`;
        }),
      ],
      tools: mismatches.map(reviewTool),
      ...ack(resolutions, key),
    });
  }

  const vendorCounts = new Map<string, number>();
  for (const t of sorted) {
    const v = normVendor(t.vendor);
    if (v) vendorCounts.set(v, (vendorCounts.get(v) ?? 0) + 1);
  }
  const names = [...vendorCounts.keys()];
  for (const rare of names) {
    const common = names.find(
      (c) =>
        c !== rare &&
        vendorCounts.get(c)! > vendorCounts.get(rare)! &&
        Math.min(c.length, rare.length) >= 4 &&
        editDistance(c.toLowerCase(), rare.toLowerCase()) <= 2,
    );
    if (!common) continue;
    const key = `vendor-spelling:${rare}`;
    const ts = sorted.filter((t) => normVendor(t.vendor) === rare);
    review.push({
      key,
      kind: "vendor-spelling",
      blocking: false,
      title: `Vendor "${rare}" looks like "${common}"`,
      detail: [
        `Imported as written. If it's a typo, fix it in Fusion so the part number matches the rest of ${common}'s tools.`,
      ],
      tools: ts.map(reviewTool),
      ...ack(resolutions, key),
    });
  }

  return { cutters, cutterKeyByTool, review };
}
