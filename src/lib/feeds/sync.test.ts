import { describe, expect, it } from "vitest";
import { valuesOfPreset, type PresetTool, type RawPreset } from "./presets";
import { changeOf as change, cutFor, lineFromPreset, remembered, syncLines as sync, undone, type Line } from "./sync";

const preset = (guid: string, name: string, n: number, over: object = {}): RawPreset => ({
  guid,
  name,
  n,
  v_c: (Math.PI * 10 * n) / 1000,
  f_z: 0.05,
  v_f: n * 0.05 * 2,
  v_f_plunge: 500,
  v_f_ramp: 300,
  "tool-coolant": "flood",
  ...over,
});
const tool = (...presets: RawPreset[]): PresetTool => ({ url: "cloud://T/Mills", library: "Mills", guid: "t", type: "flat end mill", description: "Mill", diameterMm: 10, flutes: 2, unit: "MM", twice: false, presets });
const linesOf = (t: PresetTool): Line[] => t.presets.map((_, i) => ({ ...lineFromPreset(t, i), id: `line${i}`, removed: false }));
/** What the lines are after a sync's updates. */
const after = (lines: Line[], s: ReturnType<typeof syncLines>) => lines.filter((l) => !s.remove.includes(l.id)).map((l) => ({ ...l, ...s.update.find((u) => u.id === l.id)?.data }));

// On a machine without a fastest speed, unless a test says one.
const syncLines = (lines: Line[], t: PresetTool, maxRpm: number | null = null) => sync(lines, t, maxRpm);
const changeOf = (l: Line, t: PresetTool, maxRpm: number | null = null) => change(l, t, maxRpm);

const before = tool(preset("a", "NF", 8000), preset("b", "F Roughing", 4000));

describe("syncLines", () => {
  it("makes a line for every preset, and nothing the second time", () => {
    const first = syncLines([], before);
    expect(first.create.map((c) => [c.material, c.operation, c.rpm])).toEqual([["Non-Ferrous", null, 8000], ["Ferrous", "Roughing", 4000]]);
    expect(syncLines(linesOf(before), before)).toEqual({ create: [], update: [], remove: [] });
  });

  it("follows a change made in Fusion, and keeps what Fusion doesn't have", () => {
    const lines = linesOf(before).map((l) => ({ ...l, material: "Stainless" as const }));
    const now = tool(preset("a", "NF", 9000), before.presets[1]);
    const [a] = after(lines, syncLines(lines, now));
    expect(a).toMatchObject({ rpm: 9000, material: "Stainless", position: 0 });
    expect(changeOf(a, now)).toBeNull();
    // Fusion's window may have put old numbers back, so what it was isn't lost.
    expect(a.followedFrom).toMatchObject({ rpm: 8000, presetName: "NF", values: { rpm: 8000 } });
    const later = tool(preset("a", "NF", 9500), before.presets[1]);
    expect(after([a], syncLines([a], later))[0]).toMatchObject({ rpm: 9500, followedFrom: { rpm: 8000 } });
    expect(after([a], syncLines([a], before))[0]).toMatchObject({ rpm: 8000, followedFrom: null });
  });

  it("has nothing to say about a spot drill's cutting feed, also when it was kept from before", () => {
    const spot = { ...tool(preset("a", "F", 2000)), type: "spot drill" };
    const [l] = linesOf(spot);
    const old = { ...l, feedPerToothMm: 0.05, rampMmPerMin: 300, fusionSeen: { ...l.fusionSeen!, feed: 200, ramp: 300 } };
    expect(changeOf(old, spot)).toBeNull();
    for (const now of [spot, { ...spot, presets: [preset("a", "F", 2000, { v_f: 1000, v_f_ramp: 50 })] }]) {
      const [a] = after([old], syncLines([old], now));
      expect(a).toMatchObject({ rpm: 2000, plungePerRevMm: l.plungePerRevMm, followedFrom: null });
      expect(changeOf(a, now)).toBeNull();
    }
  });

  it("keeps a change that hasn't been sent, over one made in Fusion", () => {
    const lines = linesOf(before);
    lines[0].rpm = 7000;
    const now = tool(preset("a", "NF", 9000), before.presets[1]);
    const [a] = after(lines, syncLines(lines, now));
    expect(a.rpm).toBe(7000);
    expect(changeOf(a, now)).toMatchObject({ kind: "change", from: { rpm: 9000 }, to: { rpm: 7000 } });
  });

  it("has nothing left to send once Fusion has the change", () => {
    const lines = linesOf(before);
    lines[0].rpm = 7000;
    const now = tool(preset("a", "NF", 7000), before.presets[1]);
    expect(after(lines, syncLines(lines, now)).map((l) => changeOf(l, now))).toEqual([null, null]);
  });

  it("keeps a line whose preset was deleted in Fusion, as one to add", () => {
    const now = tool(before.presets[1]);
    const lines = linesOf(before);
    const [a] = after(lines, syncLines(lines, now));
    expect(a.fusionPresetGuid).toBeNull();
    expect(changeOf(a, now)?.kind).toBe("add");
  });

  it("drops a line that's deleted here once it's gone from Fusion too, and not before", () => {
    const lines = linesOf(before);
    lines[0].removed = true;
    expect(syncLines(lines, before)).toEqual({ create: [], update: [], remove: [] });
    expect(changeOf(lines[0], before)?.kind).toBe("remove");
    expect(syncLines(lines, tool(before.presets[1])).remove).toEqual(["line0"]);
  });

  it("says so when a deleted preset is back, or Fusion has a new one", () => {
    const [b] = linesOf(before).slice(1);
    expect(syncLines([b], before).create).toMatchObject([{ presetName: "NF", followedFrom: { isNew: true } }]);
    expect(syncLines([], before).create.map((c) => c.followedFrom)).toEqual([null, null]);
  });

  it("forgets what a line was once its preset is gone", () => {
    const lines = linesOf(before).map((l) => ({ ...l, followedFrom: { isNew: true as const } }));
    expect(after(lines, syncLines(lines, tool(before.presets[1])))[0].followedFrom).toBeNull();
  });

  it("finds the lines by name when the tool was added to Fusion again with new guids", () => {
    const lines = linesOf(before).map((l) => ({ ...l, material: "Stainless" as const }));
    const s = syncLines(lines, tool(preset("x", "NF", 8000), preset("y", "F Roughing", 4000)));
    expect(s.create).toEqual([]);
    expect(after(lines, s).map((l) => [l.fusionPresetGuid, l.material])).toEqual([["x", "Stainless"], ["y", "Stainless"]]);
  });

  it("finds an added line by name when the send was cut off before its guid was kept", () => {
    const lines = linesOf(before);
    lines.push({ ...lines[0], id: "new", operation: "Slotting", presetName: "NF Slotting", fusionPresetGuid: null, fusionSeen: null, rpm: 5000 });
    const now = tool(...before.presets, preset("c", "NF Slotting", 5000));
    const s = syncLines(lines, now);
    expect(s.create).toEqual([]);
    expect(changeOf(after(lines, s)[2], now)).toBeNull();
  });

  it("doesn't take a deleted line for a new one with the same name", () => {
    const lines = linesOf(before);
    lines[0].removed = true;
    lines.push({ ...lines[0], id: "new", removed: false, fusionPresetGuid: null, fusionSeen: null, rpm: 5000 });
    const s = syncLines(lines, tool(before.presets[1], preset("c", "NF", 5000)));
    expect([s.create, s.remove]).toEqual([[], ["line0"]]);
    expect(s.update).toEqual([expect.objectContaining({ id: "new", data: expect.objectContaining({ fusionPresetGuid: "c" }) })]);
    // A new one made in Fusion isn't the deleted one either.
    expect(syncLines(lines.slice(0, 2), tool(before.presets[1], preset("d", "NF", 6000)))).toMatchObject({ create: [{ fusionPresetGuid: "d" }], remove: ["line0"] });
  });

  it("doesn't take corrected flutes for a change made here", () => {
    const flutes3 = (n: number, feed: number) => ({ ...tool(preset("a", "NF", n, { v_f: feed }), before.presets[1]), flutes: 3 });
    for (const now of [flutes3(9000, 1350), flutes3(8000, 800), flutes3(8000, 1200)]) {
      const lines = linesOf(before);
      const [a] = after(lines, syncLines(lines, now));
      expect(changeOf(a, now)).toBeNull();
      // Still per tooth, so a later change of speed takes the feed along.
      expect(a.feedMmPerMin).toBeNull();
    }
  });

  it("doesn't count a feed Fusion works out from a corrected size as a change to the preset", () => {
    const bySurface = tool({ ...preset("a", "NF", 8000), expressions: { tool_surfaceSpeed: `${(Math.PI * 10 * 8000) / 1000} mpm` } });
    const lines = linesOf(bySurface);
    expect(lines[0].rpm).toBeNull();
    const bigger = { ...tool({ ...preset("a", "NF", 4000), v_c: (Math.PI * 20 * 4000) / 1000 }), diameterMm: 20 };
    const [a] = after(lines, syncLines(lines, bigger));
    expect(a.surfaceMPerMin).toBeCloseTo(251.327, 2);
    expect(changeOf(a, bigger)).toBeNull();
  });
});

describe("changeOf", () => {
  it("says what changes", () => {
    const [a] = linesOf(before);
    expect(changeOf({ ...a, rpm: 7000, presetName: "NF Slotting", coolant: "air" }, before)).toMatchObject({ kind: "change", fields: ["name", "rpm", "feed", "coolant"] });
    expect(changeOf(a, before)).toBeNull();
    expect(valuesOfPreset(before, before.presets[0]).rpm).toBe(8000);
  });
});

describe("a line that asks for more than the machine's fastest", () => {
  // 400 m/min on a 10 mm cutter is 12,732 rpm.
  const fast = { ...linesOf(before)[0], rpm: null, surfaceMPerMin: 400 };
  const atCap = tool(preset("a", "NF", 11500), before.presets[1]);
  const sent = after([fast], syncLines([fast], atCap, 11500))[0];

  it("is sent at that rpm, with its feed per tooth", () => {
    expect(changeOf(fast, before, 11500)).toMatchObject({ to: { rpm: 11500, feed: 1150 } });
    expect(changeOf(fast, before, 10000)).toMatchObject({ to: { rpm: 10000, feed: 1000 } });
    expect(changeOf({ ...fast, surfaceMPerMin: 300 }, before, 11500)).toMatchObject({ to: { rpm: expect.closeTo(9549.3, 1) } });
  });

  it("is in step once Fusion has that, and keeps the speed it wants", () => {
    expect(sent).toMatchObject({ rpm: null, surfaceMPerMin: 400, followedFrom: null });
    expect(changeOf(sent, atCap, 11500)).toBeNull();
    expect(syncLines([sent], atCap, 11500).update).toEqual([]);
  });

  it("is a change to send when the machine gets a faster spindle", () => {
    expect(changeOf(sent, atCap, 15000)).toMatchObject({ fields: ["rpm", "feed"], to: { rpm: expect.closeTo(12732.4, 1) } });
  });

  it("keeps that speed when only something else changed in Fusion, not when the rpm did", () => {
    const air = tool(preset("a", "NF", 11500, { "tool-coolant": "air" }), before.presets[1]);
    expect(after([sent], syncLines([sent], air, 11500))[0]).toMatchObject({ rpm: null, surfaceMPerMin: 400, coolant: "air", followedFrom: { coolant: "flood" } });
    const slower = tool(preset("a", "NF", 9000), before.presets[1]);
    expect(after([sent], syncLines([sent], slower, 11500))[0]).toMatchObject({ rpm: 9000, surfaceMPerMin: null, followedFrom: { surfaceMPerMin: 400 } });
    expect(cutFor(sent, atCap, atCap.presets[0], 11500)).toMatchObject({ rpm: null, surfaceMPerMin: 400 });
  });

  it("keeps that speed when the cutter's size is corrected in Fusion, and the new rpm is a change to send", () => {
    const bigger = { ...atCap, diameterMm: 12 };
    const [a] = after([sent], syncLines([sent], bigger, 11500));
    expect(a).toMatchObject({ rpm: null, surfaceMPerMin: 400 });
    expect(changeOf(a, bigger, 11500)).toMatchObject({ to: { rpm: expect.closeTo(10610.3, 1) } });
  });

  it("goes back to the speed it had, after the line or the machine's fastest changed", () => {
    const edited = { ...sent, surfaceMPerMin: 100, fusionSeen: remembered(sent, atCap, 11500) };
    expect(cutFor(edited, atCap, atCap.presets[0], 11500)).toMatchObject({ rpm: null, surfaceMPerMin: 400 });
    const raised = { ...sent, fusionSeen: remembered(sent, atCap, 11500) };
    expect(cutFor(raised, atCap, atCap.presets[0], 15000)).toMatchObject({ rpm: null, surfaceMPerMin: 400 });
    // And a change in Fusion is still followed meanwhile.
    const air = tool(preset("a", "NF", 11500, { "tool-coolant": "air" }), before.presets[1]);
    const [a] = after([raised], syncLines([raised], air, 15000));
    expect(a).toMatchObject({ rpm: null, surfaceMPerMin: 400, coolant: "air" });
    expect(changeOf(a, air, 15000)).toMatchObject({ fields: ["rpm", "feed"] });
  });

  it("keeps m/min below the fastest too, when Fusion no longer says how it was typed", () => {
    const slow = { ...fast, surfaceMPerMin: 200 };
    const rpm = 200000 / Math.PI / 10;
    const inFusion = (over = {}) => tool(preset("a", "NF", rpm, over), before.presets[1]);
    const [a] = after([slow], syncLines([slow], inFusion(), 11500));
    expect(after([a], syncLines([a], inFusion({ "tool-coolant": "air" }), 11500))[0]).toMatchObject({ rpm: null, surfaceMPerMin: 200, coolant: "air" });
  });

  it("has nothing left to look at once an undone send is sent again", () => {
    const undone = tool(preset("a", "NF", 12732.3954), before.presets[1]);
    const [a] = after([sent], syncLines([sent], undone, 11500));
    expect(a).toMatchObject({ rpm: null, surfaceMPerMin: 400, followedFrom: { surfaceMPerMin: 400 } });
    expect(after([a], syncLines([a], atCap, 11500))[0].followedFrom).toBeNull();
  });

  it("has its speed back when Fusion has the old rpm again", () => {
    const at = (rpm: number) => tool(preset("a", "NF", rpm), before.presets[1]);
    const over = after([sent], syncLines([sent], at(12000), 11500))[0];
    expect(over).toMatchObject({ rpm: 12000, surfaceMPerMin: null });
    expect(after([over], syncLines([over], atCap, 11500))[0]).toMatchObject({ rpm: null, surfaceMPerMin: 400, followedFrom: null, fusionSeen: { speed: { surfaceMPerMin: 400 } } });
    const rpm = 200000 / Math.PI / 10;
    const slow = after([{ ...fast, surfaceMPerMin: 200 }], syncLines([{ ...fast, surfaceMPerMin: 200 }], at(rpm), 11500))[0];
    const slower = after([slow], syncLines([slow], at(5000), 11500))[0];
    expect(slower).toMatchObject({ rpm: 5000, surfaceMPerMin: null });
    expect(after([slower], syncLines([slower], at(rpm), 11500))[0]).toMatchObject({ rpm: null, surfaceMPerMin: 200, followedFrom: null });
  });

  it("takes back a speed that runs at the same rpm too, also after saving twice", () => {
    const once = { ...sent, surfaceMPerMin: 2000, feedPerToothMm: 0.1, fusionSeen: remembered(sent, atCap, 11500) };
    const twice = { ...once, feedPerToothMm: 0.2, fusionSeen: remembered(once, atCap, 11500) };
    expect(undone(twice, atCap, atCap.presets[0], 11500)).toMatchObject({ rpm: null, surfaceMPerMin: 400, feedPerToothMm: 0.05 });
  });
});
