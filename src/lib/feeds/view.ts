import "server-only";
import type { FeedRow } from "@/components/feeds-card";
import type { CuttingData } from "@/generated/prisma/client";
import { parseCutterGeometry } from "@/lib/geometry";
import { cutsNothing, materialOrder, withoutFeeds } from "@/lib/materials";
import { changeText, formOf, lineText, valuesText } from "./form";
import { forPockets, isSmallPocket, pocketLine } from "./pocket";
import { capped, differences, feedsOf, valuesOfCut } from "./presets";
import { reviewOf } from "./review";
import { canSuggest, type SuggestTool } from "./suggest";
import { changesKey, fusionLink, spindleCaps, toLine } from "./store";
import { changeOf, undone, type Change, type Line } from "./sync";

const WHY = {
  "not-in-fusion": "This tool isn't in Fusion's Standard Tools, so these numbers are only here.",
  "replace-first": "Fusion has another cutter in this tool now. These are the numbers for the one it has here. Replace the cutter to get the new ones.",
  unknown: "The last reading of Fusion can't be used. Press Read Fusion again on the Fusion import page.",
  twice: "Standard Tools has this tool twice, so these numbers are only here for now. Delete one of them in Fusion, then read Fusion again.",
};

type FeedRta = { name: string; stickoutMm: { toNumber(): number }; rtaNumber: number | null; fusionGuid: string | null; stockingStatus: string; materials: string[]; cuttingData: CuttingData[]; cutter: { geometry: unknown } };

/** What the RTA's page shows under "Feeds and speeds". */
export async function feedsFor(rta: FeedRta) {
  const cutter = parseCutterGeometry(rta.cutter.geometry);
  const retired = rta.stockingStatus === "RETIRED";
  const link = retired ? null : await fusionLink(rta);
  const tool = link?.tool ?? null;
  // Fusion's own size and flutes: its feed per minute is what a program gets.
  const shape = tool ?? { type: cutter.fusionType ?? "flat end mill", diameterMm: cutter.diameterMm ?? null, flutes: cutter.flutes ?? null };
  const caps = await spindleCaps();
  const maxRpm = caps[0]?.maxRpm ?? null;
  const changes: { line: Line; change: Change }[] = [];
  const rows: FeedRow[] = rta.cuttingData
    // Deleted here, and there's nothing left to delete it from.
    .filter((r) => tool || !r.removedAt)
    .map((r) => {
      const line = toLine(r);
      const change = tool && changeOf(line, tool, maxRpm);
      if (change) changes.push({ line, change });
      const was = tool && !change ? line.followedFrom : null;
      const runs = capped(line, shape.diameterMm, maxRpm);
      const now = valuesOfCut(shape, line.presetName, runs);
      // When only the machine's fastest is in the way, going back wouldn't change anything.
      const preset = change?.kind === "change" ? tool?.presets.find((p) => p.guid === line.fusionPresetGuid) : undefined;
      const canUndo = Boolean(tool && preset && differences(now, valuesOfCut(shape, preset.name, capped(undone(line, tool, preset, maxRpm), shape.diameterMm, maxRpm))).length > 0);
      const review = reviewOf(r.notes);
      // Not from a number that's in doubt, nor from one that couldn't be saved again.
      const sound = review === null && line.material !== null && change?.kind !== "remove" && (runs === line || (line.rpm === null && line.feedPerToothMm !== null));
      const hasPocket = rta.cuttingData.some((o) => !o.removedAt && o.material === r.material && isSmallPocket(o.operation));
      const extra = { depthMm: r.depthMm?.toNumber() ?? null, widthMm: r.widthMm?.toNumber() ?? null, notes: review === null ? r.notes : null };
      const form = formOf({ ...line, ...extra }, shape.type);
      return {
        id: r.id,
        material: line.material,
        operation: r.operation,
        text: lineText({ ...line, ...extra }, shape, maxRpm),
        // Where a faster machine runs it differently. The first one is what's in the table.
        elsewhere: caps.slice(1).flatMap((c) => {
          const there = lineText({ ...line, ...extra }, shape, c.maxRpm);
          return c.maxRpm === maxRpm || runs === line ? [] : [`${c.name}: ${there.speed} (${there.surface}), ${there.feed}`];
        }),
        notes: extra.notes,
        review,
        form,
        pocket: sound && !hasPocket && forPockets(shape.type, r.operation, rta.name) ? pocketLine(form) : null,
        threadCutterMm: sound && shape.type === "thread mill" ? shape.diameterMm : null,
        pending: change && { kind: change.kind, says: change.kind === "change" ? changeText(change.fields, change.from, change.to) : [], canUndo },
        followed: was && ("isNew" in was ? { isNew: true, says: [valuesText(now)] } : { isNew: false, says: changeText(differences(was.values, now), was.values, now) }),
      };
    })
    .sort((a, b) => materialOrder(a.material, b.material));
  const notes: string[] = [];
  if (tool && cutter.flutes && tool.flutes && tool.flutes !== cutter.flutes) {
    notes.push(`Fusion has ${tool.flutes} flutes on this tool and the cutter has ${cutter.flutes}. The feeds here are worked out with Fusion's ${tool.flutes}, the way a program gets them.`);
  }
  if (link?.why) notes.push(WHY[link.why]);
  const asTool: SuggestTool = {
    ...shape,
    name: rta.name,
    fluteLengthMm: cutter.fluteLengthMm ?? null,
  };
  return { rows, changes: changes.length, changesKey: changes.length > 0 ? changesKey(changes) : null, blank: formOf(null, shape.type), suggestFor: canSuggest(asTool) ? { tool: asTool, maxRpm } : null, has: feedsOf(shape.type), missing: withoutFeeds(rta), cutsNothing: cutsNothing(rta.name), notes, readOnly: retired || (link !== null && link.why !== null && link.why !== "not-in-fusion"), version: JSON.stringify(rta.cuttingData.map((r) => [r.id, r.updatedAt])) };
}
