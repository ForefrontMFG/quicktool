import { createHash } from "node:crypto";

/**
 * RTA identity: same holder, collet, ordered
 * extensions, cutter, inserts and stickout = same RTA, unless a variant keeps
 * two apart on purpose (a rougher and a finisher on one cutter). Stickout is
 * compared to the micron so float noise from inch conversion doesn't split one
 * RTA in two.
 */
export function rtaSignature(parts: {
  holderId: string;
  colletId: string | null;
  /** Spindle → tip. */
  extensions?: { extensionId: string; stickoutMm: number }[];
  cutterId: string;
  /** The insert in each seat, when the cutter is a body. */
  inserts?: { seat: string; insertId: string }[];
  stickoutMm: number;
  variant?: string | null;
}): string {
  const inserts = [...(parts.inserts ?? [])].sort((a, b) => (a.seat < b.seat ? -1 : 1));
  const text = [
    `holder=${parts.holderId}`,
    `collet=${parts.colletId ?? ""}`,
    `ext=${(parts.extensions ?? []).map((e) => `${e.extensionId}@${e.stickoutMm.toFixed(3)}`).join(",")}`,
    `cutter=${parts.cutterId}`,
    `stickout=${parts.stickoutMm.toFixed(3)}`,
    // Only present when set, so RTAs without one keep their signature.
    ...(parts.variant ? [`variant=${parts.variant}`] : []),
    ...(inserts.length > 0 ? [`inserts=${inserts.map((i) => `${i.seat}:${i.insertId}`).join(",")}`] : []),
  ].join(";");
  return createHash("sha256").update(text).digest("hex");
}
