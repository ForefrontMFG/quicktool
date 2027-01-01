import type { Prisma } from "@/generated/prisma/client";

// What was made in the app and isn't in Fusion yet. It's
// recognised by what it has no trace of: a Fusion tool or holder. Pure.

const APP_HOLDER = "app-holder:";
export const appHolderKey = (id: string) => `${APP_HOLDER}${id}`;
export const isAppHolderKey = (key: string | null): key is string => key?.startsWith(APP_HOLDER) ?? false;

/** Every cutter that came from Fusion has the guids it came from; one made here has an empty list. */
export function isAppCutter(item: { kind: string; importKey: string | null; geometry: unknown }): boolean {
  const guids = (item.geometry as { fusionGuids?: unknown } | null)?.fusionGuids;
  return (item.kind === "CUTTER" || item.kind === "BODY") && item.importKey !== null && Array.isArray(guids) && guids.length === 0;
}

/** A job tool that was kept was never meant for Standard Tools: it has the job's name. */
export const waitingWhere = {
  fusionGuid: null,
  formerFusionGuid: null,
  fusionToolNumber: null,
  jobLabel: null,
  rtaNumber: { not: null },
  stockingStatus: { in: ["PREBUILT", "BUILD_ON_DEMAND"] },
} satisfies Prisma.RtaDefinitionWhereInput;

export const isWaiting = (r: {
  fusionGuid: string | null;
  formerFusionGuid: string | null;
  fusionToolNumber: number | null;
  jobLabel: string | null;
  rtaNumber: number | null;
  stockingStatus: string;
}): boolean =>
  r.fusionGuid === null &&
  r.formerFusionGuid === null &&
  r.fusionToolNumber === null &&
  r.jobLabel === null &&
  r.rtaNumber !== null &&
  (r.stockingStatus === "PREBUILT" || r.stockingStatus === "BUILD_ON_DEMAND");

/** An RTA that was made by mistake: its parts don't count as an RTA any more, so they can be made again. */
const WITHDRAWN = "withdrawn:";
export const withdrawnSignature = (id: string) => `${WITHDRAWN}${id}`;
export const isWithdrawn = (signature: string): boolean => signature.startsWith(WITHDRAWN);
export const notWithdrawn = { NOT: { signature: { startsWith: WITHDRAWN } } } satisfies Prisma.RtaDefinitionWhereInput;
