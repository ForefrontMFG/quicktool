import { formatMm } from "@/lib/units";

// Extensions on an RTA. `stickoutMm` on the RTA runs from
// the holder's nose to the tip, the way Fusion has it, so matching and lengths
// don't depend on whether the extension is recorded. The extension's own stickout
// splits that in two: how far it sticks out of the holder, and the cutter out of it.

export type ExtensionUse = { description: string; stickoutMm: number };

/** How far the extensions stick out of the holder together; 0 without any. */
export const extensionStickout = (exts: { stickoutMm: number }[]): number => Math.round(exts.reduce((sum, e) => sum + e.stickoutMm, 0) * 1e4) / 1e4;

/** The flag on a tool: "EXT 60 mm". Null without an extension. */
export function extensionLabel(exts: { stickoutMm: number }[]): string | null {
  if (exts.length === 0) return null;
  return `EXT ${formatMm(extensionStickout(exts), 2).replace(/\.?0+ mm$/, " mm")}`;
}
