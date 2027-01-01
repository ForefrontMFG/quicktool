import type { CutterGeometry } from "@/lib/geometry";
import { MATERIALS } from "@/lib/materials";
import { diameterLabel, lbsLabel, radiusLabel } from "@/lib/naming";
import { parseSize } from "@/lib/sizes";
import type { LengthUnit } from "@/lib/units";

// The filter column on the RTA list and the Cutters tab. Pure, and run in the
// browser: the list is short, so every tick answers at once.

export type FacetKey = "type" | "diameter" | "flutes" | "corner" | "angle" | "thread" | "material" | "coolant" | "length" | "lbs" | "maker" | "holder" | "rtas" | "kept";
/** One value a tool has for a facet. `order` sorts the list. */
export type Value = { key: string; label: string; order: number };
export type Facets = Partial<Record<FacetKey, Value[]>>;
export type RangeKey = "dia" | "out" | "flute" | "lbs";

/** What the filters look at. The rest of a row is the list's own business. */
export type Filterable = {
  facets: Facets;
  sizes: Partial<Record<RangeKey, number | null>>;
  /** Its RTA #, CT #s and bin: a number typed in the search box is one of these, or is in the text. */
  numbers: string[];
  /** Everything else the search box finds it by, in lower case. */
  search: string;
  retired: boolean;
  needsLook: boolean;
};

/** Every group, in order. A list only shows the ones its rows have values for. */
export const FACETS: { key: FacetKey; title: string; /** Only when most of the tools left have one. */ whenMost?: true }[] = [
  { key: "type", title: "Type" },
  { key: "diameter", title: "Diameter" },
  { key: "flutes", title: "Flutes" },
  { key: "corner", title: "Corner radius" },
  { key: "angle", title: "Angle", whenMost: true },
  { key: "thread", title: "Thread", whenMost: true },
  { key: "material", title: "Material" },
  { key: "coolant", title: "Coolant", whenMost: true },
  { key: "length", title: "Length" },
  { key: "lbs", title: "LBS" },
  { key: "maker", title: "Vendor" },
  { key: "holder", title: "Holder" },
  { key: "rtas", title: "RTAs" },
  { key: "kept", title: "How it's kept" },
];
export const RANGE_TITLES: Record<RangeKey, string> = { dia: "Diameter", out: "Stickout", flute: "Flute length", lbs: "LBS" };
/** Groups with sizes to tick that can also be given as "between two". */
export const RANGED: Partial<Record<FacetKey, RangeKey>> = { diameter: "dia", lbs: "lbs" };

const TYPES = [
  "Flat end mill", "Corner radius end mill", "Ball end mill", "Chamfer mill", "Back chamfer mill", "Dovetail mill", "Lollipop mill", "Face mill", "Slitting saw",
  "Drill", "Insert drill", "Flat bottom drill", "Spot drill", "Cut tap", "Form tap", "Thread mill", "Insert", "Other",
] as const;
export type ToolType = (typeof TYPES)[number];

/** What a shop calls it: Fusion's type, except where its name knows better. */
export function toolType(fusionType: string | undefined, name: string): ToolType {
  switch (fusionType) {
    case "flat end mill":
      return "Flat end mill";
    case "bull nose end mill":
      return "Corner radius end mill";
    case "ball end mill":
      return "Ball end mill";
    case "chamfer mill":
      // An end mill with chamfered corners ("C.004") is modelled as one of these.
      return /chamfer/i.test(name) ? "Chamfer mill" : "Flat end mill";
    case "dovetail mill":
      return /chamfer/i.test(name) ? "Back chamfer mill" : "Dovetail mill";
    case "lollipop mill":
      return "Lollipop mill";
    case "face mill":
      return /\bfan\b/i.test(name) ? "Other" : "Face mill";
    case "slot mill":
      return "Slitting saw";
    case "drill":
      return /insert/i.test(name) ? "Insert drill" : /flat bottom/i.test(name) ? "Flat bottom drill" : "Drill";
    case "spot drill":
      return "Spot drill";
    case "thread mill":
      return "Thread mill";
    default:
      return fusionType?.startsWith("tap") ? (/form/i.test(name) ? "Form tap" : "Cut tap") : "Other";
  }
}

const KEPT = { PREBUILT: "Prebuilt", BUILD_ON_DEMAND: "Build on demand", JOB_TEMP: "Job tools", RETIRED: "Retired" };

const CUTTER_STATUS = { ACTIVE: "In use", PHASING_OUT: "Being used up", RETIRED: "Retired" };
const LENGTHS = { STUB: "Stub", STANDARD: "Standard", LONG: "Long", REACH: "Reach (LBS)" };

type Shape = { name: string; geometry: CutterGeometry; unit: LengthUnit; materials: readonly string[]; /** Length below shank, of a reach tool. */ lbsMm?: number | null };
type Tool = Shape & { holder: string; status: keyof typeof KEPT };
type Cutter = Shape & { insert: boolean; maker: string; lengthStyle: keyof typeof LENGTHS | null; onRta: boolean; status: keyof typeof CUTTER_STATUS };

const one = (key: string, label: string, order: number): Value[] => [{ key, label, order }];

/** An RTA's values. */
export const facetsOf = ({ holder, status, ...shape }: Tool): Facets => ({
  ...shapeFacets(shape, toolType(shape.geometry.fusionType, shape.name)),
  kept: one(status, KEPT[status], Object.keys(KEPT).indexOf(status)),
  holder: one(holder, holder, 0),
});

/** A cutter's values, on the Cutters tab. Its materials are those of the RTAs it's in. */
export function cutterFacets({ insert, maker, lengthStyle, onRta, status, ...shape }: Cutter): Facets {
  const facets = shapeFacets(shape, insert ? "Insert" : toolType(shape.geometry.fusionType, shape.name));
  if (maker) facets.maker = one(maker.toLowerCase(), maker, 0);
  if (lengthStyle) facets.length = one(lengthStyle, LENGTHS[lengthStyle], Object.keys(LENGTHS).indexOf(lengthStyle));
  facets.rtas = onRta ? one("yes", "On an RTA", 0) : one("no", "Not on an RTA", 1);
  facets.kept = one(status, CUTTER_STATUS[status], Object.keys(CUTTER_STATUS).indexOf(status));
  return facets;
}

function shapeFacets({ name, geometry: g, unit, materials, lbsMm }: Shape, type: ToolType): Facets {
  const facets: Facets = { type: one(type, type, TYPES.indexOf(type)) };
  if (type === "Other") return facets;
  if (g.diameterMm) {
    const label = diameterLabel(g.diameterMm, unit);
    facets.diameter = one(label, label.replace("MM", " mm"), g.diameterMm);
  }
  if (g.flutes) facets.flutes = one(String(g.flutes), String(g.flutes), g.flutes);
  // A ball's radius is its diameter over again. Chamfered corners aren't sharp either.
  if (type === "Corner radius end mill" && g.cornerRadiusMm) {
    const label = radiusLabel(g.cornerRadiusMm, unit);
    facets.corner = one(label, label.slice(1) + (unit === "INCH" ? '"' : " mm"), g.cornerRadiusMm);
  } else if (type === "Flat end mill" && g.fusionType === "flat end mill") facets.corner = one("sharp", "Sharp", 0);
  if (lbsMm) {
    const label = lbsLabel(lbsMm, unit).replace("LBS ", "") + (unit === "INCH" ? '"' : " mm");
    facets.lbs = one(label, label, lbsMm);
  }
  const angle = /drill$/i.test(type) ? g.tipAngleDeg : /^(Chamfer|Back|Dovetail)/.test(type) && g.taperAngleDeg ? g.taperAngleDeg * 2 : null;
  if (angle) facets.angle = one(String(angle), `${angle}°`, angle);
  const thread = /tap$/.test(type) ? /^\S+/.exec(name)?.[0] : undefined;
  if (thread) facets.thread = one(thread, thread, g.diameterMm ?? 0);
  if (/drill$/i.test(type) && type !== "Spot drill") facets.coolant = /\bTSC\b/.test(name) ? one("tsc", "Through the drill", 0) : one("no", "Not through", 1);
  if (materials.length > 0) facets.material = materials.map((m) => ({ key: m, label: m, order: MATERIALS.findIndex((x) => x === m) }));
  return facets;
}

export type Filter = {
  q: string;
  picked: Partial<Record<FacetKey, string[]>>;
  /** As typed, so a half-typed size isn't lost. */
  ranges: Partial<Record<RangeKey, { from: string; to: string }>>;
  /** Only the ones whose feeds and speeds need a look. */
  look: boolean;
};
export const NO_FILTER: Filter = { q: "", picked: {}, ranges: {}, look: false };

/** Sizes that are the same on paper: a drill kept in mm against a fraction. */
const SAME_MM = 0.005;

/** "RTA 45", "CT #24" and "bin 7" are about the number. */
const words = (q: string) => q.toLowerCase().split(/\s+/).filter((w) => w && !/^(rta|ct|bin|#)$/.test(w));

function matches(r: Filterable, f: Filter, not?: FacetKey): boolean {
  if (f.look && !r.needsLook) return false;
  // Retired tools only show when they're asked for.
  if (r.retired && not !== "kept" && !f.picked.kept?.includes("RETIRED")) return false;
  for (const { key } of FACETS) {
    const picked = f.picked[key];
    if (key === not || !picked?.length) continue;
    if (!r.facets[key]?.some((v) => picked.includes(v.key))) return false;
  }
  for (const key of Object.keys(f.ranges) as RangeKey[]) {
    const { from, to } = f.ranges[key]!;
    const [low, high] = [parseSize(from), parseSize(to)];
    if (!low && !high) continue;
    const mm = r.sizes[key];
    if (mm == null || (low && mm < low.mm - SAME_MM) || (high && mm > high.mm + SAME_MM)) return false;
  }
  return words(f.q).every((w) => (/^t\d+$/.test(w) ? r.search.split(" ").includes(w) : r.numbers.includes(w.replace(/^#/, "")) || r.search.includes(w)));
}

export const filterTools = <T extends Filterable>(rows: T[], f: Filter): T[] => rows.filter((r) => matches(r, f));

/** Retired tools that everything else matches, when they aren't asked for. */
export const hiddenRetired = (rows: Filterable[], f: Filter): number =>
  f.picked.kept?.length ? 0 : rows.filter((r) => r.retired && matches(r, { ...f, picked: { ...f.picked, kept: ["RETIRED"] } })).length;

export type Choice = Value & { count: number; picked: boolean };

/**
 * What a facet offers: the values that the tools matching every other filter have,
 * with how many. One that's picked stays, so it can be unticked.
 */
export function choicesFor(rows: Filterable[], f: Filter, key: FacetKey): Choice[] {
  const picked = f.picked[key] ?? [];
  const left = rows.filter((r) => matches(r, f, key));
  const counts = new Map<string, Choice>();
  const add = (v: Value, n: number) => {
    const c = counts.get(v.key) ?? { ...v, count: 0, picked: picked.includes(v.key) };
    c.count += n;
    counts.set(v.key, c);
  };
  for (const r of left) for (const v of r.facets[key] ?? []) add(v, 1);
  for (const r of rows) for (const v of r.facets[key] ?? []) if (picked.includes(v.key)) add(v, 0);
  if (FACETS.find((x) => x.key === key)?.whenMost && picked.length === 0 && left.filter((r) => r.facets[key]).length * 2 < left.length) return [];
  return [...counts.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, "en", { numeric: true }));
}

export function toggle(f: Filter, key: FacetKey, value: string): Filter {
  const now = f.picked[key] ?? [];
  return { ...f, picked: { ...f.picked, [key]: now.includes(value) ? now.filter((v) => v !== value) : [...now, value] } };
}

/** In the address, so Back from a tool's page finds the list as it was. */
export function toQuery(f: Filter): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q);
  for (const { key } of FACETS) for (const v of f.picked[key] ?? []) p.append(key, v);
  for (const key of Object.keys(f.ranges) as RangeKey[]) {
    if (f.ranges[key]!.from) p.set(`${key}From`, f.ranges[key]!.from);
    if (f.ranges[key]!.to) p.set(`${key}To`, f.ranges[key]!.to);
  }
  if (f.look) p.set("feeds", "look");
  return p.toString();
}

export function fromQuery(p: URLSearchParams): Filter {
  const f: Filter = { q: p.get("q") ?? "", picked: {}, ranges: {}, look: p.get("feeds") === "look" };
  for (const { key } of FACETS) if (p.has(key)) f.picked[key] = p.getAll(key);
  for (const key of Object.keys(RANGE_TITLES) as RangeKey[]) {
    const [from, to] = [p.get(`${key}From`) ?? "", p.get(`${key}To`) ?? ""];
    if (from || to) f.ranges[key] = { from, to };
  }
  return f;
}
