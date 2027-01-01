import type { LineMaterial } from "@/lib/materials";

// What a preset is called in Fusion, and the material and operation that says
// ("NF Roughing", "Finishing F", "Face Finishing", "Default preset").

const SHORT: Record<LineMaterial, string> = { "Non-Ferrous": "NF", Ferrous: "F", "Low Carbon": "F Low Carbon", "Pre-Hard": "F Pre-Hard", Stainless: "SS" };

// In this order: "Non-Ferrous" has "Ferrous" in it, and "Stainless Steel" has "Steel".
// F, NF and SS only in capitals.
const WORDS: [RegExp, LineMaterial][] = [
  [/\b(F |Ferrous )?Low Carbon( Steel)?\b/i, "Low Carbon"],
  [/\b(F |Ferrous )?Pre-?Hard\b/i, "Pre-Hard"],
  [/\bNon-Ferrous\b/i, "Non-Ferrous"],
  [/\bNF\b/, "Non-Ferrous"],
  [/\bFerrous\b/i, "Ferrous"],
  [/\bStainless(\/Ti| Steel)?\b/i, "Stainless"],
  [/\bSS\b/, "Stainless"],
  [/\bAluminum\b/i, "Non-Ferrous"],
  [/\bSteel\b/i, "Ferrous"],
  [/\bF\b/, "Ferrous"],
];

/** The material and operation in a preset's name. The library's folder says the material when the name doesn't. */
export function readPresetName(name: string, library: string): { material: LineMaterial | null; operation: string | null } {
  let rest = name;
  let material: LineMaterial | null = null;
  for (const [word, is] of WORDS) {
    if (!word.test(rest)) continue;
    material = is;
    rest = rest.replace(word, " ");
    break;
  }
  // Titanium is in none of the groups, whatever folder it's in.
  if (material === null && !/\bTitanium\b/i.test(name)) {
    const folder = library.split("/").find((f) => /^(Non-)?Ferrous\b/i.test(f));
    if (folder) material = /^Non-/i.test(folder) ? "Non-Ferrous" : "Ferrous";
  }
  const operation = rest.replace(/\s+/g, " ").replace(/^[\s\-–:,]+|[\s\-–:,]+$/g, "");
  return { material, operation: operation === "" || /^default preset$/i.test(operation) ? null : operation };
}

/** What a line's preset is called once it's been changed here: "NF Roughing", "SS". */
export function presetNameFor(material: LineMaterial | null, operation: string | null): string {
  return [material && SHORT[material], operation].filter(Boolean).join(" ") || "Default preset";
}
