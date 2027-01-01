import { fromMm, type LengthUnit } from "@/lib/units";

// DRAFT standard cutter names, not yet applied to
// the library. Shape: diameter · flute count · length style · end style,
// e.g. `1/4" 5FL Long R.015`. Standard length is left off;
// radius as `R.015`, a sharp corner as `SH`; fractions for inch diameters; reach
// tools carry their length below shank (`LBS .75`), always the maker's l3 /
// neck length, never l4 to the shank (the shanks are modelled to match);
// chamfer angles are
// included angles. Length style can't be read reliably from Fusion's geometry
// (reach tools are modelled with neck = flute length), so it's an attribute:
// inferred from the old description for now, then owned by the library.

export type LengthStyle = "STUB" | "STANDARD" | "LONG" | "REACH";

export type NamingInput = {
  fusionType: string;
  unit: LengthUnit;
  diameterMm: number | null;
  flutes: number | null;
  cornerRadiusMm: number | null;
  /** Spot/drill point angle (Fusion SIG). */
  tipAngleDeg: number | null;
  /** Fusion's taper (half) angle for chamfer/dovetail mills. */
  taperAngleDeg: number | null;
  fluteLengthMm: number | null;
  /** Length below shank for reach tools; not in Fusion's geometry, so entered by hand. */
  lbsMm?: number | null;
  /** Drills: the maker's stated depth rating (5 for 5XD) and coolant-through. */
  xD?: number | null;
  tsc?: boolean | null;
  /** Corner-chamfer end mills: the maker's chamfer size. */
  cornerChamferMm?: number | null;
  /** Drills: the maker's usable length (Haas "[LU] Usable Length"). */
  usableLengthMm?: number | null;
  /** The maker's size designation for number/letter drills ("#29"); replaces the diameter. */
  sizeLabel?: string | null;
  /** Size and unit checked against the maker's data; skips the inch-in-mm hint. */
  makerChecked?: boolean;
  /** The current name, used only for what geometry can't tell (reach, thread size, TSC). */
  description: string;
};

export type ProposedName = { name: string; lengthStyle: LengthStyle | null; doubts: string[] };

const LENGTH_WORD: Record<Exclude<LengthStyle, "REACH">, string> = { STUB: "Stub", STANDARD: "", LONG: "Long" };

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** 6.35 mm INCH → `1/4"`; 2.921 mm → `.115"`; 1.5875 → `1/16"`. MM → `6MM`, `5.8MM`. */
export function diameterLabel(mm: number, unit: LengthUnit): string {
  if (unit === "MM") return `${Number(mm.toFixed(3))}MM`;
  const inch = fromMm(mm, "INCH");
  const whole = Math.floor(inch + 1e-9);
  const n64 = Math.round((inch - whole) * 64);
  if (Math.abs(inch - (whole + n64 / 64)) <= 0.0006) {
    if (n64 === 0) return `${whole}"`;
    const g = gcd(n64, 64);
    const frac = `${n64 / g}/${64 / g}`;
    return whole > 0 ? `${whole}-${frac}"` : `${frac}"`;
  }
  return `${inch.toFixed(3).replace(/^0/, "")}"`;
}

/** Corner radius in the cutter's unit: `R.015` (inch) / `R0.3` (mm). */
export function radiusLabel(mm: number, unit: LengthUnit): string {
  if (unit === "MM") return `R${Number(mm.toFixed(2))}`;
  return `R${Number(fromMm(mm, "INCH").toFixed(3)).toString().replace(/^0/, "")}`;
}

/** A drill's usable length in its own unit: `LU 35` (mm) / `LU .551` (inch). */
export function usableLengthLabel(mm: number, unit: LengthUnit): string {
  if (unit === "MM") return `LU ${Number(mm.toFixed(2))}`;
  return `LU ${Number(fromMm(mm, "INCH").toFixed(3)).toString().replace(/^0/, "")}`;
}

/** Reach length in the cutter's unit: `LBS .75` (inch) / `LBS 20` (mm); `LBS ?` until entered. */
export function lbsLabel(mm: number | null | undefined, unit: LengthUnit): string {
  if (!mm) return "LBS ?";
  if (unit === "MM") return `LBS ${Number(mm.toFixed(1))}`;
  return `LBS ${Number(fromMm(mm, "INCH").toFixed(3)).toString().replace(/^0/, "")}`;
}

/** Corner chamfer in the cutter's unit: `C.004` (inch) / `C0.1` (mm), like `R.015`. */
export function chamferLabel(mm: number, unit: LengthUnit): string {
  if (unit === "MM") return `C${Number(mm.toFixed(2))}`;
  return `C${Number(fromMm(mm, "INCH").toFixed(3)).toString().replace(/^0/, "")}`;
}

export function inferLengthStyle(description: string): LengthStyle {
  const d = description.toLowerCase();
  if (/\breach\b/.test(d)) return "REACH";
  if (/\blong\b/.test(d)) return "LONG";
  if (/\b(stub|short)\b/.test(d)) return "STUB";
  return "STANDARD";
}

/**
 * Depth rating: the maker's (data/naming-specs.json), else the old name's
 * "5XD", else an estimate. Fusion's flute length is the maker's usable
 * length (the modelling convention), about 1.2–1.4 × the rating
 * (Haas 10-1415: 5 mm, 35 mm usable, 5XD), so the estimate divides by 1.3
 * before rounding to a series.
 */
function drillDepth(input: NamingInput, doubts: string[]): string | null {
  if (input.xD) return `${input.xD}XD`;
  const m = /(\d+)\s*XD/i.exec(input.description);
  if (m) return `${m[1]}XD`;
  if (!input.diameterMm || !input.fluteLengthMm) return null;
  doubts.push("xD estimated from flute length; add the maker's rating");
  const r = input.fluteLengthMm / input.diameterMm / 1.3;
  const series = [3, 5, 8, 10, 12, 15, 20];
  return `${series.reduce((best, s) => (Math.abs(s - r) < Math.abs(best - r) ? s : best))}XD`;
}

function statedSizeMismatch(input: NamingInput, dia: string): string | null {
  const m = /^\s*(\d+\/\d+|\d*\.\d+|\d+)\s*"?/.exec(input.description);
  if (!m || input.unit !== "INCH" || /MM/i.test(input.description.split(" ")[0])) return null;
  const [num, den] = m[1].includes("/") ? m[1].split("/").map(Number) : [Number(m[1]), 1];
  const stated = num / den;
  const actual = fromMm(input.diameterMm ?? 0, "INCH");
  return Math.abs(stated - actual) > 0.002 ? `old name says ${m[1]}" but Ø is ${dia}` : null;
}

/** A tool Fusion keeps in mm whose Ø is really a fractional-inch size (7.9375 mm = 5/16"). */
export function metricButInch(input: Pick<NamingInput, "unit" | "diameterMm">): string | null {
  if (input.unit !== "MM" || !input.diameterMm) return null;
  const mm = input.diameterMm;
  // A round metric size (to 0.05 mm) is taken as metric.
  if (Math.abs(mm * 20 - Math.round(mm * 20)) < 1e-6) return null;
  const label = diameterLabel(mm, "INCH");
  return label.includes("/") ? label : null;
}

export function proposeCutterName(input: NamingInput): ProposedName {
  const doubts: string[] = [];
  const t = input.fusionType;
  const dia = input.sizeLabel ?? (input.diameterMm ? diameterLabel(input.diameterMm, input.unit) : "?");
  const fl = input.flutes ? `${input.flutes}FL` : null;
  // Taps, thread mills and tap drills lead with a thread size, not a diameter.
  const threadFirst = t.startsWith("tap") || t === "thread mill" || /tap drill/i.test(input.description);
  const mismatch = threadFirst ? null : statedSizeMismatch(input, dia);
  if (mismatch) doubts.push(mismatch);
  const inchSize = input.makerChecked ? null : metricButInch(input);
  if (inchSize) doubts.push(`Fusion has it in mm but it's a ${inchSize} inch size; make its native unit inch?`);
  const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" ");

  // A face mill on an arbor named by its length below the CAT40 flange reads
  // like a reach end mill.
  const asEndMill = t === "face mill" && !!input.lbsMm;
  // Corner-chamfer end mills are built in Fusion as chamfer mills (Fusion has
  // no corner chamfer on end mills); the maker's chamfer
  // size marks them.
  const cornerChamfer = t === "chamfer mill" && !!input.cornerChamferMm;
  if (t === "flat end mill" || t === "bull nose end mill" || t === "ball end mill" || asEndMill || cornerChamfer) {
    const lengthStyle = input.lbsMm ? "REACH" : inferLengthStyle(input.description);
    if (lengthStyle === "REACH" && !input.lbsMm) doubts.push("LBS (reach length) isn't in Fusion's geometry; enter it");
    const unmodelledChamfer = !cornerChamfer && /chamfer|cc\b/i.test(input.description);
    const end =
      t === "ball end mill"
        ? "Ball"
        : cornerChamfer
          ? chamferLabel(input.cornerChamferMm!, input.unit)
          : input.cornerRadiusMm && input.cornerRadiusMm > 0
          ? radiusLabel(input.cornerRadiusMm, input.unit)
          : t === "flat end mill" && !unmodelledChamfer
            ? "SH"
            : null;
    if (unmodelledChamfer) doubts.push("corner chamfer isn't modelled in Fusion; set it by hand");
    const length = lengthStyle === "REACH" ? lbsLabel(input.lbsMm, input.unit) : LENGTH_WORD[lengthStyle];
    return { name: join(dia, fl, length, end), lengthStyle, doubts };
  }
  if (t === "drill") {
    const tsc = (input.tsc ?? /\bTS[CX]\b/i.test(input.description)) ? "TSC" : null;
    const kind = /flat bottom/i.test(input.description)
      ? "Flat Bottom Drill"
      : /insert|880/i.test(input.description)
        ? "Insert Drill"
        : "Drill";
    // Usable length only from the maker's data, never estimated.
    const lu = input.usableLengthMm;
    const depth = drillDepth(input, doubts);
    return { name: join(dia, depth, lu ? usableLengthLabel(lu, input.unit) : null, tsc, kind), lengthStyle: null, doubts };
  }
  if (t === "spot drill") {
    return { name: join(dia, input.tipAngleDeg ? `${input.tipAngleDeg}°` : null, "Spot"), lengthStyle: null, doubts };
  }
  if (t === "chamfer mill" || t === "dovetail mill") {
    const included = input.taperAngleDeg ? `${input.taperAngleDeg * 2}°` : null;
    const word = /back/i.test(input.description) ? "Back Chamfer" : t === "dovetail mill" ? "Dovetail" : "Chamfer";
    if (/finisher|rougher/i.test(input.description)) doubts.push(`Fusion types this ${t}; the old name says end mill`);
    return { name: join(dia, included, fl, word), lengthStyle: null, doubts };
  }
  if (t.startsWith("tap")) {
    const thread = /^\s*(M[\d.]+x[\d.]+|#?\d+-\d+|\d+\/\d+-\d+)/i.exec(input.description)?.[1];
    if (!thread) doubts.push("thread size isn't in Fusion's geometry");
    const form = /form/i.test(input.description) ? "Form" : "Cut";
    const flute = /\bSF\b/.test(input.description) ? "SF" : /\bSP\b/.test(input.description) ? "SP" : null;
    const limit = /\b(G?H\d+)\b/i.exec(input.description)?.[1]?.toUpperCase() ?? null;
    return { name: join(thread ?? dia, limit, form, flute, "Tap"), lengthStyle: null, doubts };
  }
  if (t === "thread mill") {
    // Single-point thread mills cut many threads, so no pitch in the name.
    return { name: join(dia, fl, "Thread Mill"), lengthStyle: null, doubts };
  }
  const word: Record<string, string> = {
    "face mill": "Face Mill",
    "lollipop mill": "Lollipop",
    "slot mill": "Slitting Saw",
    probe: "Probe",
  };
  return { name: join(dia, t === "probe" ? null : fl, word[t] ?? t), lengthStyle: null, doubts };
}

// RTA names, option B: cutter name + the RTA's purpose.
// Holder and stickout are their own fields; the RTA # is the identity, so
// two RTAs may share a name.

/**
 * Starting purpose for an imported RTA, from the Standard Tools folder it came
 * from ("Ferrous/Ferrous Roughers" → "F Rough"; F / NF, Rough / Finish / Face) or, for tap drills, the
 * thread it drills for ("M6x1"). Null when the folder says nothing about use.
 */
export function inferPurpose(library: string, description: string): string | null {
  const tapDrill = /^\s*(M[\d.]+x[\d.]+|#?\d+-\d+|\d+\/\d+-\d+)\b.*tap drill/i.exec(description);
  if (tapDrill) return tapDrill[1];
  // Engraving tools say so.
  if (/^engraving$/i.test(library)) return "Engraving";
  const material = /^Non-Ferrous\//i.test(library) ? "NF" : /^Ferrous\//i.test(library) ? "F" : null;
  if (!material) return null;
  const job = /Roughers$/i.test(library)
    ? "Rough"
    : /Finishers$/i.test(library)
      ? "Finish"
      : /Facing$/i.test(library)
        ? "Face"
        : null;
  return [material, job].filter(Boolean).join(" ");
}

export function rtaName(cutterName: string, purpose: string | null): string {
  return purpose ? `${cutterName} ${purpose}` : cutterName;
}
