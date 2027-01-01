import { fromMm, MM_PER_INCH, unitFromFusion, type LengthUnit } from "@/lib/units";

// Fusion's presets, and the numbers a line of feeds and speeds gives one
// Everything here is mm, mm/min and m/min.

const M_PER_FOOT = 0.3048;

/** A tool in Standard Tools with its presets, as Fusion's JSON has them. */
export type PresetTool = {
  /** The library's address in Fusion. */
  url: string;
  /** Path under Standard Tools' folder, e.g. "Ferrous/Ferrous Ball". */
  library: string;
  /** The guid the tool has in Fusion now; the RTA may know it by an older one. */
  guid: string;
  type: string;
  description: string;
  diameterMm: number | null;
  flutes: number | null;
  presets: RawPreset[];
  unit: LengthUnit;
  /** Standard Tools has this tool more than once, so nobody can say which one is meant. */
  twice: boolean;
};

export type RawPreset = Record<string, unknown> & { guid: string; name: string };

/** Numbers as typed: one of each pair is set, Fusion works the other out. */
export type Cut = {
  rpm: number | null;
  surfaceMPerMin: number | null;
  feedPerToothMm: number | null;
  feedMmPerMin: number | null;
  plungePerRevMm: number | null;
  plungeMmPerMin: number | null;
  rampMmPerMin: number | null;
  retractMmPerMin: number | null;
  coolant: string;
};

/** What a preset comes to, whichever way it was typed. Null: the tool has no such feed. */
export type PresetValues = {
  name: string;
  rpm: number | null;
  feed: number | null;
  plunge: number | null;
  ramp: number | null;
  retract: number | null;
  coolant: string;
};

const DRILL_TYPES = ["drill", "spot drill", "center drill", "reamer", "counter bore", "counter sink", "block drill"];

/**
 * Which feeds a tool of this type has. Taps feed at their pitch. Fusion also has a cutting and a ramp
 * feed on a spot drill, but a drill only ever plunges: those stay as they are there.
 */
export function feedsOf(type: string): { cut: boolean; plunge: "rev" | "min" | null; ramp: boolean; retract: boolean } {
  if (type.startsWith("tap")) return { cut: false, plunge: null, ramp: false, retract: false };
  if (DRILL_TYPES.includes(type)) return { cut: false, plunge: "rev", ramp: false, retract: true };
  return { cut: true, plunge: "min", ramp: true, retract: false };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Rounding apart, the same number: Fusion works feeds out from each other in its own unit. */
export const near = (a: number | null, b: number | null): boolean =>
  a === null || b === null ? a === b : Math.abs(a - b) <= 2e-4 * Math.max(Math.abs(a), Math.abs(b)) + 1e-6;

/** A typed rate ("600 fpm", "60 in/min", ".3 mm", "11500 rpm") in rpm, m/min, mm/min or mm. Null for formulas. */
export function parseRate(expr: unknown): number | null {
  if (typeof expr !== "string") return null;
  const m = /^\s*(\d+\.?\d*|\.\d+)\s*(rpm|fpm|ft\/min|mpm|m\/min|inpm|in\/min|mmpm|mm\/min|in|mm)\s*$/i.exec(expr);
  if (!m) return null;
  const n = Number(m[1]);
  switch (m[2].toLowerCase()) {
    case "fpm":
    case "ft/min":
      return round6(n * M_PER_FOOT);
    case "inpm":
    case "in/min":
    case "in":
      return round6(n * MM_PER_INCH);
    default:
      return n;
  }
}

/** A preset's numbers as they were typed, or rpm and feed per tooth/rev when Fusion no longer says which. */
export function cutFromPreset(tool: PresetTool, p: RawPreset): Cut {
  const has = feedsOf(tool.type);
  const k = tool.unit === "INCH" ? MM_PER_INCH : 1;
  const typed = (p.expressions ?? {}) as Record<string, unknown>;
  // The typed text has the number without Fusion's rounding, when it says the same.
  const exact = (key: string, value: number | null) => {
    const t = parseRate(typed[key]);
    return t !== null && value !== null && near(t, value) ? t : value === null ? null : round6(value);
  };
  const raw = (key: string, factor = k) => {
    const v = num(p[key]);
    return v === null ? null : v * factor;
  };
  const rpm = raw("n", 1);
  const bySurface = "tool_surfaceSpeed" in typed && !("tool_spindleSpeed" in typed);
  const byRate = "tool_feedCutting" in typed && !("tool_feedPerTooth" in typed);
  const plungeByRate = "tool_feedPlunge" in typed && !("tool_feedPerRevolution" in typed);
  const plunge = raw("v_f_plunge");
  const cut: Cut = {
    rpm: bySurface ? null : exact("tool_spindleSpeed", rpm),
    surfaceMPerMin: bySurface ? exact("tool_surfaceSpeed", raw("v_c", tool.unit === "INCH" ? M_PER_FOOT : 1)) : null,
    feedPerToothMm: has.cut && !byRate ? exact("tool_feedPerTooth", raw("f_z")) : null,
    feedMmPerMin: has.cut && byRate ? exact("tool_feedCutting", raw("v_f")) : null,
    plungePerRevMm: has.plunge === "rev" && !plungeByRate ? exact("tool_feedPerRevolution", rpm && plunge !== null ? plunge / rpm : null) : null,
    plungeMmPerMin: has.plunge === "min" || (has.plunge === "rev" && plungeByRate) ? exact("tool_feedPlunge", plunge) : null,
    rampMmPerMin: has.ramp ? exact("tool_feedRamp", raw("v_f_ramp")) : null,
    retractMmPerMin: has.retract ? exact("tool_feedRetract", raw("v_f_retract")) : null,
    coolant: typeof p["tool-coolant"] === "string" ? p["tool-coolant"] : "disabled",
  };
  // A program gets the rpm and the feed per minute. When the others don't come to those
  // (the flutes were corrected in Fusion, say), these are the ones that count.
  const is = valuesOfPreset(tool, p);
  if (is.rpm !== null && differences(is, valuesOfCut(tool, p.name, cut)).includes("rpm")) Object.assign(cut, { rpm: is.rpm, surfaceMPerMin: null });
  const off = differences(is, valuesOfCut(tool, p.name, cut));
  if (is.feed !== null && off.includes("feed")) {
    const teeth = (is.rpm ?? 0) * (tool.flutes ?? 0);
    Object.assign(cut, !byRate && teeth > 0 ? { feedPerToothMm: round6(is.feed / teeth), feedMmPerMin: null } : { feedPerToothMm: null, feedMmPerMin: is.feed });
  }
  if (is.plunge !== null && off.includes("plunge")) Object.assign(cut, { plungePerRevMm: null, plungeMmPerMin: is.plunge });
  return cut;
}

/** What a preset in Fusion comes to. */
export function valuesOfPreset(tool: PresetTool, p: RawPreset): PresetValues {
  const has = feedsOf(tool.type);
  const k = tool.unit === "INCH" ? MM_PER_INCH : 1;
  const rate = (on: unknown, key: string) => {
    const v = num(p[key]);
    return on && v !== null ? round6(v * k) : null;
  };
  return {
    name: p.name,
    rpm: num(p.n) === null ? null : round6(p.n as number),
    feed: rate(has.cut, "v_f"),
    plunge: rate(has.plunge, "v_f_plunge"),
    ramp: rate(has.ramp, "v_f_ramp"),
    retract: rate(has.retract, "v_f_retract"),
    coolant: typeof p["tool-coolant"] === "string" ? p["tool-coolant"] : "disabled",
  };
}

const rpmOf = (c: Cut, diameterMm: number | null): number | null => c.rpm ?? (c.surfaceMPerMin !== null && diameterMm ? (c.surfaceMPerMin * 1000) / (Math.PI * diameterMm) : null);

/**
 * The line as it runs on a spindle that stops at `maxRpm`: a small tool that would need
 * more for its surface speed turns at that instead, with the same feed per tooth or rev.
 * The line itself keeps the speed it wants, for a faster machine.
 */
export function capped(c: Cut, diameterMm: number | null, maxRpm: number | null): Cut {
  const rpm = rpmOf(c, diameterMm);
  return maxRpm === null || rpm === null || rpm <= maxRpm ? c : { ...c, rpm: maxRpm, surfaceMPerMin: null };
}

/** What a line comes to on this tool: the same sums Fusion does. */
export function valuesOfCut(tool: Pick<PresetTool, "type" | "diameterMm" | "flutes">, name: string, c: Cut): PresetValues {
  const has = feedsOf(tool.type);
  const rpm = rpmOf(c, tool.diameterMm);
  const per = (each: number | null, times: number | null) => (each !== null && times !== null && rpm !== null ? each * times * rpm : null);
  return {
    name,
    rpm,
    feed: has.cut ? (c.feedMmPerMin ?? per(c.feedPerToothMm, tool.flutes)) : null,
    plunge: has.plunge ? (c.plungeMmPerMin ?? per(c.plungePerRevMm, 1)) : null,
    ramp: has.ramp ? c.rampMmPerMin : null,
    retract: has.retract ? c.retractMmPerMin : null,
    coolant: c.coolant,
  };
}

const NUMBERS = ["rpm", "feed", "plunge", "ramp", "retract"] as const;

/** What differs between a line and its preset. A feed the line leaves open isn't a difference. */
export function differences(from: PresetValues, to: PresetValues): (keyof PresetValues)[] {
  const out: (keyof PresetValues)[] = NUMBERS.filter((k) => to[k] !== null && !near(from[k], to[k]));
  if (from.name !== to.name) out.unshift("name");
  if (from.coolant !== to.coolant) out.push("coolant");
  return out;
}

/** The Fusion parameters that give a preset a line's numbers, in the order they have to be set. */
export function presetExpressions(tool: Pick<PresetTool, "type">, c: Cut, unit: LengthUnit): [string, string][] {
  const has = feedsOf(tool.type);
  const inch = unit === "INCH";
  const text = (n: number) => String(Number(n.toPrecision(9)));
  const len = (mm: number) => `${text(fromMm(mm, unit))} ${inch ? "in" : "mm"}`;
  const rate = (mm: number) => `${text(fromMm(mm, unit))} ${inch ? "inpm" : "mmpm"}`;
  const out: [string, string][] = [];
  // Speed first: Fusion keeps the feed per minute when the speed changes, not the feed
  // per tooth. Plunge moves the ramp feed along with it, so the ramp comes after.
  if (c.rpm !== null) out.push(["tool_spindleSpeed", `${text(c.rpm)} rpm`]);
  else if (c.surfaceMPerMin !== null) out.push(["tool_surfaceSpeed", inch ? `${text(c.surfaceMPerMin / M_PER_FOOT)} fpm` : `${text(c.surfaceMPerMin)} mpm`]);
  if (has.cut) {
    if (c.feedPerToothMm !== null) out.push(["tool_feedPerTooth", len(c.feedPerToothMm)]);
    else if (c.feedMmPerMin !== null) out.push(["tool_feedCutting", rate(c.feedMmPerMin)]);
  }
  if (has.plunge) {
    if (c.plungePerRevMm !== null && has.plunge === "rev") out.push(["tool_feedPerRevolution", len(c.plungePerRevMm)]);
    else if (c.plungeMmPerMin !== null) out.push(["tool_feedPlunge", rate(c.plungeMmPerMin)]);
  }
  if (has.ramp && c.rampMmPerMin !== null) out.push(["tool_feedRamp", rate(c.rampMmPerMin)]);
  if (has.retract && c.retractMmPerMin !== null) out.push(["tool_feedRetract", rate(c.retractMmPerMin)]);
  out.push(["tool_coolant", `'${c.coolant}'`]);
  return out;
}

/** Every tool in a raw snapshot that can have feeds and speeds, by the guid its RTA knows it by. The probe isn't one. */
export function presetTools(snapshot: { libraries: { url: string; tools: unknown[] }[] }, aliases: Record<string, string>): Map<string, PresetTool> {
  const out = new Map<string, PresetTool>();
  for (const lib of snapshot.libraries) {
    for (const entry of lib.tools) {
      const t = entry as { guid?: unknown; type?: unknown; description?: unknown; unit?: string; geometry?: Record<string, unknown>; "start-values"?: { presets?: unknown } };
      if (typeof t.guid !== "string" || typeof t.type !== "string" || t.type === "holder" || t.type === "probe") continue;
      const unit = unitFromFusion(t.unit);
      const presets = t["start-values"]?.presets;
      const dc = num(t.geometry?.DC);
      const flutes = num(t.geometry?.NOF);
      const key = aliases[t.guid] ?? t.guid;
      out.set(key, {
        url: lib.url,
        library: lib.url.replace(/^cloud:\/\/[^/]+\//, ""),
        guid: t.guid,
        type: t.type,
        description: typeof t.description === "string" ? t.description.trim() : "",
        diameterMm: dc ? round6(dc * (unit === "INCH" ? MM_PER_INCH : 1)) : null,
        flutes: flutes && flutes > 0 ? flutes : null,
        presets: Array.isArray(presets) ? presets.filter((p): p is RawPreset => typeof p?.guid === "string" && typeof p?.name === "string") : [],
        unit,
        twice: out.has(key),
      });
    }
  }
  return out;
}
