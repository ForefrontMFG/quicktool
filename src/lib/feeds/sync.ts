import type { LineMaterial } from "@/lib/materials";
import { readPresetName } from "./names";
import { capped, cutFromPreset, differences, near, valuesOfCut, valuesOfPreset, type Cut, type PresetTool, type PresetValues, type RawPreset } from "./presets";

// Which lines change when Fusion has been read again. Pure, so the rules can be tested.

type Shape = Pick<PresetTool, "type" | "diameterMm" | "flutes">;

type Speed = Pick<Cut, "rpm" | "surfaceMPerMin">;
/**
 * A preset as Fusion had it, with the size its feeds were worked out from. `speed` is how the
 * line gave the rpm that's in Fusion: Fusion only has the rpm, not the m/min it came from.
 */
export type Seen = PresetValues & { diameterMm: number | null; flutes: number | null; speed?: Speed };
/** A line as it was before it followed Fusion. */
export type Before = Cut & { material: LineMaterial | null; operation: string | null; presetName: string; values: PresetValues };
/** What Fusion did to a line that nobody has seen yet: changed it, or had a preset that the app didn't. */
export type Followed = Before | { isNew: true };

/** A line as it's kept. */
export type Line = Cut & {
  id: string;
  position: number;
  material: LineMaterial | null;
  operation: string | null;
  presetName: string;
  fusionPresetGuid: string | null;
  fusionSeen: Seen | null;
  followedFrom: Followed | null;
  removed: boolean;
};

export type NewLine = Omit<Line, "id" | "removed">;
export type LineUpdate = { id: string; data: Partial<Omit<Line, "id" | "removed">> };

/** What sending a line would do in Fusion; null when Fusion has it already. */
export type Change =
  | { kind: "add"; to: PresetValues }
  | { kind: "change"; from: PresetValues; to: PresetValues; fields: (keyof PresetValues)[] }
  | { kind: "remove"; from: PresetValues };

/** What Fusion should have for a line: its numbers, at most as fast as the machine may turn. */
const wanted = (line: Line, tool: Shape, maxRpm: number | null) => valuesOfCut(tool, line.presetName, capped(line, tool.diameterMm, maxRpm));

export function changeOf(line: Line, tool: Shape, maxRpm: number | null): Change | null {
  const to = wanted(line, tool, maxRpm);
  if (line.fusionPresetGuid === null || line.fusionSeen === null) return line.removed ? null : { kind: "add", to };
  if (line.removed) return { kind: "remove", from: line.fusionSeen };
  const fields = differences(line.fusionSeen, to);
  return fields.length > 0 ? { kind: "change", from: line.fusionSeen, to, fields } : null;
}

export const seenOf = (tool: PresetTool, index: number): Seen => ({ ...valuesOfPreset(tool, tool.presets[index]), diameterMm: tool.diameterMm, flutes: tool.flutes });

const cutOf = (l: Cut): Cut => ({
  rpm: l.rpm,
  surfaceMPerMin: l.surfaceMPerMin,
  feedPerToothMm: l.feedPerToothMm,
  feedMmPerMin: l.feedMmPerMin,
  plungePerRevMm: l.plungePerRevMm,
  plungeMmPerMin: l.plungeMmPerMin,
  rampMmPerMin: l.rampMmPerMin,
  retractMmPerMin: l.retractMmPerMin,
  coolant: l.coolant,
});

const speedOf = (l: Speed): Speed => ({ rpm: l.rpm, surfaceMPerMin: l.surfaceMPerMin });

/**
 * A preset's numbers for a line that takes them over. Fusion only has an rpm. While that's one the
 * line's own speed comes to (at the machine's fastest or without it, on this size or the one it had),
 * the line keeps how it gave it; and when it's still the rpm Fusion had, it's the speed from then.
 */
export function cutFor(line: Line, tool: PresetTool, p: RawPreset, maxRpm: number | null): Cut {
  const cut = cutFromPreset(tool, p);
  const { rpm } = valuesOfPreset(tool, p);
  const seen = line.fusionSeen;
  const comesTo = (diameterMm: number | null, cap: number | null) => near(valuesOfCut({ ...tool, diameterMm }, "", capped(line, diameterMm, cap)).rpm, rpm);
  if (comesTo(tool.diameterMm, maxRpm) || comesTo(tool.diameterMm, null)) return { ...cut, ...speedOf(line) };
  if (seen?.speed && near(seen.rpm, rpm)) return { ...cut, ...seen.speed };
  return seen && comesTo(seen.diameterMm, maxRpm) ? { ...cut, ...speedOf(line) } : cut;
}

/** "Take back": what Fusion has, with the speed the line had then, whatever was typed since. */
export function undone(line: Line, tool: PresetTool, p: RawPreset, maxRpm: number | null): Cut {
  const seen = line.fusionSeen;
  return seen?.speed && near(seen.rpm, valuesOfPreset(tool, p).rpm) ? { ...cutFromPreset(tool, p), ...seen.speed } : cutFor(line, tool, p, maxRpm);
}

/**
 * Before a line or the machine's fastest changes: how the line gave the rpm that's in Fusion, to go
 * back to. Not once it has a change waiting: then it's already remembered from before that one.
 */
export function remembered(line: Line, tool: Shape, maxRpm: number | null): Seen | null {
  const seen = line.fusionSeen;
  if (!seen || !near(wanted(line, tool, maxRpm).rpm, seen.rpm)) return seen;
  return seen.speed && changeOf(line, tool, maxRpm) !== null ? seen : { ...seen, speed: speedOf(line) };
}

/** A line for a preset that only Fusion has so far. */
export function lineFromPreset(tool: PresetTool, index: number): NewLine {
  const p = tool.presets[index];
  return {
    ...cutFromPreset(tool, p),
    ...readPresetName(p.name, tool.library),
    position: index,
    presetName: p.name,
    fusionPresetGuid: p.guid,
    fusionSeen: seenOf(tool, index),
    followedFrom: null,
  };
}

/** Whether the line was changed here since Fusion was read. By the size the tool had then: correcting that in Fusion isn't a change here. */
function changedHere(line: Line, type: string, maxRpm: number | null): boolean {
  const seen = line.fusionSeen;
  if (line.removed || seen === null) return true;
  // The machine's fastest may have changed since: that isn't a change to the line.
  const same = seen.speed && seen.speed.rpm === line.rpm && seen.speed.surfaceMPerMin === line.surfaceMPerMin;
  const as = same ? { ...line, rpm: seen.rpm, surfaceMPerMin: null } : line;
  return differences(seen, wanted(as, { type, diameterMm: seen.diameterMm, flutes: seen.flutes }, same ? null : maxRpm)).length > 0;
}

/**
 * Brings an RTA's lines in step with its presets in Fusion. The app is the
 * master: a line with a change that hasn't been sent keeps it. One without
 * follows a change made in Fusion, and remembers what it was until you have
 * seen it: the change may be Fusion's window undoing a send.
 */
export function syncLines(lines: Line[], tool: PresetTool, maxRpm: number | null): { create: NewLine[]; update: LineUpdate[]; remove: string[] } {
  const create: NewLine[] = [];
  const update: LineUpdate[] = [];
  const left = new Map(lines.map((l) => [l.id, l]));
  const inFusion = new Set(tool.presets.map((p) => p.guid));
  const lost = lines.filter((l) => l.fusionPresetGuid === null || !inFusion.has(l.fusionPresetGuid));
  // By guid; then by name, for a preset whose guid was never kept, or a tool that was added
  // to Fusion again and got new guids. A deleted line only counts in that last case.
  const match = (index: number): Line | undefined => {
    const p = tool.presets[index];
    const byGuid = lines.find((l) => l.fusionPresetGuid === p.guid);
    if (byGuid) return byGuid;
    if (tool.presets.filter((q) => q.name === p.name).length > 1) return undefined;
    const named = lost.filter((l) => l.presetName === p.name);
    const alive = named.filter((l) => !l.removed);
    if (alive.length > 0) return alive.length === 1 ? alive[0] : undefined;
    return lost.length === lines.length && named.length === 1 ? named[0] : undefined;
  };

  for (const [i, p] of tool.presets.entries()) {
    const line = match(i);
    if (!line || !left.delete(line.id)) {
      create.push({ ...lineFromPreset(tool, i), position: lines.length + i, followedFrom: lines.length > 0 ? { isNew: true } : null });
      continue;
    }
    const now = seenOf(tool, i);
    const seen = line.fusionSeen;
    if (line.fusionPresetGuid === p.guid && seen !== null && !moved(seen, now) && seen.diameterMm === now.diameterMm && seen.flutes === now.flutes) continue;
    const cut = cutFor(line, tool, p, maxRpm);
    const data: LineUpdate["data"] = { fusionPresetGuid: p.guid, fusionSeen: { ...now, speed: speedOf(cut) } };
    if (!changedHere(line, tool.type, maxRpm) && differences(now, wanted(line, tool, maxRpm)).length > 0) {
      const { material, operation } = readPresetName(p.name, tool.library);
      Object.assign(data, cut, { presetName: p.name });
      if (p.name !== line.presetName) Object.assign(data, { material: material ?? line.material, operation });
      // Followed before and not seen yet: what it was then is still the one to go back to.
      const was = line.followedFrom ?? { ...cutOf(line), material: line.material, operation: line.operation, presetName: line.presetName, values: seen! };
      data.followedFrom = "isNew" in was || moved(was.values, now) ? was : null;
    }
    // Fusion has again what it had before the line followed it (sent again, or changed back there):
    // so is the line, with the speed it was given then.
    const was = line.followedFrom;
    if (!line.removed && was && !("isNew" in was) && !moved(was.values, now)) {
      Object.assign(data, cutOf(was), { followedFrom: null, fusionSeen: { ...now, speed: speedOf(was) } });
    }
    update.push({ id: line.id, data });
  }
  const remove: string[] = [];
  for (const l of left.values()) {
    // Deleted in both: that's the end of it. Only in Fusion: the line stays, and shows as one Fusion doesn't have.
    if (l.removed) remove.push(l.id);
    else if (l.fusionPresetGuid !== null) update.push({ id: l.id, data: { fusionPresetGuid: null, fusionSeen: null, followedFrom: null } });
  }
  return { create, update, remove };
}

/** Either way round: a feed that's gone counts too. */
const moved = (a: PresetValues, b: PresetValues) => differences(a, b).length > 0 || differences(b, a).length > 0;
