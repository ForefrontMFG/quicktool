import { CONFIG } from "@/lib/config";
import type { LineMaterial } from "@/lib/materials";
import type { FeedForm } from "./form";
import { isSmallPocket } from "./pocket";

// Starting feeds and speeds for an end mill, from the shop's own numbers in quicktool.config.json
// (docs/configuration.md). QuickTool has none of its own. Pure, for the form.

export type SuggestTool = { type: string; diameterMm: number | null; flutes: number | null; fluteLengthMm: number | null; name: string };
export type Suggestion = { surfaceMPerMin: number; feedPerToothMm: number; rampMmPerMin: number; depthMm: number | null; widthMm: number | null; rpm: number; notes: string[] };
type Kind = "rough" | "slot" | "finish";

/** What a line's note says until it's been cut with and changed. */
export const STARTING_POINT = "Starting point, not cut yet.";

const POINTS = CONFIG.feeds.startingPoints;
const NONE_FOR = /\b(face|facing|floor|surfacing|chamfer|thread|plung\w*|engrav\w*)\b/i;

/** Which job a line is for. Faces and floors aren't cut with the side, so this doesn't say anything about them. */
function kindOf(words: string): Kind | null {
  if (NONE_FOR.test(words) || isSmallPocket(words)) return null;
  if (/\bslot/i.test(words)) return "slot";
  if (/\bfinish/i.test(words)) return "finish";
  return /\b(rough|adaptive)/i.test(words) ? "rough" : null;
}

/** Whether there's anything to suggest for the tool at all. */
export const canSuggest = (t: SuggestTool): boolean => POINTS !== null && /^(flat|bull nose) end mill$/.test(t.type) && t.diameterMm !== null && t.flutes !== null;

const upTo = (n: number, digits: number) => Number(n.toFixed(digits));

/** The numbers to start with, or what's missing to give them. */
export function suggest(t: SuggestTool, material: LineMaterial, operation: string, maxRpm: number | null): Suggestion | { missing: string } {
  if (!canSuggest(t) || !POINTS) return { missing: "There's no suggestion for this tool." };
  const d = t.diameterMm!;
  const words = operation.trim();
  const kind = kindOf(words || t.name);
  if (!kind) return { missing: NONE_FOR.test(words) || isSmallPocket(words) ? "There's no suggestion for that operation." : "Put Roughing, Slotting or Finishing in the operation to get a suggestion." };
  const group = material === "Non-Ferrous" || material === "Stainless" ? material : "Ferrous";
  const point = POINTS[group]?.[kind];
  if (!point) return { missing: `quicktool.config.json has no starting point for that in ${group}.` };
  const wants = (point.surfaceMPerMin * 1000) / (Math.PI * d);
  const rpm = maxRpm === null ? wants : Math.min(wants, maxRpm);
  const feed = d * point.feedShareOfDiameter;
  const feedPerToothMm = upTo(feed, feed < 0.01 ? 4 : 3);
  return {
    surfaceMPerMin: point.surfaceMPerMin,
    feedPerToothMm,
    // Half the cutting feed.
    rampMmPerMin: Math.max(10, Math.round((rpm * t.flutes! * feedPerToothMm) / 20) * 10),
    depthMm: kind === "rough" ? t.fluteLengthMm : null,
    widthMm: kind === "slot" ? d : point.stepover === null ? null : upTo(d * point.stepover, 3),
    rpm,
    notes: point.stepover === null || kind === "slot" ? [] : [`For a ${upTo(point.stepover * 100, 1)}% stepover.`],
  };
}

/** The form with a suggestion in it. What was typed about the operation stays; the plunge is the standard one already. */
export const withSuggestion = (f: FeedForm, s: Suggestion): FeedForm => ({
  ...f,
  speed: { by: "surface", value: String(s.surfaceMPerMin) },
  feed: { by: "tooth", value: String(s.feedPerToothMm) },
  ramp: String(s.rampMmPerMin),
  depth: s.depthMm === null ? "" : String(upTo(s.depthMm, 3)),
  width: s.widthMm === null ? "" : String(upTo(s.widthMm, 3)),
  notes: f.notes.trim() === "" ? STARTING_POINT : f.notes,
});
