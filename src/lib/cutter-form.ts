import type { CutterGeometry } from "@/lib/fusion/snapshot";
import { proposeCutterName, type LengthStyle } from "@/lib/naming";
import { parseSize } from "@/lib/sizes";
import { fromMm, type LengthUnit } from "@/lib/units";

// A cutter or holder typed into the app: what the form asks
// for each kind of tool, and what Fusion will call it. Pure, for the form and the server.

export type CutterField = "flutes" | "cornerRadius" | "tipAngle" | "includedAngle" | "lengthStyle" | "depth" | "thread" | "back";
type CutterType = { label: string; fusionType: string; fields: CutterField[] };

export const CUTTER_TYPES = {
  endmill: { label: "End mill", fusionType: "flat end mill", fields: ["flutes", "cornerRadius", "lengthStyle"] },
  ball: { label: "Ball end mill", fusionType: "ball end mill", fields: ["flutes", "lengthStyle"] },
  drill: { label: "Drill", fusionType: "drill", fields: ["flutes", "tipAngle", "depth"] },
  spot: { label: "Spot drill", fusionType: "spot drill", fields: ["flutes", "tipAngle"] },
  tap: { label: "Tap", fusionType: "tap right hand", fields: ["flutes", "thread"] },
  threadmill: { label: "Thread mill", fusionType: "thread mill", fields: ["flutes"] },
  chamfer: { label: "Chamfer mill", fusionType: "chamfer mill", fields: ["flutes", "includedAngle", "back"] },
  dovetail: { label: "Dovetail", fusionType: "dovetail mill", fields: ["flutes", "includedAngle"] },
  facemill: { label: "Face mill", fusionType: "face mill", fields: ["flutes", "cornerRadius"] },
  lollipop: { label: "Lollipop", fusionType: "lollipop mill", fields: ["flutes"] },
  saw: { label: "Slitting saw", fusionType: "slot mill", fields: ["flutes"] },
} as const satisfies Record<string, CutterType>;
export type CutterTypeId = keyof typeof CUTTER_TYPES;
export const CUTTER_TYPE_IDS = Object.keys(CUTTER_TYPES) as [CutterTypeId, ...CutterTypeId[]];
export const fieldsOf = (type: CutterTypeId): readonly CutterField[] => CUTTER_TYPES[type].fields;

export const LENGTH_STYLES = ["STANDARD", "STUB", "LONG", "REACH"] as const satisfies LengthStyle[];

/** As typed: sizes are text (`1/4"`, `6mm`). */
export type CutterDraft = {
  type: CutterTypeId;
  manufacturer: string;
  partNumber: string;
  diameter: string;
  flutes: string;
  cornerRadius: string;
  tipAngle: string;
  includedAngle: string;
  lengthStyle: LengthStyle;
  lbs: string;
  depth: string;
  tsc: boolean;
  back: boolean;
  thread: string;
  fluteLength: string;
  shank: string;
  overall: string;
  /** Blank: the standard name. */
  name: string;
  supplierName: string;
  supplierPartNumber: string;
  unitCost: string;
  notes: string;
};

export const BLANK_CUTTER: CutterDraft = {
  type: "endmill",
  manufacturer: "",
  partNumber: "",
  diameter: "",
  flutes: "",
  cornerRadius: "",
  tipAngle: "",
  includedAngle: "",
  lengthStyle: "STANDARD",
  lbs: "",
  depth: "",
  tsc: false,
  back: false,
  thread: "",
  fluteLength: "",
  shank: "",
  overall: "",
  name: "",
  supplierName: "",
  supplierPartNumber: "",
  unitCost: "",
  notes: "",
};

export type CutterShape = {
  unit: LengthUnit;
  geometry: CutterGeometry;
  lbsMm: number | null;
  lengthStyle: LengthStyle | null;
  /** The name by the shop's rules; null when the form doesn't say enough. */
  name: string | null;
};

/** A size without its own mark is in the cutter's unit, which the diameter says. */
function sizeIn(unit: LengthUnit, text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const plain = /^(\d+\.?\d*|\.\d+)$/.test(t);
  return parseSize(plain ? `${t}${unit === "INCH" ? '"' : "mm"}` : t)?.mm ?? null;
}

type Sized = { what: string; text: string };
/** What's wrong with the draft, in words; null when it can be saved. */
export function cutterProblem(d: CutterDraft): string | null {
  const has = fieldsOf(d.type) as readonly string[];
  if (!d.manufacturer.trim() || !d.partNumber.trim()) return "It needs a maker and a part number. That's how the app knows it again in Fusion and in a program.";
  const dia = parseSize(d.diameter);
  if (!dia) return `Give the diameter with its unit, like 1/4" or 6mm.`;
  const sizes: Sized[] = [
    { what: "flute length", text: d.fluteLength },
    { what: "shank", text: d.shank },
    { what: "overall length", text: d.overall },
    ...(has.includes("cornerRadius") ? [{ what: "corner radius", text: d.cornerRadius }] : []),
    ...(has.includes("lengthStyle") && d.lengthStyle === "REACH" ? [{ what: "length below shank", text: d.lbs }] : []),
  ];
  for (const s of sizes) if (s.text.trim() && !/^0*\.?0*$/.test(s.text.trim()) && sizeIn(dia.unit, s.text) === null) return `"${s.text}" isn't a ${s.what}. Write it like 1/4" or 6mm.`;
  const whole = (t: string) => t.trim() === "" || (/^\d+$/.test(t.trim()) && Number(t) >= 1 && Number(t) <= 50);
  if (!whole(d.flutes)) return "Flutes has to be a whole number.";
  if (d.type !== "drill" && d.type !== "spot" && d.type !== "tap" && !d.flutes.trim()) return "How many flutes does it have?";
  if (has.includes("depth") && !whole(d.depth)) return "The depth rating is a whole number, like 5 for 5XD.";
  const angle = (t: string) => t.trim() === "" || (Number(t) > 0 && Number(t) <= 180);
  if (has.includes("tipAngle") && !angle(d.tipAngle)) return "The tip angle has to be from 1 to 180 degrees.";
  if (has.includes("includedAngle") && !(d.includedAngle.trim() && angle(d.includedAngle))) return "Give the included angle in degrees, like 90.";
  const radius = has.includes("cornerRadius") ? sizeIn(dia.unit, d.cornerRadius) : null;
  if (radius && radius * 2 > dia.mm + 0.001) return "The corner radius is more than half the diameter.";
  if (d.type === "endmill" && d.lengthStyle === "REACH" && !sizeIn(dia.unit, d.lbs)) return "A reach tool needs its length below the shank (LBS).";
  if (d.type === "ball" && d.lengthStyle === "REACH" && !sizeIn(dia.unit, d.lbs)) return "A reach tool needs its length below the shank (LBS).";
  return null;
}

const WORD: Record<LengthStyle, string> = { STANDARD: "", STUB: "Stub", LONG: "Long", REACH: "Reach" };

/** What the library stores for it. Null until it has a diameter. */
export function cutterShape(d: CutterDraft): CutterShape | null {
  const dia = parseSize(d.diameter);
  if (!dia) return null;
  const has = fieldsOf(d.type) as readonly string[];
  const n = (t: string) => (Number(t) > 0 ? Number(t) : null);
  const size = (t: string) => sizeIn(dia.unit, t);
  const cornerRadiusMm = d.type === "ball" ? cleanHalf(dia.mm) : has.includes("cornerRadius") ? size(d.cornerRadius) : null;
  const included = has.includes("includedAngle") ? n(d.includedAngle) : null;
  const styled = has.includes("lengthStyle");
  const lbsMm = styled && d.lengthStyle === "REACH" ? size(d.lbs) : null;
  const geometry: CutterGeometry = {
    // Fusion has another type for an end mill with a corner radius.
    fusionType: d.type === "endmill" && cornerRadiusMm ? "bull nose end mill" : CUTTER_TYPES[d.type].fusionType,
    diameterMm: dia.mm,
    flutes: n(d.flutes),
    fluteLengthMm: size(d.fluteLength),
    shoulderLengthMm: null,
    oalMm: size(d.overall),
    shankMm: size(d.shank),
    cornerRadiusMm,
    tipAngleDeg: has.includes("tipAngle") ? n(d.tipAngle) : null,
    taperAngleDeg: included === null ? null : included / 2,
    toolMaterial: null,
    grade: null,
  };
  const said = [styled && WORD[d.lengthStyle], d.type === "chamfer" && d.back && "Back", d.type === "tap" && d.thread.trim()].filter(Boolean).join(" ");
  const p = proposeCutterName({
    ...geometry,
    unit: dia.unit,
    description: said,
    lbsMm,
    xD: has.includes("depth") ? n(d.depth) : null,
    tsc: d.type === "drill" ? d.tsc : null,
    makerChecked: true,
  });
  const guessed = d.type === "drill" && !n(d.depth);
  return { unit: dia.unit, geometry, lbsMm, lengthStyle: styled ? d.lengthStyle : null, name: p.name.includes("?") || guessed || (d.type === "tap" && !d.thread.trim()) ? null : p.name };
}
const cleanHalf = (mm: number) => Math.round((mm / 2) * 1e6) / 1e6;

/** A stored size the way a person would type it. Reads back as the same size. */
export const typedSize = (mm: number | null | undefined, unit: LengthUnit): string =>
  mm ? (unit === "INCH" ? `${Number(fromMm(mm, "INCH").toFixed(5))}"` : `${Number(mm.toFixed(4))}mm`) : "";

type Stored = {
  manufacturer: string;
  partNumber: string | null;
  description: string;
  nativeUnit: LengthUnit;
  lengthStyle: LengthStyle | null;
  lbsMm: number | null;
  geometry: { [K in keyof CutterGeometry]?: CutterGeometry[K] };
  supplierName: string | null;
  supplierPartNumber: string | null;
  unitCost: string | null;
  notes: string | null;
};

/** The form for a cutter that was typed in before. A name of its own is kept; the standard one is left to follow the sizes. */
export function draftOf(c: Stored): CutterDraft {
  const draft = { ...typedIn(c), name: "" };
  return cutterShape(draft)?.name === c.description ? draft : { ...draft, name: c.description };
}

function typedIn(c: Stored): CutterDraft {
  const g = c.geometry;
  const size = (mm: number | null | undefined) => typedSize(mm, c.nativeUnit);
  const text = (n: number | null | undefined) => (n ? String(n) : "");
  const type = CUTTER_TYPE_IDS.find((t) => CUTTER_TYPES[t].fusionType === (g.fusionType === "bull nose end mill" ? "flat end mill" : g.fusionType)) ?? "endmill";
  return {
    ...BLANK_CUTTER,
    type,
    manufacturer: c.manufacturer,
    partNumber: c.partNumber ?? "",
    diameter: size(g.diameterMm),
    flutes: text(g.flutes),
    cornerRadius: type === "ball" ? "" : size(g.cornerRadiusMm),
    tipAngle: text(g.tipAngleDeg),
    includedAngle: text(g.taperAngleDeg && g.taperAngleDeg * 2),
    lengthStyle: c.lengthStyle ?? "STANDARD",
    lbs: size(c.lbsMm),
    // These are only in the name.
    depth: /(\d+)XD/.exec(c.description)?.[1] ?? "",
    tsc: /\bTSC\b/.test(c.description),
    back: /\bBack\b/.test(c.description),
    thread: type === "tap" ? c.description.replace(/ (?:Cut|Form).*$/, "") : "",
    fluteLength: size(g.fluteLengthMm),
    shank: size(g.shankMm),
    overall: size(g.oalMm),
    supplierName: c.supplierName ?? "",
    supplierPartNumber: c.supplierPartNumber ?? "",
    unitCost: c.unitCost ?? "",
    notes: c.notes ?? "",
  };
}

/** After its sizes were corrected: a tool that no longer may be rotated on the setter is never left on automatic. */
export const touchOffAfter = (now: "AUTO" | "MANUAL", before: Parameters<typeof startingTouchOff>[0], after: Parameters<typeof startingTouchOff>[0], limitMm: number): "AUTO" | "MANUAL" =>
  startingTouchOff(before, limitMm) === "AUTO" && startingTouchOff(after, limitMm) === "MANUAL" ? "MANUAL" : now;

/** Automatic up to the setter's limit, and for anything that ends in a point or a ball. */
export function startingTouchOff(g: { fusionType?: string; diameterMm?: number | null; tipAngleDeg?: number | null }, limitMm: number): "AUTO" | "MANUAL" {
  if (limitMm <= 0) return "MANUAL";
  if ((g.diameterMm ?? 0) <= limitMm) return "AUTO";
  const t = g.fusionType ?? "";
  const pointed = (t === "drill" || t === "spot drill") && !!g.tipAngleDeg && g.tipAngleDeg < 180;
  return pointed || t === "ball end mill" || t.startsWith("tap") ? "AUTO" : "MANUAL";
}
