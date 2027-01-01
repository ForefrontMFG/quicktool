// The material groups: what an RTA
// is for. A line of feeds and speeds is for one of them, or for one kind of steel.

export const MATERIALS = ["Non-Ferrous", "Ferrous", "Stainless"] as const;
export type Material = (typeof MATERIALS)[number];

/** What a line can be for, in the order they're shown. "Ferrous" is any steel; the two after it are for tools whose speeds are too far apart to share. */
export const LINE_MATERIALS = ["Non-Ferrous", "Ferrous", "Low Carbon", "Pre-Hard", "Stainless"] as const;
export type LineMaterial = (typeof LINE_MATERIALS)[number];

/** The group a line's material is in. */
const groupOf = (m: string | null): string | null => (m === "Low Carbon" || m === "Pre-Hard" ? "Ferrous" : m);

/** With its group, for a heading or a list: "Ferrous: Pre-Hard". */
export const lineMaterialLabel = (m: LineMaterial): string => (groupOf(m) === m ? m : `${groupOf(m)}: ${m}`);

/** The Chip Fan blows off the table: no material, so nobody is asked for one. By its name, like its import. */
export const cutsNothing = (rtaName: string): boolean => /^chip fan$/i.test(rtaName.trim());

/** In the order they're always shown, each once. */
export const inOrder = (list: (string | null)[]): Material[] => MATERIALS.filter((m) => list.includes(m));

/** What an RTA is for: what was ticked, and whatever it has feeds and speeds for. */
export const materialsOf = (rta: { materials: string[]; cuttingData: { material: string | null; removedAt: Date | null }[] }): Material[] =>
  inOrder([...rta.materials, ...rta.cuttingData.filter((l) => !l.removedAt).map((l) => groupOf(l.material))]);

/** The ones it has no feeds and speeds for yet. */
export const withoutFeeds = (rta: Parameters<typeof materialsOf>[0]): Material[] =>
  materialsOf(rta).filter((m) => !rta.cuttingData.some((l) => !l.removedAt && groupOf(l.material) === m));

/** Not set yet first, then in the order they're always shown. */
export const materialOrder = (a: string | null, b: string | null): number => rank(a) - rank(b);
const rank = (m: string | null) => LINE_MATERIALS.findIndex((x) => x === m);

/**
 * "NF Rough" and "F" say it, as an imported RTA's name does; a tap drill's thread doesn't.
 * Every tool for steel does stainless too, at a lower surface speed.
 */
export const materialsInPurpose = (purpose: string | null): Material[] => (/^NF\b/.test(purpose ?? "") ? ["Non-Ferrous"] : /^F\b/.test(purpose ?? "") ? ["Ferrous", "Stainless"] : []);

/** What a new RTA starts with. Almost every drill is for all three, unlike the end mills; the few that aren't are unticked in Edit. */
export function startingMaterials(purpose: string | null, fusionType: string | undefined): Material[] {
  const said = materialsInPurpose(purpose);
  return said.length === 0 && fusionType === "drill" ? [...MATERIALS] : said;
}
