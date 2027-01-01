import { rateText, rpmText } from "./form";
import { capped, feedsOf, valuesOfCut, type Cut, type PresetTool } from "./presets";

// Against typing slips, not advice: 60 typed with "per tooth" still selected, a digit too many.
const MOST_RPM = 30_000;
const MOST_M_PER_MIN = 2_000;
const MOST_MM_PER_MIN = 25_400;
const MOST_EACH_MM = 6.35;

/** What's wrong with a line for this tool, in words. Null: nothing. A small tool may ask for more rpm than any spindle has: it runs at the machine's fastest. */
export function cutProblem(cut: Cut, shape: Pick<PresetTool, "type" | "diameterMm" | "flutes">, maxRpm: number | null): string | null {
  const has = feedsOf(shape.type);
  const v = valuesOfCut(shape, "", capped(cut, shape.diameterMm, maxRpm));
  // A feed left open would be whatever Fusion makes of it, and nobody would see it.
  if (v.rpm === null) return "Fill in the speed.";
  if (has.cut && v.feed === null) return "Fill in the feed.";
  if (has.plunge && v.plunge === null) return has.plunge === "rev" ? "Fill in the plunge feed." : "Fill in the plunge.";
  if (has.ramp && v.ramp === null) return "Fill in the ramp.";
  if (has.retract && v.retract === null) return "Fill in the retract.";
  if ((cut.feedPerToothMm ?? 0) > MOST_EACH_MM) return "That feed per tooth is too big. Is it per minute?";
  if ((cut.plungePerRevMm ?? 0) > MOST_EACH_MM) return "That feed per rev is too big. Is it per minute?";
  if ((cut.surfaceMPerMin ?? 0) > MOST_M_PER_MIN) return "That surface speed is too high. Is it rpm?";
  const rpm = Math.max(v.rpm, cut.rpm ?? 0);
  if (rpm > MOST_RPM) return `That comes to ${rpmText(rpm)}. Check the speed.`;
  if (maxRpm !== null && (cut.rpm ?? 0) > maxRpm) return `The machine isn't run over ${rpmText(maxRpm)}. Give the speed in m/min, and it runs as fast as the machine may.`;
  // It was worked out for more rpm than the tool gets: too much for each tooth.
  if (v.rpm !== null && cut.rpm === null && v.rpm === maxRpm && ((has.cut && cut.feedMmPerMin !== null) || (has.plunge === "rev" && cut.plungeMmPerMin !== null))) {
    return `It runs at ${rpmText(maxRpm)}, slower than that speed asks for. Give the feed per ${has.plunge === "rev" ? "rev" : "tooth"} instead of per minute.`;
  }
  const fast = [v.feed, v.plunge, v.ramp, v.retract].find((f) => f !== null && f > MOST_MM_PER_MIN);
  return fast ? `That comes to ${rateText(fast)}. Check the feeds.` : null;
}
