/**
 * The slot a prebuilt RTA lives in. Stored
 * on the RTA, not derived from its RTA #: a replacement gets a new RTA # and
 * takes over the old one's slot.
 */
export function residentSlotNumber(rta: { residentToolNumber: number | null; stockingStatus: string }): number | null {
  return rta.stockingStatus === "PREBUILT" ? rta.residentToolNumber : null;
}
