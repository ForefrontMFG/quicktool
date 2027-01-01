import { CONFIG } from "@/lib/config";
import { capped, feedsOf, valuesOfCut, type Cut, type PresetTool, type PresetValues } from "./presets";

// How feeds and speeds read on a page and in the form: always metric
// whatever unit the cutter or its tool in Fusion has.

/** Fusion's words, and what they say on screen. */
export const COOLANTS: Record<string, string> = {
  flood: "Flood",
  tool: "Through tool",
  disabled: "Off",
  air: "Air",
  "air through tool": "Air through tool",
  mist: "Mist",
  "flood tool": "Flood and through tool",
  "flood mist": "Flood and mist",
  suction: "Suction",
};

export type Entry<By extends string> = { by: By; value: string };
/** The form: text as typed, in m/min, mm/min and mm. */
export type FeedForm = {
  /** Says so to the server, which takes nothing else: a number in inches would pass for a small one in mm. */
  unit: "MM";
  material: string;
  operation: string;
  speed: Entry<"rpm" | "surface">;
  feed: Entry<"tooth" | "min">;
  plunge: Entry<"rev" | "min">;
  ramp: string;
  retract: string;
  depth: string;
  width: string;
  coolant: string;
  notes: string;
};

const digits = (n: number, most: number) => String(Number(n.toFixed(most)));
/** Six significant digits: enough that saving a form nobody touched changes nothing. */
const field = (n: number | null) => (n === null ? "" : String(Number(n.toPrecision(6))));

type Extra = { material: string | null; operation: string | null; depthMm: number | null; widthMm: number | null; notes: string | null };

/** What a new line on anything but a drill plunges at, mm/min, if the shop has one. */
const STANDARD_PLUNGE = CONFIG.feeds.plungeMmPerMin === null ? "" : String(CONFIG.feeds.plungeMmPerMin);

export function formOf(line: (Cut & Extra) | null, type: string): FeedForm {
  const has = feedsOf(type);
  return {
    unit: "MM",
    material: line?.material ?? "",
    operation: line?.operation ?? "",
    speed:
      // A new line starts on m/min.
      line === null || (line.rpm === null && line.surfaceMPerMin !== null)
        ? { by: "surface", value: field(line?.surfaceMPerMin ?? null) }
        : { by: "rpm", value: field(line.rpm) },
    feed: line && line.feedMmPerMin !== null ? { by: "min", value: field(line.feedMmPerMin) } : { by: "tooth", value: field(line?.feedPerToothMm ?? null) },
    plunge:
      has.plunge === "rev" && !(line && line.plungeMmPerMin !== null)
        ? { by: "rev", value: field(line?.plungePerRevMm ?? null) }
        : { by: "min", value: line === null && has.plunge === "min" ? STANDARD_PLUNGE : field(line?.plungeMmPerMin ?? null) },
    ramp: field(line?.rampMmPerMin ?? null),
    retract: field(line?.retractMmPerMin ?? null),
    depth: field(line?.depthMm ?? null),
    width: field(line?.widthMm ?? null),
    coolant: line?.coolant ?? "flood",
    notes: line?.notes ?? "",
  };
}

export type Sent = { speed: { by: "rpm" | "surface"; value: number }; feed: { by: "tooth" | "min"; value: number } | null; plunge: { by: "rev" | "min"; value: number } | null; ramp: number | null; retract: number | null; depth: number | null; width: number | null; coolant: string };

/** The form's numbers, each where it belongs. */
export function cutOfForm(s: Sent): Cut & { depthMm: number | null; widthMm: number | null } {
  return {
    rpm: s.speed.by === "rpm" ? s.speed.value : null,
    surfaceMPerMin: s.speed.by === "surface" ? s.speed.value : null,
    feedPerToothMm: s.feed?.by === "tooth" ? s.feed.value : null,
    feedMmPerMin: s.feed?.by === "min" ? s.feed.value : null,
    plungePerRevMm: s.plunge?.by === "rev" ? s.plunge.value : null,
    plungeMmPerMin: s.plunge?.by === "min" ? s.plunge.value : null,
    rampMmPerMin: s.ramp,
    retractMmPerMin: s.retract,
    coolant: s.coolant,
    depthMm: s.depth,
    widthMm: s.width,
  };
}

export const rateText = (mmPerMin: number | null): string => (mmPerMin === null ? "—" : `${digits(mmPerMin, mmPerMin < 10 ? 2 : mmPerMin < 100 ? 1 : 0)} mm/min`);
const sizeText = (mm: number) => `${digits(mm, 3)} mm`;
export const rpmText = (rpm: number | null): string => (rpm === null ? "—" : `${Math.round(rpm).toLocaleString("en-US")} rpm`);

export type LineText = { speed: string; surface: string; feed: string; each: string; more: string; cut: string; coolant: string };

type Shape = Pick<PresetTool, "type" | "diameterMm" | "flutes">;

const surfaceText = (n: number) => digits(n, n < 10 ? 1 : 0);

/** One line of the table, on a machine that turns at most `maxRpm`. Drills show the feed they drill at; mills the one they cut at. */
export function lineText(line: Cut & Pick<Extra, "depthMm" | "widthMm">, shape: Shape, maxRpm: number | null): LineText {
  const has = feedsOf(shape.type);
  const runs = capped(line, shape.diameterMm, maxRpm);
  const v = valuesOfCut(shape, "", runs);
  const surface = runs.surfaceMPerMin ?? (v.rpm !== null && shape.diameterMm ? (v.rpm * Math.PI * shape.diameterMm) / 1000 : null);
  const wants = runs === line ? null : line.surfaceMPerMin;
  const drills = has.plunge === "rev";
  const main = drills ? v.plunge : v.feed;
  const times = drills ? 1 : shape.flutes;
  const each = (drills ? line.plungePerRevMm : line.feedPerToothMm) ?? (main !== null && v.rpm && times ? main / v.rpm / times : null);
  const more: string[] = [];
  if (has.plunge === "min" && v.plunge !== null) more.push(`Plunge ${rateText(v.plunge)}`);
  if (has.ramp && v.ramp !== null) more.push(`Ramp ${rateText(v.ramp)}`);
  return {
    speed: rpmText(v.rpm),
    surface: surface === null ? "" : `${surfaceText(surface)}${wants === null ? "" : ` of ${surfaceText(wants)}`} m/min`,
    feed: has.plunge === null ? "At its pitch" : rateText(main),
    each: has.plunge === null || each === null ? "" : `${digits(each, 4)} mm / ${drills ? "rev" : "tooth"}`,
    more: more.join(" · "),
    cut: [line.depthMm !== null && `${sizeText(line.depthMm)} deep`, line.widthMm !== null && `${sizeText(line.widthMm)} wide`].filter(Boolean).join(" · ") || "—",
    coolant: COOLANTS[line.coolant] ?? line.coolant,
  };
}

const FIELD_NAMES: Record<keyof PresetValues, string> = { name: "Name", rpm: "Speed", feed: "Feed", plunge: "Plunge", ramp: "Ramp", retract: "Retract", coolant: "Coolant" };

/** What a change would do, one part at a time: "Speed 9,167 rpm → 8,000 rpm". */
export function changeText(fields: (keyof PresetValues)[], from: PresetValues, to: PresetValues): string[] {
  const say = (k: keyof PresetValues, v: PresetValues) => (k === "name" ? `"${v.name}"` : k === "coolant" ? (COOLANTS[v.coolant] ?? v.coolant) : k === "rpm" ? rpmText(v.rpm) : rateText(v[k]));
  return fields.map((k) => `${FIELD_NAMES[k]} ${say(k, from)} → ${say(k, to)}`);
}

/** A preset in one go, for one that's added or deleted. */
export const valuesText = (v: PresetValues): string =>
  [rpmText(v.rpm), v.feed !== null && rateText(v.feed), v.plunge !== null && `plunge ${rateText(v.plunge)}`, v.ramp !== null && `ramp ${rateText(v.ramp)}`, v.retract !== null && `retract ${rateText(v.retract)}`, (COOLANTS[v.coolant] ?? v.coolant).toLowerCase()].filter(Boolean).join(", ");
