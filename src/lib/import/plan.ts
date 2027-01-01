import { FIRST_PERMANENT, MACHINE } from "@/lib/config";
import type { FusionLibrarySnapshot, FusionTool } from "@/lib/fusion/snapshot";
import { cutterKeyFor, planCutters } from "@/lib/import/plan-cutters";
import { planHolders } from "@/lib/import/plan-holders";
import { heldTools, linkCutters, linkHolders, linkRtas } from "@/lib/import/plan-links";
import { applyStandardNames } from "@/lib/import/plan-names";
import { ack, chosen, leavesOut, reviewTool, shortHash } from "@/lib/import/review";
import type { ImportPlan, PlanInput, PlannedReplacement, PlannedRta, ReviewItem } from "@/lib/import/types";
import { stickoutLabel } from "@/lib/units";

// The Standard Tools import plan. Pure: snapshot + old
// old list's numbers + review decisions + what the library already holds → what a
// commit would create, and the review queue. Running it twice on the same
// input gives the same plan, and a commit only ever creates what's missing,
// so the import is safe to re-run.

const PROBE_TYPE = "probe";

export type SlotRange = "probe" | "flex" | "resident" | "beyond";

/** Where a Fusion T# sits in the shop's numbering (quicktool.config.json): the probe, the job tools, or a tool's own number. */
export function slotRange(toolNumber: number): SlotRange {
  if (toolNumber === MACHINE.probeTool) return "probe";
  if (toolNumber >= MACHINE.jobTools.first && toolNumber <= MACHINE.jobTools.last) return "flex";
  if (toolNumber >= FIRST_PERMANENT && toolNumber <= MACHINE.highestTool) return "resident";
  return "beyond";
}

/**
 * Starting status from the tool's Fusion T#: resident numbers
 * and anything above 200 are kept assembled; the flex range is built on
 * demand. A non-probe tool sitting on T1 isn't resident either.
 */
export function stockingFor(tool: FusionTool): "PREBUILT" | "BUILD_ON_DEMAND" {
  if (tool.geometry.fusionType === PROBE_TYPE) return "PREBUILT";
  const r = slotRange(tool.toolNumber);
  return r === "flex" || r === "probe" ? "BUILD_ON_DEMAND" : "PREBUILT";
}

function byNumber(a: FusionTool, b: FusionTool): number {
  return a.toolNumber - b.toolNumber || a.description.localeCompare(b.description);
}

/** RTA #s: keep the Fusion T# where it's unique; clashes go to review with the next free number. */
function planNumbers(
  tools: FusionTool[],
  input: PlanInput,
): { numberByTool: Map<string, number | null>; review: ReviewItem[] } {
  const { existing, config, resolutions } = input;
  const numberByTool = new Map<string, number | null>();
  const review: ReviewItem[] = [];
  const byNum = new Map<number, FusionTool[]>();
  for (const t of tools) byNum.set(t.toolNumber, [...(byNum.get(t.toolNumber) ?? []), t]);

  const used = new Set(existing.usedRtaNumbers);
  for (const t of tools) if (t.toolNumber > 0) used.add(t.toolNumber);
  let next = Math.max(0, ...used) + 1;
  const takeNext = (): number => {
    while (used.has(next)) next++;
    used.add(next);
    return next++;
  };

  for (const [n, group] of [...byNum].sort(([a], [b]) => a - b)) {
    const already = group.filter((t) => existing.rtasByGuid.get(t.guid)?.rtaNumber != null);
    for (const t of already) numberByTool.set(t.guid, existing.rtasByGuid.get(t.guid)!.rtaNumber);
    const fresh = group.filter((t) => !already.includes(t));
    if (fresh.length === 0) continue;

    let keeper: FusionTool | undefined;
    // An RTA already in the library (imported or made since) may hold n.
    if (n > 0 && !existing.usedRtaNumbers.has(n)) {
      if (group.length === 1) keeper = fresh[0];
      else {
        keeper =
          fresh.find((t) => config.numberKeepers[n] === t.guid) ??
          (fresh.filter((t) => t.geometry.fusionType === PROBE_TYPE).length === 1
            ? fresh.find((t) => t.geometry.fusionType === PROBE_TYPE)
            : undefined);
      }
    }
    if (keeper) numberByTool.set(keeper.guid, n);

    for (const t of fresh.filter((f) => f !== keeper).sort(byNumber)) {
      const proposed = takeNext();
      const key = `rta-number:${t.guid}`;
      const options = [
        { id: "accept", label: `Give it RTA #${proposed}` },
        { id: "skip", label: "Leave it out for now" },
      ];
      const others = group.filter((g) => g !== t);
      review.push({
        key,
        kind: "rta-number",
        blocking: true,
        title:
          n > 0
            ? `T${n} ${t.description}: T${n} is also ${others.map((o) => o.description).join(", ") || `the number of RTA #${n} in the app`}`
            : `${t.description}: no tool number in Fusion`,
        detail: [
          keeper ? `${keeper.description} keeps #${n}.` : `No rule says which tool keeps #${n}.`,
          `Proposed: RTA #${proposed} (next free; numbers are never reused). ` +
            (stockingFor(t) === "PREBUILT"
              ? "It stays PREBUILT but isn't resident, so it loads into a flex slot when a job needs it."
              : "It starts BUILD_ON_DEMAND."),
          "Renumber the tool in your Fusion documents when you next use it (Tool Swap's Prepare does this).",
        ],
        tools: [reviewTool(t)],
        options,
        suggested: "accept",
        resolution: chosen(resolutions, key, options),
      });
      numberByTool.set(t.guid, proposed);
    }
  }
  return { numberByTool, review };
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Without a part # a cutter's key is one of its tools' guids, which says nothing about what it is. */
const bothUnnamed = (a: string, b: string) => a.startsWith("cutter:tool:") && b.startsWith("cutter:tool:");

/**
 * A tool's correction, while Fusion still has the cutter it was written for. Not for the wrong
 * part # old programs have: Fusion has the right ones now, so there it would be a new cutter.
 */
function correctionFor(t: FusionTool, config: PlanInput["config"]) {
  const c = config.toolCorrections[t.guid];
  if (!c || c.forPart === undefined) return c;
  const about = [c.forPart, c.productId].filter((p) => p !== undefined);
  return about.some((p) => norm(p) === norm(t.productId)) ? c : undefined;
}

/**
 * Correct known Fusion mistakes (vendor spellings, wrong part numbers) before
 * anything is matched on them. Fusion is read-only from here, so the fixes
 * live in the import config.
 */
function withCorrections(snapshot: FusionLibrarySnapshot, config: PlanInput["config"]): FusionLibrarySnapshot {
  const fix = (v: string) => config.vendorAliases[v] ?? v;
  // Original guids first, so every other correction (keyed by guid) still applies.
  snapshot = {
    ...snapshot,
    tools: snapshot.tools.map((t) => ({ ...t, guid: config.guidAliases[t.guid] ?? t.guid })),
  };
  return {
    ...snapshot,
    holders: snapshot.holders.map((h) => ({ ...h, vendor: fix(h.vendor) })),
    tools: snapshot.tools.map((t) => {
      // A holder correction puts the tool on the library holder it's really
      // built in, and its nominal assembly length follows (holder GL + stickout).
      const holderGuid = correctionFor(t, config)?.holderGuid;
      const libHolder = holderGuid ? snapshot.holders.find((h) => h.guid === holderGuid) : undefined;
      return libHolder ? { ...t, holder: libHolder, assemblyGaugeLengthMm: libHolder.gaugeLengthMm + (t.stickoutMm ?? 0) } : t;
    }).map((t) => {
      const c = correctionFor(t, config);
      return {
        ...t,
        vendor: fix(t.vendor),
        productId: c?.productId ?? t.productId,
        unit: c?.nativeUnit ?? t.unit,
        description: c?.description ?? t.description,
        geometry: {
          ...t.geometry,
          toolMaterial: c?.toolMaterial ?? t.geometry.toolMaterial,
          flutes: c?.flutes ?? t.geometry.flutes,
        },
        holder: t.holder ? { ...t.holder, vendor: fix(t.holder.vendor) } : null,
      };
    }),
  };
}

export function planImport(input: PlanInput): ImportPlan {
  const { resolutions, existing, config } = input;
  const snapshot = withCorrections(input.snapshot, config);
  const excluded = snapshot.tools.filter((t) => config.excludedTools[t.guid]);
  const tools = snapshot.tools.filter((t) => !config.excludedTools[t.guid]).sort(byNumber);

  const holderPlan = planHolders(snapshot.holders, tools, resolutions, existing.itemKeys);
  const holderLinks = linkHolders(existing.appHolders ?? [], holderPlan.holders, resolutions);
  const linkedHolder = new Map(holderLinks.links.map((l) => [l.from, l.holder.key]));
  // Compare against the old list with the same vendor spelling fixes, and not
  // where you already decided (a part-number correction or a confirmed
  // Fusion value).
  const decided = new Set([
    ...config.vendorInfoConfirmed,
    ...Object.entries(config.toolCorrections).filter(([, c]) => c.productId).map(([g]) => g),
  ]);
  // What the old list says about a tool (CT #, supplier, price) is about the
  // cutter it had then, not the one that replaced it.
  const otherCutter = new Set(existing.replacedGuids);
  for (const t of tools) {
    const had = existing.rtasByGuid.get(t.guid)?.cutterKey;
    const has = cutterKeyFor(t);
    if (had && had !== has && !bothUnnamed(had, has)) otherCutter.add(t.guid);
  }
  const oldList = input.oldList.filter((t) => !otherCutter.has(t.fusionGuid)).map((t) =>
    decided.has(t.fusionGuid)
      ? { ...t, manufacturer: null, partNumber: null }
      : { ...t, manufacturer: t.manufacturer && (config.vendorAliases[t.manufacturer] ?? t.manufacturer) },
  );
  const cutterPlan = planCutters(tools, oldList, resolutions, existing);
  const numbers = planNumbers(tools, input);
  const review: ReviewItem[] = [...holderPlan.review, ...holderLinks.review, ...cutterPlan.review, ...numbers.review];
  if (excluded.length > 0) {
    review.push({
      key: "excluded",
      kind: "excluded",
      blocking: false,
      title: `${excluded.length} Fusion tool${excluded.length === 1 ? " is" : "s are"} left out by the import config`,
      detail: excluded.map((t) => `T${t.toolNumber} ${t.description}: ${config.excludedTools[t.guid]}`),
      tools: excluded.map(reviewTool),
      ...ack(resolutions, "excluded"),
    });
  }
  const holderByKey = new Map(holderPlan.holders.map((h) => [h.key, h]));

  const noStickout = tools.filter((t) => t.stickoutMm === null);
  if (noStickout.length > 0) {
    const key = "missing-stickout";
    const options = [{ id: "skip", label: "Leave these tools out (stickout is part of an RTA's identity)" }];
    review.push({
      key,
      kind: "missing-stickout",
      blocking: true,
      title: `${noStickout.length} tool${noStickout.length === 1 ? " has" : "s have"} no body length (stickout) in Fusion`,
      detail: ["Set the body length in Fusion and re-capture."],
      tools: noStickout.map(reviewTool),
      options,
      suggested: "skip",
      resolution: chosen(resolutions, key, options),
    });
  }

  let rtas: PlannedRta[] = tools.map((t) => {
    const holderKey = holderPlan.holderKeyByTool.get(t.guid) ?? null;
    const holder = holderKey ? holderByKey.get(holderKey) : undefined;
    const stickoutMm = t.stickoutMm ?? 0;
    const rtaNumber = numbers.numberByTool.get(t.guid) ?? null;
    const range = slotRange(t.toolNumber);
    const isProbe = t.geometry.fusionType === PROBE_TYPE;
    const keepsNumber = rtaNumber === t.toolNumber;
    return {
      fusionGuid: t.guid,
      fusionToolNumber: t.toolNumber,
      library: t.library,
      description: t.description,
      rtaNumber,
      name: [t.description, holder?.description ?? t.holder?.description, stickoutLabel(stickoutMm)]
        .filter(Boolean)
        .join(" · "),
      holderKey,
      cutterKey: cutterPlan.cutterKeyByTool.get(t.guid)!,
      stickoutMm,
      variant: null,
      nominalGaugeLengthMm: holder ? Math.round((holder.gaugeLengthMm + stickoutMm) * 1e4) / 1e4 : null,
      fusionGaugeLengthMm: t.assemblyGaugeLengthMm,
      stockingStatus: stockingFor(t),
      supersededByGuid: null,
      purpose: null,
      lbsMm: null,
      fusionName: t.description,
      nameDoubts: [],
      touchOff: (t.geometry.diameterMm ?? 0) > config.programMeasuresUpToMm ? "MANUAL" : "AUTO",
      slotToolNumber:
        keepsNumber && ((isProbe && range === "probe") || (!isProbe && range === "resident")) ? t.toolNumber : null,
      status: "ready",
      reviewKeys: [],
    };
  });

  // Same parts + same stickout = same RTA (signature): import one, or keep
  // them apart on purpose (rougher + finisher on one cutter) with a variant.
  const bySig = new Map<string, PlannedRta[]>();
  for (const r of rtas) {
    if (!r.holderKey) continue;
    const sig = `${r.holderKey}|${r.cutterKey}|${r.stickoutMm.toFixed(3)}`;
    bySig.set(sig, [...(bySig.get(sig) ?? []), r]);
  }
  for (const group of bySig.values()) {
    if (group.length < 2) continue;
    const key = `rta-duplicate:${shortHash(group.map((r) => r.fusionGuid))}`;
    const options = [
      {
        id: "both",
        label: "Keep them as separate RTAs (e.g. a rougher and a finisher on the same cutter, or one body with two kinds of inserts, so wear and builds stay apart)",
      },
      ...group.map((r) => ({ id: `keep:${r.fusionGuid}`, label: `Import only T${r.fusionToolNumber} ${r.description}` })),
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "rta-duplicate",
      blocking: true,
      title: `${group.length} Fusion tools have the same holder, cutter and stickout`,
      detail: [
        "Same parts and stickout normally make the same RTA. Keep them apart only on purpose; each then carries its own name as a variant.",
        "If they're really different cutters, one has the wrong part number: fix it in Fusion and re-capture.",
      ],
      tools: group.map((r) => ({ guid: r.fusionGuid, toolNumber: r.fusionToolNumber, description: r.description })),
      options,
      suggested: options[1].id,
      resolution: choice,
    });
    if (choice === "both") {
      const variants = new Set(group.map((r) => r.fusionGuid));
      rtas = rtas.map((r) => (variants.has(r.fusionGuid) ? { ...r, variant: r.description } : r));
    }
  }

  // Retired on import (replaced by another tool): no build, no slot, and its
  // cutter retires too when nothing else uses it.
  let cutters = cutterPlan.cutters.map((c) => ({ ...c }));
  for (const [guid, { replacedBy }] of Object.entries(config.retirements)) {
    const old = rtas.find((r) => r.fusionGuid === guid);
    const next = rtas.find((r) => r.fusionGuid === replacedBy);
    if (!old || !next) continue;
    rtas = rtas.map((r) =>
      r === old ? { ...r, stockingStatus: "RETIRED", slotToolNumber: null, supersededByGuid: replacedBy } : r,
    );
    const users = rtas.filter((r) => r.cutterKey === old.cutterKey);
    const cutter = cutters.find((c) => c.key === old.cutterKey);
    if (cutter && users.every((r) => r.stockingStatus === "RETIRED") && next.cutterKey !== old.cutterKey) {
      cutter.status = "RETIRED";
      cutter.supersededByKey = next.cutterKey;
    }
  }

  // Added as a new tool on the old one's T#, with the old one deleted. Not a kept job tool, which was never in Standard Tools.
  const inFusion = new Set(tools.map((t) => t.guid));
  const gone = new Map(
    [...existing.rtasByGuid]
      .filter(([guid, r]) => !r.retired && r.residentToolNumber !== null && r.fusionToolNumber !== null && !inFusion.has(guid))
      .map(([guid, r]) => [r.residentToolNumber!, { ...r, guid }]),
  );
  // An assembly's LBS was measured with the old cutter; what it's used for still holds.
  const specs = input.namingSpecs.rtas;
  const rtaSpecs = Object.fromEntries(Object.entries(specs).map(([g, s]) => [g, otherCutter.has(g) ? { purpose: s.purpose } : s]));
  for (const t of tools) {
    const before = existing.rtasByGuid.has(t.guid) ? undefined : gone.get(t.toolNumber);
    if (before && !rtaSpecs[t.guid] && specs[before.guid]?.purpose) rtaSpecs[t.guid] = { purpose: specs[before.guid].purpose };
  }
  const namingSpecs = { ...input.namingSpecs, rtas: rtaSpecs };
  const named = applyStandardNames(tools, cutters, rtas, namingSpecs, resolutions);
  cutters = named.cutters;
  rtas = named.rtas;
  review.push(...named.review);

  // Made in the app first: Fusion's tool is that RTA.
  const toolByGuid = new Map(tools.map((t) => [t.guid, t]));
  const cutterLinks = linkCutters(existing.appCutters ?? new Map(), cutters, rtas, toolByGuid, review, resolutions);
  review.push(...cutterLinks.review);
  const takesOver = new Map(
    rtas.flatMap((r): [string, number][] => {
      const before = existing.rtasByGuid.has(r.fusionGuid) ? undefined : gone.get(r.fusionToolNumber);
      return before && before.rtaNumber !== null && before.cutterKey !== r.cutterKey ? [[r.fusionGuid, before.rtaNumber]] : [];
    }),
  );
  const madeHere = linkRtas(
    (existing.waiting ?? []).map((w) => ({ ...w, holderKey: (w.holderKey && linkedHolder.get(w.holderKey)) ?? w.holderKey })),
    rtas.filter((r) => !existing.rtasByGuid.has(r.fusionGuid) && r.stockingStatus !== "RETIRED" && r.stickoutMm > 0),
    heldTools(review),
    toolByGuid,
    takesOver,
    resolutions,
  );
  review.push(...madeHere.review);
  // While it's being asked whether it's one of those, the other questions about its number wait.
  const asked = new Set(madeHere.review.filter((i) => i.resolution !== "new").flatMap((i) => i.tools.map((t) => t.guid)));
  const linked = new Map(madeHere.links.map((l) => [l.fusionGuid, l]));

  // Already imported: keep it; a Fusion-side change is only reported.
  const changed: PlannedRta[] = [];
  const replaced: { rtaNumber: number; oldGuid: string; residentToolNumber: number | null; rta: PlannedRta }[] = [];
  rtas = rtas.map((r) => {
    const own = linked.get(r.fusionGuid);
    if (own) return { ...r, rtaNumber: own.rtaNumber, variant: null, status: "exists" };
    const old = existing.rtasByGuid.get(r.fusionGuid);
    if (!old) {
      const before = gone.get(r.fusionToolNumber);
      if (!before || before.rtaNumber === null || before.cutterKey === r.cutterKey) return r;
      replaced.push({ rtaNumber: before.rtaNumber, oldGuid: before.guid, residentToolNumber: before.residentToolNumber, rta: r });
      return r;
    }
    if (!old.retired && old.rtaNumber !== null && old.cutterKey !== r.cutterKey && !bothUnnamed(old.cutterKey ?? "", r.cutterKey)) {
      replaced.push({ rtaNumber: old.rtaNumber, oldGuid: r.fusionGuid, residentToolNumber: old.residentToolNumber, rta: r });
      return { ...r, rtaNumber: old.rtaNumber, status: "exists" };
    }
    const same =
      old.holderKey === r.holderKey &&
      old.cutterKey === r.cutterKey &&
      Math.abs(old.stickoutMm - r.stickoutMm) < 0.0005;
    if (!same) changed.push(r);
    return { ...r, rtaNumber: old.rtaNumber, status: "exists" };
  });
  if (changed.length > 0) {
    const key = `fusion-changed:${shortHash(changed.map((r) => r.fusionGuid))}`;
    review.push({
      key,
      kind: "fusion-changed",
      blocking: false,
      title: `${changed.length} imported RTA${changed.length === 1 ? "" : "s"} differ from Fusion now`,
      detail: [
        "The library is the source of truth, so nothing was changed. If Fusion is right, press Edit on the RTA's page; otherwise change it in Fusion.",
      ],
      tools: changed.map((r) => ({ guid: r.fusionGuid, toolNumber: r.fusionToolNumber, description: r.description })),
      ...ack(resolutions, key),
    });
  }

  // A new tool whose T# is another RTA's: both can't live there.
  rtas = rtas.map((r) => {
    const home = r.status !== "exists" && r.slotToolNumber !== null ? existing.homes?.get(r.slotToolNumber) : undefined;
    if (!home || asked.has(r.fusionGuid) || replaced.some((x) => x.rta.fusionGuid === r.fusionGuid)) return r;
    const key = `slot-taken:${r.fusionGuid}:${r.slotToolNumber}`;
    const options = [
      { id: "no-slot", label: "Import it without a T number of its own" },
      { id: "skip", label: "Leave it out for now" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "slot-taken",
      blocking: true,
      title: `T${r.slotToolNumber} ${r.description}: RTA #${home.rtaNumber ?? "?"} ${home.name} lives in T${r.slotToolNumber}`,
      detail: [`Give one of them another number: this one in Fusion (then read Fusion again), or RTA #${home.rtaNumber ?? "?"} with Edit on its page.`],
      tools: [{ guid: r.fusionGuid, toolNumber: r.fusionToolNumber, description: r.description }],
      options,
      suggested: "no-slot",
      resolution: choice,
    });
    return choice === "no-slot" ? { ...r, slotToolNumber: null } : r;
  });

  // Another maker but no part #: it can't be told from the old cutter.
  const unnamed = tools.filter((t) => {
    const old = existing.rtasByGuid.get(t.guid);
    return !!old && !old.retired && !t.productId && !!t.vendor && norm(old.manufacturer) !== norm(t.vendor) && !replaced.some((x) => x.rta.fusionGuid === t.guid);
  });
  if (unnamed.length > 0) {
    const key = `cutter-changed:${shortHash(unnamed.map((t) => t.guid))}`;
    review.push({
      key,
      kind: "cutter-changed",
      blocking: false,
      title: `${unnamed.length} tool${unnamed.length === 1 ? " has" : "s have"} another maker in Fusion but no part number`,
      detail: ["If it's a new cutter, give it a part number in Fusion and read Fusion again. Then you can replace it here."],
      tools: unnamed.map(reviewTool),
      ...ack(resolutions, key),
    });
  }

  // The choices about an RTA # don't apply to a tool that takes over another one's T#.
  const numberKeys = new Set(replaced.map((x) => `rta-number:${x.rta.fusionGuid}`));
  // Nor to a linked one, or while it's being asked whether it is one.
  const settled = new Set([...numberKeys, ...[...linked.keys(), ...asked].map((g) => `rta-number:${g}`)]);
  for (let i = review.length - 1; i >= 0; i--) if (settled.has(review[i].key)) review.splice(i, 1);
  const replacements: PlannedReplacement[] = replaced.map((x) => {
    const cutter = cutters.find((c) => c.key === x.rta.cutterKey)!;
    const holder = x.rta.holderKey ? holderByKey.get(x.rta.holderKey) : undefined;
    const undecided = review.some((i) => i.blocking && i.resolution === null && i.tools.some((t) => t.guid === x.rta.fusionGuid));
    const problem = (() => {
      if (undecided) return "Decide its item in the review queue below first.";
      if (!cutter.partNumber) return "The new cutter has no part number in Fusion. Add it and read Fusion again: without it, old programs can't be told from new ones.";
      if (x.residentToolNumber !== null && x.rta.fusionToolNumber !== x.residentToolNumber) {
        return `Fusion calls it T${x.rta.fusionToolNumber} now, but it lives in T${x.residentToolNumber}. Set the number back in Fusion and read Fusion again, or press Edit on the RTA's page and give it T${x.rta.fusionToolNumber}.`;
      }
      if (x.rta.name.includes("?")) {
        return `Its name (${x.rta.name}) needs a number that isn't in Fusion: ${x.rta.nameDoubts.join("; ") || "see the review queue"}. It has to be added to the app's naming list (data/naming-specs.json) first.`;
      }
      if (!holder) return "It has no holder in Fusion.";
      if (existing.appCutters?.has(cutter.key) && !cutterLinks.links.includes(cutter)) return "The new cutter was made in the app with another diameter. Answer that question in the review queue below first.";
      if (existing.appCutters?.has(cutter.key)) return `Press Import below first: ${cutter.description} was made in the app, and the app has to note that it's the one in Fusion.`;
      if (holderLinks.links.some((l) => l.holder.key === holder.key)) return `Press Import below first: ${holder.description} was made in the app, and the app has to note that it's the one in Fusion.`;
      return x.rta.stickoutMm > 0 ? null : "It has no body length (stickout) in Fusion.";
    })();
    return { rtaNumber: x.rtaNumber, oldGuid: x.oldGuid, rta: x.rta, cutter, holder: holder ?? null, problem };
  });

  // Each RTA's state from the blocking items that name it.
  rtas = rtas.map((r) => {
    if (r.status === "exists") return r;
    // Never imported as one more RTA: it takes over from one.
    if (numberKeys.has(`rta-number:${r.fusionGuid}`)) return { ...r, status: "blocked", reviewKeys: [] };
    const items = review.filter((i) => i.blocking && i.tools.some((t) => t.guid === r.fusionGuid));
    const out = items.find((i) => leavesOut(i, r.fusionGuid));
    if (out) return { ...r, status: "skipped", reviewKeys: [out.key] };
    const open = items.filter((i) => i.resolution === null);
    if (open.length > 0) return { ...r, status: "blocked", reviewKeys: open.map((i) => i.key) };
    return { ...r, status: r.holderKey ? "ready" : "blocked" };
  });

  return {
    source: snapshot.source,
    capturedAt: snapshot.capturedAt,
    holders: holderPlan.holders,
    cutters,
    rtas,
    replacements,
    links: { holders: holderLinks.links, cutters: cutterLinks.links, rtas: madeHere.links },
    review: review.sort((a, b) => Number(b.blocking) - Number(a.blocking)),
  };
}

export type PlanSummary = {
  rtas: Record<PlannedRta["status"], number>;
  holdersToCreate: number;
  cuttersToCreate: number;
  /** Made in the app, and in Fusion now. */
  toLink: number;
  openBlocking: number;
  openWarnings: number;
};

/** Cutter items a commit would create: the ones a ready RTA uses. */
export function cuttersNeeded(plan: ImportPlan): Set<string> {
  return new Set(plan.rtas.filter((r) => r.status === "ready").map((r) => r.cutterKey));
}

/** Holder items a commit would create: every library holder, plus copies a ready RTA uses. */
export function holdersNeeded(plan: ImportPlan): Set<string> {
  // One made in the app is linked instead.
  const linked = new Set(plan.links.holders.map((l) => l.holder.key));
  const used = new Set(plan.rtas.filter((r) => r.status === "ready").map((r) => r.holderKey));
  return new Set(plan.holders.filter((h) => !linked.has(h.key) && (!h.key.startsWith("holder:copy:") || used.has(h.key))).map((h) => h.key));
}

export function summarize(plan: ImportPlan): PlanSummary {
  const rtas = { ready: 0, exists: 0, blocked: 0, skipped: 0 };
  for (const r of plan.rtas) rtas[r.status]++;
  const cutters = cuttersNeeded(plan);
  const holders = holdersNeeded(plan);
  return {
    rtas,
    holdersToCreate: plan.holders.filter((h) => holders.has(h.key) && !h.exists).length,
    cuttersToCreate: plan.cutters.filter((c) => cutters.has(c.key) && !c.exists).length,
    toLink: plan.links.holders.length + plan.links.cutters.length + plan.links.rtas.length,
    openBlocking: plan.review.filter((i) => i.blocking && i.resolution === null).length,
    openWarnings: plan.review.filter((i) => !i.blocking && i.resolution === null).length,
  };
}
