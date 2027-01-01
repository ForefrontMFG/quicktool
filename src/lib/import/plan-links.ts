import { ack, chosen, leavesOut, reviewTool, shortHash } from "@/lib/import/review";
import type { FusionTool } from "@/lib/fusion/snapshot";
import type { AppHolder, ExistingLibrary, PlannedCutter, PlannedHolder, PlannedLinks, PlannedRta, ReviewItem, WaitingRta } from "@/lib/import/types";
import { formatMm } from "@/lib/units";

// Items made in the app first and added to Fusion
// afterwards. Fusion's tool is then the RTA the app already has: it's linked, not
// added again, and its RTA #, T#, stickout and name stay. The sizes of the cutter and
// the holder become Fusion's, because programs are matched on those.
//
// A wrong link would send a program to another tool, and nothing undoes one. So it's
// only made by itself when there's one answer; otherwise the person is asked. Pure.

const STICKOUT_TOL_MM = 0.005;
const SIZE_TOL_MM = 0.01;
/** The same allowance a program's copy of a holder gets. */
const GAUGE_TOL_MM = 1;
const norm = (s: string | null) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The tools a decision that's still open, or one that was made, keeps out. Not the ones about an RTA #: a linked tool has one. */
export function heldTools(review: ReviewItem[], which: (i: ReviewItem) => boolean = () => true): Set<string> {
  return new Set(
    review
      .filter((i) => i.blocking && i.kind !== "rta-number" && which(i))
      .flatMap((i) => i.tools.filter((t) => i.resolution === null || leavesOut(i, t.guid)).map((t) => t.guid)),
  );
}

/** The cutters Fusion has now, and where the size typed in the app isn't Fusion's. Another diameter is asked about. */
export function linkCutters(
  appCutters: NonNullable<ExistingLibrary["appCutters"]>,
  planned: PlannedCutter[],
  rtas: PlannedRta[],
  tools: Map<string, FusionTool>,
  soFar: ReviewItem[],
  resolutions: Record<string, string>,
): { links: PlannedCutter[]; review: ReviewItem[] } {
  const links: PlannedCutter[] = [];
  const review: ReviewItem[] = [];
  // Which geometry is the cutter's isn't settled yet.
  const held = heldTools(soFar, (i) => i.kind === "cutter-conflict" || i.kind === "cutter-lookalike");
  for (const c of planned) {
    const own = appCutters.get(c.key);
    const users = rtas.filter((r) => r.cutterKey === c.key);
    if (!own || !c.exists || users.some((r) => held.has(r.fusionGuid))) continue;
    const f = c.geometry;
    // A radius that isn't given is a sharp corner.
    const says = (g: { diameterMm: number | null; flutes: number | null; cornerRadiusMm: number | null }) =>
      [`Ø ${formatMm(g.diameterMm)}`, g.flutes && `${g.flutes} flutes`, g.cornerRadiusMm && `R ${formatMm(g.cornerRadiusMm)}`].filter(Boolean).join(", ");
    const near = (a: number | null, b: number | null) => Math.abs((a ?? 0) - (b ?? 0)) <= SIZE_TOL_MM;
    const sameSize = near(own.diameterMm, f.diameterMm);
    if (sameSize && near(own.cornerRadiusMm, f.cornerRadiusMm) && (own.flutes === null || f.flutes === null || own.flutes === f.flutes)) {
      links.push(c);
      continue;
    }
    const key = `app-sizes:${c.key}:${shortHash([says(own), says(f)])}`;
    const title = `${own.description}: ${says(own)} in the app, ${says(f)} in Fusion`;
    if (sameSize) {
      review.push({ key, kind: "app-sizes", blocking: false, title, detail: [TAKES_FUSIONS], tools: [], ...ack(resolutions, key) });
      links.push(c);
      continue;
    }
    const options = [
      { id: "fusion", label: "Fusion is right: take its sizes" },
      { id: "skip", label: "Leave it out until they agree" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "app-sizes",
      blocking: true,
      title,
      detail: ["The part number is the same and the diameter isn't. If Fusion has it wrong, correct it there and read Fusion again. If the app has, press Edit on the cutter's page."],
      tools: users.map((r) => reviewTool(tools.get(r.fusionGuid)!)),
      options,
      suggested: "skip",
      resolution: choice,
    });
    if (choice === "fusion") links.push(c);
  }
  return { links, review };
}
const TAKES_FUSIONS = "Importing takes Fusion's. If the app has it right, correct it in Fusion and read Fusion again first.";

/** The holders Fusion has now. The part number says more than the name; each is used once. */
export function linkHolders(appHolders: AppHolder[], planned: PlannedHolder[], resolutions: Record<string, string>): { links: PlannedLinks["holders"]; review: ReviewItem[] } {
  const links: PlannedLinks["holders"] = [];
  const review: ReviewItem[] = [];
  const open = new Set(appHolders);
  const fresh = new Set(planned.filter((h) => !h.exists && h.key === `holder:${h.fusionGuid}`));
  const samePart = (a: AppHolder, f: PlannedHolder) => a.partNumber !== null && norm(a.partNumber) === norm(f.partNumber) && norm(a.manufacturer) === norm(f.manufacturer);
  const sameName = (a: AppHolder, f: PlannedHolder) => norm(a.description) === norm(f.description);
  for (const same of [samePart, sameName]) {
    for (const a of [...open]) {
      const found = [...fresh].filter((f) => same(a, f));
      if (found.length !== 1 || [...open].some((b) => b !== a && same(b, found[0]))) continue;
      const holder = found[0];
      open.delete(a);
      fresh.delete(holder);
      links.push({ from: a.key, holder });
      if (Math.abs(holder.gaugeLengthMm - a.gaugeLengthMm) <= GAUGE_TOL_MM) continue;
      const key = `app-sizes:${holder.key}:${holder.gaugeLengthMm.toFixed(3)}`;
      review.push({
        key,
        kind: "app-sizes",
        blocking: false,
        title: `${a.description}: ${formatMm(a.gaugeLengthMm)} long in the app, ${formatMm(holder.gaugeLengthMm)} in Fusion`,
        detail: [TAKES_FUSIONS],
        tools: [],
        ...ack(resolutions, key),
      });
    }
  }
  return { links, review };
}

/**
 * The tools in Fusion that are an RTA made in the app: the same cutter, holder and
 * stickout. By itself only with the RTA's own number, or when it's one tool and one
 * RTA and no other tool has that number. `fresh`: every new tool; `held`: the ones
 * another decision keeps out, which are never linked. `takesOver`: tools on the number of one that's gone from Fusion, which may be
 * its replacement.
 */
export function linkRtas(
  waiting: WaitingRta[],
  fresh: PlannedRta[],
  held: Set<string>,
  tools: Map<string, FusionTool>,
  takesOver: Map<string, number>,
  resolutions: Record<string, string>,
): { links: PlannedLinks["rtas"]; review: ReviewItem[] } {
  const links: PlannedLinks["rtas"] = [];
  const review: ReviewItem[] = [];
  const openW = new Set(waiting);
  const openR = new Set(fresh.filter((r) => !held.has(r.fusionGuid)));
  const link = (w: WaitingRta, r: PlannedRta) => {
    openW.delete(w);
    openR.delete(r);
    links.push({ id: w.id, rtaNumber: w.rtaNumber, name: w.name, fusionGuid: r.fusionGuid, fusionToolNumber: r.fusionToolNumber, fusionName: r.fusionName });
  };
  const hasNumber = (w: WaitingRta, r: PlannedRta) => r.fusionToolNumber === (w.residentToolNumber ?? w.rtaNumber);
  const sameStickout = (w: WaitingRta, r: PlannedRta) => Math.abs(r.stickoutMm - w.stickoutMm) <= STICKOUT_TOL_MM;
  const exact = (w: WaitingRta, r: PlannedRta) => r.cutterKey === w.cutterKey && r.holderKey !== null && r.holderKey === w.holderKey && sameStickout(w, r);

  const own = (w: WaitingRta, r: PlannedRta) => exact(w, r) && hasNumber(w, r);
  // Without its number: Fusion can't say which inserts a body has, and a tool that does have it comes first.
  const sure = (w: WaitingRta, r: PlannedRta) => exact(w, r) && !w.isBody && !takesOver.has(r.fusionGuid) && !fresh.some((q) => q !== r && q.cutterKey === w.cutterKey && hasNumber(w, q));
  for (const same of [own, exact]) {
    // All pairs first, so that linking one doesn't make another look like the only one.
    const pairs = [...openW].flatMap((w) => [...openR].filter((r) => same(w, r)).map((r) => ({ w, r })));
    for (const p of pairs) {
      const alone = pairs.every((q) => q === p || (q.w !== p.w && q.r !== p.r));
      if (alone && (hasNumber(p.w, p.r) || sure(p.w, p.r))) link(p.w, p.r);
    }
  }

  // What's left: looks like one, and somebody has to say. Another cutter on the number of a tool
  // with a T# of its own is asked about as any other tool on a taken T#.
  const maybe = (w: WaitingRta, r: PlannedRta) => exact(w, r) || (hasNumber(w, r) && (r.cutterKey === w.cutterKey || w.residentToolNumber === null));
  const asked = [...openR].map((r) => ({ r, candidates: [...openW].filter((w) => maybe(w, r)) })).filter((x) => x.candidates.length > 0);
  for (const { r, candidates } of asked) {
    const tool = tools.get(r.fusionGuid)!;
    const gone = takesOver.get(r.fusionGuid);
    const about = (w: WaitingRta) => [w.id, w.stickoutMm.toFixed(3), w.holderKey, w.cutterKey].join(":");
    const key = `made-in-app:${r.fusionGuid}:${shortHash([r.stickoutMm.toFixed(3), r.holderKey ?? "", r.cutterKey, String(r.fusionToolNumber), ...candidates.map(about)])}`;
    // Another cutter is another RTA, always.
    const possible = candidates.filter((w) => openW.has(w) && w.cutterKey === r.cutterKey);
    // The library takes the same cutter, holder and stickout once, unless they were kept apart on purpose.
    const samePartsTwice = r.variant === null && candidates.some((w) => exact(w, r) && !w.isBody);
    const options = [
      ...possible.map((w) => ({ id: `same:${w.rtaNumber}`, label: exact(w, r) ? `It's RTA #${w.rtaNumber} ${w.name}` : `It's RTA #${w.rtaNumber}: the app keeps its own holder and stickout` })),
      ...(gone === undefined && !samePartsTwice ? [{ id: "new", label: "It's another tool: add it as a new RTA" }] : []),
      { id: "skip", label: "Leave it out for now" },
    ];
    const choice = chosen(resolutions, key, options);
    review.push({
      key,
      kind: "made-in-app",
      blocking: true,
      title: `T${r.fusionToolNumber} ${r.description}: is it ${candidates.map((w) => `RTA #${w.rtaNumber} ${w.name}`).join(" or ")}, made in the app?`,
      detail: [
        ...candidates.flatMap((w) => {
          const other = [
            r.cutterKey !== w.cutterKey && `another cutter (${[tool.vendor, tool.productId].filter(Boolean).join(" ") || "no part number"})`,
            r.holderKey !== w.holderKey && `another holder (${tool.holder?.description ?? "none"})`,
            !sameStickout(w, r) && `a stickout of ${formatMm(r.stickoutMm)} instead of ${formatMm(w.stickoutMm)}`,
          ].filter(Boolean);
          return other.length > 0 ? [`Compared with RTA #${w.rtaNumber}, Fusion has ${other.join(", ")}.`] : [`It has the same cutter, holder and stickout as RTA #${w.rtaNumber}.`];
        }),
        gone === undefined
          ? "If it should be the same and one is wrong, correct it: in Fusion, then read Fusion again, or with Edit on the RTA's page."
          : `It has the number of RTA #${gone}, which isn't in Fusion any more. If it takes that one's place, retire the one made in the app on its page. Then use Replace cutter on RTA #${gone}.`,
      ],
      tools: [reviewTool(tool)],
      options,
      suggested: "skip",
      resolution: choice,
    });
    const w = possible.find((x) => choice === `same:${x.rtaNumber}`);
    if (w) link(w, r);
  }
  return { links, review };
}
