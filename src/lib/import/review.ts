import { createHash } from "node:crypto";
import type { FusionTool } from "@/lib/fusion/snapshot";
import type { ReviewItem, ReviewOption, ReviewTool } from "@/lib/import/types";

// Small helpers shared by the planner's review-item builders.

export function reviewTool(t: FusionTool): ReviewTool {
  return { guid: t.guid, toolNumber: t.toolNumber, description: t.description };
}

/** The saved choice for a review item, if it's still one of its options. */
export function chosen(
  resolutions: Record<string, string>,
  key: string,
  options: ReviewOption[],
): string | null {
  const c = resolutions[key];
  return c !== undefined && options.some((o) => o.id === c) ? c : null;
}

/** Options + state for a warning that only needs acknowledging. */
export function ack(
  resolutions: Record<string, string>,
  key: string,
): Pick<ReviewItem, "options" | "suggested" | "resolution"> {
  const options = [{ id: "ack", label: "Noted" }];
  return { options, suggested: "ack", resolution: chosen(resolutions, key, options) };
}

/** Short stable id for a set of strings (order-independent). */
export function shortHash(parts: string[]): string {
  return createHash("sha256").update([...parts].sort().join("\n")).digest("hex").slice(0, 12);
}

/**
 * Does this resolved review item leave the given tool out? "skip" leaves
 * every tool it names out; "keep:<guid>" keeps one and leaves the rest out.
 */
export function leavesOut(item: ReviewItem, toolGuid: string): boolean {
  const r = item.resolution;
  if (r === "skip") return true;
  if (r?.startsWith("keep:")) return r !== `keep:${toolGuid}`;
  return false;
}
