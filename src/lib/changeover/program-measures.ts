import type { DocumentTool } from "@/lib/changeover/types";

// Which tools the shop's programs measure themselves at the start, so they only have to be
// loaded. Off unless programMeasuresUpToMm is set (docs/haas.md): then your post has to follow
// the same rule, so change both together. It goes by the document's tool, like a post, not by
// the touch-off set on the RTA.
//
// Up to the limit, anything. Over it: pointed drills, balls and taps, and
// tools whose tip or bottom flat is under it. Anything it doesn't know is touched off by hand.

/** How every note starts that says the right tool is in the changer already; the panel, the page and the label go by it. */
export const IN_MACHINE = "It's in the machine";
export const saysInMachine = (note: string): boolean => note.startsWith(IN_MACHINE);
/** Only has to be measured. */
export const IN_AND_MEASURED = "It's in the machine: the program measures it.";
/** One the program won't measure, with a length that may not be its own. */
export const IN_TOUCH_OFF = "It's in the machine: touch it off, the program won't measure it.";
/** One the program doesn't measure: it has its length, but it was released by hand since it was touched off. */
export const IN_BY_HAND = "It's in the machine, but it may have been released by hand since it was touched off, and the program stops for it.";

export function programMeasures(tool: Pick<DocumentTool, "geometry" | "unit" | "source">, limitMm: number): boolean {
  const { fusionType: type, diameterMm, tipAngleDeg, cornerRadiusMm } = tool.geometry;
  if (limitMm <= 0 || diameterMm === null || diameterMm <= 0) return false;
  if (diameterMm <= limitMm + 0.0001) return true;
  switch (type) {
    case "drill":
    case "center drill":
    case "spot drill":
      return tipAngleDeg !== null && tipAngleDeg > 0 && tipAngleDeg < 179.9;
    case "tap right hand":
    case "tap left hand":
    case "ball end mill":
      return true;
    case "chamfer mill":
    case "counter sink": {
      const tip = tipDiameterMm(tool);
      return tip !== null && tip < limitMm;
    }
    case "bull nose end mill":
      return cornerRadiusMm !== null && diameterMm - 2 * cornerRadiusMm < limitMm;
    default:
      return false;
  }
}

/** Only in Fusion's own copy of the tool, in the tool's unit. */
function tipDiameterMm({ source, unit }: Pick<DocumentTool, "unit" | "source">): number | null {
  const tip = (source as { geometry?: Record<string, unknown> } | undefined)?.geometry?.["tip-diameter"];
  return typeof tip === "number" ? tip * (unit === "INCH" ? 25.4 : 1) : null;
}
