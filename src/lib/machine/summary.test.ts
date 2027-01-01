import { describe, expect, it } from "vitest";
import { machineSummary } from "./summary";
import { buildMachineView, type SlotInput } from "./view";

const slot = (toolNumber: number, pocket: "SPINDLE" | number | null, over: Partial<SlotInput> = {}, lengthMm = 100): SlotInput => ({
  toolNumber,
  kind: toolNumber <= 20 ? "FLEX" : "RESIDENT",
  reading: { pocket, toolType: "", lengthMm, lengthWearMm: 0, diameterGeometryMm: 0, diameterWearMm: 0 },
  rta: { id: `r${toolNumber}`, rtaNumber: toolNumber, name: `Tool ${toolNumber}`, nominalMm: 100, rackLabel: null },
  build: { measuredMm: 100, source: "CONTROL", trusted: true, needsTouchOff: false, lengthWearMm: 0, diameterWearMm: 0 },
  ...over,
});
const info = { name: "Mill 1", runStatus: "STOPPED", program: null, lastGoodPollAt: new Date("2026-12-15T20:00:00Z"), stale: false, pocketCount: 30 };
const summary = (slots: SlotInput[]) => machineSummary(info, buildMachineView(slots, 30, 0.05));

describe("machineSummary", () => {
  it("lists what's in the changer, spindle first, then by number", () => {
    const s = summary([slot(53, 4), slot(25, 1), slot(89, "SPINDLE"), slot(60, null)]);
    expect(s.tools.map((t) => t.toolNumber)).toEqual([89, 25, 53]);
    expect(s).toMatchObject({ places: 31, lastReadAt: "2026-12-15T20:00:00.000Z", attentionElsewhere: 0 });
    expect(summary([]).tools).toEqual([]);
  });

  it("never gives the probe a length or a flag", () => {
    const [probe] = summary([slot(1, 1, { kind: "PROBE" }, 90)]).tools;
    expect(probe).toMatchObject({ probe: true, lengthMm: null, attention: [] });
  });

  it("flags only what needs a look, and counts the ones out of the changer", () => {
    const s = summary([slot(25, 1, {}, 101), slot(26, null, {}, 101), slot(4, 2, { rta: null, build: null })]);
    expect(s.tools.map((t) => [t.toolNumber, t.name, t.attention])).toEqual([
      [4, null, []],
      [25, "Tool 25", ["MISMATCH"]],
    ]);
    expect(s.attentionElsewhere).toBe(1);
  });

  it("shows no length when the control has none", () => {
    expect(summary([slot(25, 1, {}, 0)]).tools[0].lengthMm).toBeNull();
  });
});
