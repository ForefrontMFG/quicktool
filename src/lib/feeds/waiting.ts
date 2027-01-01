import "server-only";
import { changeText, valuesText } from "./form";
import { feedsOf } from "./presets";
import { reviewOf } from "./review";
import { changesKey, feedsOverview, unlinkedRtas, type PendingChange, type Unlinked } from "./store";
import { STARTING_POINT } from "./suggest";

// Everything Fusion doesn't have yet, library by library, for the page that sends it all.

export type WaitingLine = { id: string; name: string; kind: PendingChange["change"]["kind"]; says: string[]; cuts: boolean; doubt: string | null };
export type WaitingTool = { rtaId: string; rtaNumber: number | null; name: string; lines: WaitingLine[] };
export type WaitingLibrary = { url: string; name: string; key: string; count: number; tools: WaitingTool[] };
/** `starting`: how many are numbers nobody has cut with. `leftOut`: tools whose feeds can't go to Fusion. */
export type Waiting = { libraries: WaitingLibrary[]; key: string; count: number; tools: number; starting: number; leftOut: Unlinked[] };

/** Changes how it cuts, not only a name or how an end mill plunges (they never plunge into material). */
export const cutsDifferently = ({ change, tool }: Pick<PendingChange, "change" | "tool">): boolean =>
  change.kind === "change" && change.fields.some((f) => f !== "name" && f !== "retract" && (f !== "plunge" || feedsOf(tool.type).plunge === "rev"));

const starts = (c: PendingChange) => c.change.kind !== "remove" && (c.notes?.startsWith(STARTING_POINT.replace(/\.$/, "")) ?? false);
/** What its note says about numbers that aren't sure; Fusion doesn't get the note. */
const doubtOf = (c: PendingChange): string | null => {
  const review = reviewOf(c.notes);
  return review !== null ? `Review: ${review}` : starts(c) ? c.notes : null;
};

const lineOf = (c: PendingChange): WaitingLine => ({
  id: c.line.id,
  name: c.line.presetName,
  kind: c.change.kind,
  says: c.change.kind === "change" ? changeText(c.change.fields, c.change.from, c.change.to) : [valuesText(c.change.kind === "add" ? c.change.to : c.change.from)],
  cuts: cutsDifferently(c),
  doubt: doubtOf(c),
});

export function waitingIn(pending: PendingChange[], leftOut: Unlinked[] = []): Waiting {
  const byUrl = Map.groupBy(pending, (c) => c.tool.url);
  const libraries = [...byUrl].map(([url, changes]) => ({
    url,
    name: changes[0].tool.library,
    key: changesKey(changes),
    count: changes.length,
    tools: [...Map.groupBy(changes, (c) => c.rtaId)].map(([rtaId, own]) => ({ rtaId, rtaNumber: own[0].rtaNumber, name: own[0].rtaName, lines: own.map(lineOf) })),
  }));
  return { libraries: libraries.sort((a, b) => a.name.localeCompare(b.name)), key: changesKey(pending), count: pending.length, tools: new Set(pending.map((c) => c.rtaId)).size, starting: pending.filter(starts).length, leftOut };
}

export const waitingForFusion = async (): Promise<Waiting> => waitingIn((await feedsOverview()).pending, await unlinkedRtas());
