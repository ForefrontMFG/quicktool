import { extensionStickout } from "@/lib/extensions";
import { parseCutterGeometry } from "@/lib/geometry";
import { isProbeRta } from "@/lib/probe";

// What's printed on a tool's tag. It's kept
// uncluttered: the old tag's fields, plus EXT on a tool with an extension.

export type ToolTag = {
  rta: string;
  name: string;
  toolNumber: string;
  gaugeLength: string | null;
  holder: string;
  stickout: string;
  extension: string | null;
  specs: [label: string, value: string][];
};

type Num = { toNumber(): number };
type TagRta = {
  rtaNumber: number | null;
  name: string;
  stockingStatus: string;
  residentToolNumber: number | null;
  stickoutMm: Num;
  nominalGaugeLengthMm: Num | null;
  holder: { description: string };
  cutter: { kind: string; cuttingToolNumber: number | null; status: string; geometry: unknown; cutterOf: unknown[] };
  inserts: { insert: { cuttingToolNumber: number | null; status: string } }[];
  extensions: { stickoutMm: Num }[];
};

/** "44.45 mm", "75 mm": no zeros to read past. */
const mm = (n: number, places: number) => `${Number(n.toFixed(places))} mm`;

/** The sizes of the RTA's own tool in Fusion, when they could be looked up. */
export type OwnSizes = { diameterMm: number | null; fluteLengthMm: number | null; cornerRadiusMm: number | null };

/**
 * The tag for an RTA, or why it can't have one. Two tools with one part # share a
 * cutter here, with the first one's sizes. `own` is what Fusion has for this tool:
 * a size that differs stays off the tag, and `note` says so.
 */
export function toolTag(rta: TagRta, own: OwnSizes | null = null): { tag: ToolTag; note: string | null } | { error: string } {
  if (isProbeRta(rta)) return { error: "The probe doesn't get a tag." };
  if (rta.rtaNumber === null) return { error: "It has no RTA # yet." };
  if (rta.stockingStatus === "RETIRED") return { error: "This RTA is retired." };
  const isBody = rta.cutter.kind === "BODY";
  const cutters = isBody ? rta.inserts.map((i) => i.insert) : [rta.cutter];
  if (cutters.length === 0) return { error: "Choose its inserts first: the tag has their CT #." };

  const gone = cutters.find((c) => c.status === "RETIRED");
  if (gone) return { error: `CT #${gone.cuttingToolNumber ?? "?"} is retired, and its bin may have another cutter now. Replace the cutter first.` };

  const g = parseCutterGeometry(rta.cutter.geometry);
  const extension = extensionStickout(rta.extensions.map((e) => ({ stickoutMm: e.stickoutMm.toNumber() })));
  const specs: ToolTag["specs"] = [];
  const left: string[] = [];
  const size = (label: string, name: string, key: keyof OwnSizes, tolerance = 0.01) => {
    const shared = g[key] ?? 0;
    const inFusion = own ? (own[key] ?? 0) : shared;
    if (Math.abs(shared - inFusion) > tolerance) left.push(`${name} ${mm(inFusion, 3)} in Fusion, ${mm(shared, 3)} on its cutter's page`);
    else if (shared) specs.push([label, mm(shared, 3)]);
  };
  size("Ø ", "diameter", "diameterMm");
  if (g.flutes) specs.push(["Flutes ", String(g.flutes)]);
  size("LOC ", "LOC", "fluteLengthMm", 0.05);
  size("CR ", "corner radius", "cornerRadiusMm");
  return {
    note:
      left.length > 0
        ? `Left off the tag because they don't agree: ${left.join("; ")}. If another tool has the same part #, one of the two is probably wrong.`
        : own === null && rta.cutter.cutterOf.length > 0
          ? "Another RTA has the same cutter, and this tool isn't in Fusion's last reading, so its sizes couldn't be compared. Check them before you print."
          : null,
    tag: {
      rta: String(rta.rtaNumber),
      name: rta.name,
      toolNumber: cutters.map((c) => c.cuttingToolNumber ?? "?").join(" + "),
      // Holder plus stickout: the touched-off length changes with every build, and the tag stays.
      gaugeLength: rta.nominalGaugeLengthMm ? mm(rta.nominalGaugeLengthMm.toNumber(), 2) : null,
      holder: rta.holder.description,
      stickout: mm(rta.stickoutMm.toNumber(), 2),
      extension: extension > 0 ? mm(extension, 2) : null,
      specs,
    },
  };
}

/** What went wrong at the QL-600, in words. */
export function qlProblem(error: string | null, what: "tag" | "label" = "tag"): string {
  if (error === "off") return "The QL-600 is off or unplugged. Switch it on and print again.";
  if (error === "unknown" || error === null) return `The QL-600 didn't confirm it. Check if a ${what} came out before you print again.`;
  return `The QL-600 says: ${error}.`;
}
