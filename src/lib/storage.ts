// Cutter storage labels: "CT #305 · Bin 305 · Drawer 4".
// The drawer is worked out from the bin #, using the drawer ranges; until drawers
// are set up it's left out.

import { binName, isOversizeBin, isSmallBin, smallBinDrawer } from "@/lib/small-bins";

export type DrawerRange = { number: number; firstBin: number; lastBin: number };

/** The drawer's number. A small bin's own number says it. */
export function drawerForBin(bin: number, drawers: DrawerRange[]): number | null {
  if (isSmallBin(bin)) return smallBinDrawer(bin);
  return drawers.find((d) => bin >= d.firstBin && bin <= d.lastBin)?.number ?? null;
}

/** "Drawer 4", or "Oversize drawer"; null when the drawer isn't known. */
export function drawerName(bin: number, drawers: DrawerRange[]): string | null {
  if (isOversizeBin(bin)) return "Oversize drawer";
  const drawer = drawerForBin(bin, drawers);
  return drawer === null ? null : `Drawer ${drawer}`;
}

export function cutterLocationLabel(
  ct: number | null,
  bin: number | null,
  drawers: DrawerRange[],
  /** Where an oversize tool is marked as kept, until it has an O bin (ComponentItem.storageLocation). */
  oversizeLocation: string | null = null,
): string {
  const parts: string[] = [];
  if (ct !== null) parts.push(`CT #${ct}`);
  if (bin === null) {
    parts.push("no bin");
  } else {
    const drawer = drawerName(bin, drawers);
    parts.push(`Bin ${binName(bin)}`);
    if (drawer !== null) parts.push(drawer);
    else if (drawers.length > 0) parts.push("no drawer yet");
  }
  if (oversizeLocation) parts.push(`Tool in ${oversizeLocation}`);
  return parts.join(" · ");
}
