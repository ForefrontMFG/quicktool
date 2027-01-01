import { CONFIG } from "@/lib/config";
import type { FeedForm } from "./form";
import { formatNative } from "@/lib/units";

// Inside a pocket, a hole or a thread the tool's edge travels further than its center. A program's
// feed is the center's, so for the same feed at the edge the center has to go slower:
// feed x (D - d) / D, with D the pocket's or the thread's diameter and d the cutter's
// Pure, for the page.

/** How much of the edge's feed the tool's center may run at inside this diameter. Null: the tool doesn't fit. */
export function insideShare(cutterMm: number, insideMm: number): number | null {
  return insideMm > cutterMm ? (insideMm - cutterMm) / insideMm : null;
}

/** When a pocket counts as small, and the share of the finishing feed it gets: the shop's own (quicktool.config.json). Null: no lines for small pockets. */
const SMALL = CONFIG.feeds.smallPockets;

const SMALL_POCKET = /\bsmall pocket\b/i;
const NOT_WALLS = /\b(face|facing|floor|small pocket)\b/i;
export const isSmallPocket = (operation: string | null): boolean => SMALL_POCKET.test(operation ?? "");

/** Which lines can have one for small pockets next to them: walls finished with an end mill. A line without an operation goes by the RTA's name. */
export const forPockets = (fusionType: string, operation: string | null, rtaName: string): boolean =>
  /^(flat|bull nose) end mill$/.test(fusionType) && /finish/i.test(operation ?? rtaName) && !NOT_WALLS.test(operation ?? rtaName);

const digits = (n: number, most: number) => String(Number(n.toFixed(most)));
/** Never up: it's the most the edge should get. */
const down = (n: number, most: number) => digits(Math.floor(n * 10 ** most + 1e-6) / 10 ** most, most);
const MOST_OPERATION = 40;

/** The same line with another cutting feed. Speed, plunge and ramp stay. Null: there's no feed left. */
function withFeed(form: FeedForm, share: number): FeedForm | null {
  if (form.feed.value.trim() === "") return null;
  const feed = { by: form.feed.by, value: down(Number(form.feed.value) * share, form.feed.by === "tooth" ? 5 : 1) } as const;
  return Number(feed.value) === 0 ? null : { ...form, feed };
}

/** The line for small inside pockets that goes next to a finishing line. */
export function pocketLine(form: FeedForm): FeedForm | null {
  if (!SMALL) return null;
  const line = withFeed(form, SMALL.shareOfFinishingFeed);
  const named = `${form.operation || "Finishing"} Small Pocket`;
  return line && {
    ...line,
    operation: named.length <= MOST_OPERATION ? named : "Finishing Small Pocket",
    notes: `For inside pockets under ${SMALL.underTimesDiameter * 100}% of the tool's diameter: ${SMALL.shareOfFinishingFeed * 100}% of the ${form.operation || "normal"} feed.`,
  };
}

/** A thread's diameter the way it's typed: 0.5" or 12 mm. */
const threadName = (mm: number, inch: boolean) => (inch ? `${digits(mm / 25.4, 4)}"` : formatNative(mm, "MM"));

export type Thread = { mm: number; inch: boolean };

/** A thread mill's feed for another internal thread, from the thread its feed is right for now. Null: the cutter doesn't fit one of them. */
export function threadLine(form: FeedForm, cutterMm: number, from: Thread, to: Thread): { line: FeedForm; share: number; edge: string } | null {
  const was = insideShare(cutterMm, from.mm);
  const is = insideShare(cutterMm, to.mm);
  if (was === null || is === null) return null;
  const line = withFeed(form, is / was);
  return line && {
    line: { ...line, operation: `${threadName(to.mm, to.inch)} Thread`, notes: `For a ${threadName(to.mm, to.inch)} internal thread, worked out from the feed for ${threadName(from.mm, from.inch)}.` },
    share: is / was,
    edge: digits(Number(form.feed.value) / was, form.feed.by === "tooth" ? 3 : 0),
  };
}
