import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ toolSlot: { findMany: vi.fn() }, machineReading: { findMany: vi.fn() }, slotEvent: { findMany: vi.fn() }, changeoverLine: { findMany: vi.fn() } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db }));
import { MARKED_LATER, MORE_MAY_COME_OUT, ROOM_LEFT } from "@/lib/changer-size";
import { changerFor } from "@/lib/changeover/changer";
import { largeInChanger } from "@/lib/machine/large";

const WIDE = { guid: "g", type: "face mill", unit: "millimeters", description: "x", geometry: { DC: 76 }, "post-process": { number: 5 } };
type Size = "LARGE" | "HEAVY" | null;
const build = (changerSize: Size) => ({ rtaDefinition: { changerSize } });
const line = (over: object = {}) => ({ id: "l1", action: "LOAD_POCKET", status: "OPEN", needsBuild: false, manualTouchOff: false, notes: [ROOM_LEFT], toolNumber: 200, toolJson: null, rtaDefinition: { id: "r200", changerSize: "LARGE" as Size }, ...over });
const plan = (lines: ReturnType<typeof line>[], status = "LOADING", lastGoodPollAt = new Date()) => ({ machineId: "m", status, machine: { pocketCount: 30, lastGoodPollAt, lastPollError: null }, lines });
/** What's in the changer: [T, pocket, mark, kind]. */
const changer = (...tools: [number, string, Size?, string?][]) => {
  db.machineReading.findMany.mockResolvedValue(tools.map(([toolNumber, pocket]) => ({ toolNumber, pocket })));
  db.toolSlot.findMany.mockResolvedValue(tools.map(([toolNumber, , size, kind]) => ({ id: `s${toolNumber}`, toolNumber, kind: kind ?? "RESIDENT", rtaBuild: size === undefined ? null : build(size) })));
};
/** Newest first. */
const events = (...list: [string, Size?][]) => db.slotEvent.findMany.mockResolvedValue(list.map(([type, size]) => ({ slotId: "s5", type, rtaBuild: size === undefined ? null : build(size) })));

beforeEach(() => {
  changer();
  events();
  db.changeoverLine.findMany.mockResolvedValue([]);
});

describe("largeInChanger", () => {
  const five = async () => [...(await largeInChanger("m"))];

  it("goes by the tool in the slot", async () => {
    changer([5, "7", "LARGE", "FLEX"], [200, "9", "LARGE"], [195, "3", "HEAVY"], [6, "4", undefined, "FLEX"]);
    expect(await five()).toEqual([5, 200]);
  });

  it("still counts a large one whose slot a started changeover gave away, until the new one goes in", async () => {
    changer([5, "7", null, "FLEX"]);
    events(["RELEASE", "LARGE"], ["POCKET_IN"]);
    expect(await five()).toEqual([5]);
    events(["RELEASE", null], ["RELEASE", "LARGE"], ["POCKET_IN"]);
    expect(await five()).toEqual([5]);
    events(["POCKET_IN"], ["RELEASE", "LARGE"]);
    expect(await five()).toEqual([]);
  });

  it("doesn't call the old one large because the new one is", async () => {
    changer([5, "7", "LARGE", "FLEX"]);
    events(["RELEASE", null], ["POCKET_IN"]);
    expect(await five()).toEqual([]);
    events(["MEASURED"], ["RELEASE", null], ["POCKET_IN"]);
    expect(await five()).toEqual([5]);
  });

  it("keeps the old large one when its length changes before the swap", async () => {
    changer([5, "7", null, "FLEX"]);
    events(["MEASURED"], ["RELEASE", "LARGE"], ["POCKET_IN"]);
    expect(await five()).toEqual([5]);
  });

  it("knows a large job tool that was left in", async () => {
    changer([5, "7", undefined, "FLEX"]);
    db.changeoverLine.findMany.mockResolvedValue([{ toolNumber: 5, rtaDefinition: null, toolJson: WIDE }]);
    expect(await five()).toEqual([5]);
    // Also when the length under its number changes, until that job's tool goes in.
    changer([5, "7", null, "FLEX"]);
    events(["MEASURED", null], ["POCKET_IN"]);
    expect(await five()).toEqual([5]);
    events(["POCKET_IN", null], ["MEASURED", null]);
    expect(await five()).toEqual([]);
    events();
    db.changeoverLine.findMany.mockResolvedValue([{ toolNumber: 5, rtaDefinition: { changerSize: null }, toolJson: WIDE }]);
    expect(await five()).toEqual([]);
  });
});

describe("changerFor", () => {
  it("is quiet when nothing is large or heavy", async () => {
    changer([44, "1", null]);
    const r = await changerFor(plan([line({ rtaDefinition: { id: "r1", changerSize: null } }), line({ id: "job", rtaDefinition: null })]));
    expect([r.keepEmpty, r.notes.size]).toEqual([[], 0]);
  });

  it("says to mark the pocket until it's in, then what's beside it", async () => {
    expect((await changerFor(plan([line()]))).notes.get("l1")).toEqual([expect.stringContaining("press L")]);
    changer([200, "30", "LARGE"], [44, "1", null]);
    const r = await changerFor(plan([line({ status: "DONE" })]));
    expect(r.notes.get("l1")).toEqual([expect.stringContaining("T44 is right beside it")]);
    expect(r.keepEmpty).toEqual(["Keep pockets 1 and 29 empty: T200 is large, in pocket 30. T44 is in one now."]);
  });

  it("warns about a large one this job doesn't use, and about one in the spindle", async () => {
    changer([199, "7", "LARGE"], [200, "SPINDLE", "LARGE"]);
    expect((await changerFor(plan([line({ rtaDefinition: null })]))).keepEmpty).toEqual(["Keep pockets 6 and 8 empty: T199 is large, in pocket 7.", expect.stringContaining("T200 is large, and in the spindle")]);
  });

  it("doesn't take what has its number before it's in for it", async () => {
    changer([200, "7", null], [44, "8", null]);
    expect((await changerFor(plan([line()]))).notes.get("l1")).toEqual([expect.stringContaining("press L")]);
  });

  it("goes by the cutter for a job tool the library doesn't have", async () => {
    const job = { action: "JOB_BUILD", needsBuild: true, toolNumber: 5, rtaDefinition: null, toolJson: WIDE };
    const open = await changerFor(plan([line(job)]));
    expect([open.sizes.get("l1"), open.notes.get("l1")]).toEqual(["LARGE", [expect.stringContaining("press L")]]);
    changer([5, "7", undefined, "FLEX"], [44, "8", null]);
    expect((await changerFor(plan([line({ ...job, status: "DONE" })]))).keepEmpty).toEqual([expect.stringContaining("T5 is large, in pocket 7. T44 is in one now.")]);
  });

  it("says to run Check again when it was marked after", async () => {
    expect((await changerFor(plan([line({ notes: [] })], "DRAFT"))).notes.get("l1")).toContain(MARKED_LATER);
    expect((await changerFor(plan([line({ notes: [] })]))).notes.get("l1")).toContain(MORE_MAY_COME_OUT);
  });

  it("says when the machine isn't being read", async () => {
    changer([200, "7", "LARGE"]);
    expect((await changerFor(plan([line({ status: "DONE" })], "LOADING", new Date(0)))).keepEmpty).toEqual([expect.stringContaining("T200"), expect.stringContaining("isn't being read")]);
  });

  it("is quiet once the changeover is over", async () => {
    changer([200, "7", "LARGE"]);
    const r = await changerFor(plan([line()], "DONE"));
    expect([r.keepEmpty, r.notes.size]).toEqual([[], 0]);
  });
});
