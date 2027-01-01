import { describe, expect, it } from "vitest";
import {
  canBeJobTool,
  isBeingRead,
  jobToolInSlot,
  jobToolSaid,
  movedSinceCheck,
  recognize,
  STARTED_UNREAD,
  stillConfirmed,
  type Answer,
  type JobSlotEvent,
  type JobTool,
  type Rival,
  type SlotFacts,
  type StartedJobLine,
} from "@/lib/changeover/job-tools";
import type { SlotState } from "@/lib/changeover/types";

// T2, a 9/32 drill, is loaded, then the changeover is cancelled to change another tool.
// Check has to keep the drill in T2.

const at = (hhmm: string) => new Date(`2026-12-19T${hhmm}:00Z`);
const drill = (stickout = 3) => ({ type: "drill", unit: "inches", description: "7/32 Drill", geometry: { DC: 0.28125, LB: stickout }, holder: { description: 'ER16 4" GL' } });
/** Started at one time, cancelled at another. */
const started = (from: string, to: string, over: Partial<StartedJobLine> = {}): StartedJobLine => ({ loadingAt: at(from), closedAt: at(to), fusionGuid: "g", toolJson: drill(), notes: [], ...over });
const event = (type: string, hhmm: string, lengthMm: number | null = null): JobSlotEvent => ({ type, createdAt: at(hhmm), lengthMm });
const control = (pocket: number | "SPINDLE" | null, lengthMm = 183.152) => ({ lengthMm, lengthWearMm: 0, diameterWearMm: 0, pocket });
const newestFirst = (...events: JobSlotEvent[]) => [...events].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

const look = (lines: StartedJobLine[], events: JobSlotEvent[], c: ReturnType<typeof control>, beingRead = true) => jobToolInSlot(lines, newestFirst(...events), c, beingRead);

describe("jobToolInSlot", () => {
  const assign = event("ASSIGN", "19:05");
  const job = started("19:05", "19:25");
  const loaded = [assign, event("POCKET_IN", "19:16")];
  const touchedOff = [...loaded, event("MEASURED", "19:20", 178.2)];

  it("is in the machine when the control showed it going in while the job was being loaded", () => {
    expect(look([job], loaded, control(6))).toMatchObject({ inMachine: true, lengthMm: null, lengthChanged: false });
  });

  it("isn't the tool that was already there when the changeover started", () => {
    expect(look([job], [event("POCKET_IN", "18:00"), event("MEASURED", "18:01", 183.152), assign], control(6))).toMatchObject({ inMachine: false, lengthMm: null });
  });

  it("isn't one that went in after the changeover was cancelled: that can be another job's", () => {
    const events = [assign, event("POCKET_IN", "20:00"), event("MEASURED", "20:05", 150)];
    expect(look([job], events, control(6, 150))).toMatchObject({ inMachine: false, lengthMm: null });
    expect(look([job], [...touchedOff, event("POCKET_IN", "20:00")], control(6, 178.2))).toMatchObject({ inMachine: false, lengthMm: null });
  });

  it("has to be touched off again when its length changed after the changeover was cancelled", () => {
    expect(look([job], [...touchedOff, event("MEASURED", "20:05", 150)], control(6, 150))).toMatchObject({ inMachine: true, lengthMm: null, lengthChanged: true });
    expect(look([job], [...loaded, event("MEASURED", "20:05", 178.2)], control(6, 178.2))).toMatchObject({ inMachine: true, lengthMm: null });
  });

  it("doesn't blame it for a length from before it went in", () => {
    const events = [assign, event("MEASURED", "19:27", 150), event("ASSIGN", "19:30"), event("POCKET_IN", "19:35")];
    expect(look([job, started("19:30", "19:40")], events, control(6, 150))).toMatchObject({ inMachine: true, lengthMm: null, lengthChanged: false });
  });

  it("isn't in once it's been taken out", () => {
    expect(look([job], touchedOff, control(null, 178.2))).toMatchObject({ inMachine: false, lengthMm: null });
  });

  it("has a length only when it was measured after going in and the control still has that length", () => {
    const run = (measuredAt: string, controlMm: number) => look([job], [...loaded, event("MEASURED", measuredAt, 178.2)], control(6, controlMm))?.lengthMm;
    expect(run("19:20", 178.2)).toBe(178.2);
    expect(run("19:16", 178.2)).toBe(178.2); // both in one read
    expect(run("19:10", 178.2)).toBeNull(); // measured, taken out, something put in
    expect(run("19:20", 118.19)).toBeNull();
    expect(run("19:20", 0)).toBeNull();
  });

  it("has no length while the machine isn't being read", () => {
    expect(look([job], touchedOff, control(6, 178.2), false)).toMatchObject({ inMachine: true, lengthMm: null });
  });

  it("believes nothing from a changeover started while the machine couldn't be read", () => {
    // The old tool went in before the start; the poller saw it when it was back.
    const blind = started("19:05", "19:25", { notes: [`${STARTED_UNREAD}.`] });
    expect(look([blind], touchedOff, control(6, 178.2))).toMatchObject({ inMachine: false, lengthMm: null });
  });

  it("remembers through several starts of the same job", () => {
    const events = [...touchedOff, event("ASSIGN", "19:30"), event("ASSIGN", "19:40")];
    const lines = [job, started("19:30", "19:35"), started("19:40", "19:45")];
    expect(look(lines, events, control(6, 178.2))).toMatchObject({ inMachine: true, lengthMm: 178.2, startedAt: at("19:40") });
    // Between two of them doesn't count.
    expect(look(lines, [...events, event("POCKET_IN", "19:27")], control(6, 178.2))).toMatchObject({ inMachine: false });
  });

  it("forgets what was loaded before another job, or another tool, had the number", () => {
    const events = [...loaded, event("ASSIGN", "19:30"), event("ASSIGN", "19:40")];
    const last = started("19:40", "19:45");
    // 19:30 was another document's.
    expect(look([job, last], events, control(6))).toMatchObject({ inMachine: false });
    // 19:30 had this document's drill at another stickout.
    expect(look([job, started("19:30", "19:35", { toolJson: drill(3.5) }), last], events, control(6))).toMatchObject({ inMachine: false });
    // The last one was another document's: nothing to say about the number.
    expect(look([job, started("19:30", "19:35")], events, control(6))).toBeNull();
  });

  it("knows nothing without a start", () => {
    expect(look([], loaded, control(6))).toBeNull();
    expect(look([job], [event("POCKET_IN", "19:16")], control(6))).toBeNull();
  });

  it("follows the same drill from T2 to T3", () => {
    const two = look([started("19:05", "19:19")], [event("ASSIGN", "19:05"), event("POCKET_IN", "19:16")], control(null));
    const three = look([started("19:22", "19:24")], [event("ASSIGN", "19:22"), event("POCKET_IN", "19:23")], control(6, 118.19));
    expect([two?.inMachine, three?.inMachine, three?.lengthMm]).toEqual([false, true, null]);
  });
});

// Loaded for a changeover, then Check ran again, and only then was it touched off.
describe("a job tool touched off once its changeover was over", () => {
  const job = started("19:22", "19:24", { fusionLengthMm: 177.8 });
  const events = [event("ASSIGN", "19:22"), event("POCKET_IN", "19:23"), event("MEASURED", "19:37", 178.112)];
  const rival = (over: Partial<Rival> = {}): Rival => ({ fusionGuid: "other", toolJson: drill(5), fusionLengthMm: 178, checkedAt: at("20:00"), own: false, loaded: false, measuredMm: null, ...over });
  const t3 = (facts: Partial<SlotFacts> = {}, lengthMm = 178.112, line = job) =>
    jobToolInSlot([line], newestFirst(...events.map((e) => (e.type === "MEASURED" ? { ...e, lengthMm } : e))), control(28, lengthMm), true, { checked: true, rivals: [], guest: false, ...facts });

  it("is still in and touched off while nobody has released it", () => {
    expect(t3()).toMatchObject({ inMachine: true, lengthMm: 178.112, lengthChanged: false, touchedOffLater: true });
    expect(t3({}, 182.7)).toMatchObject({ lengthMm: 182.7 }); // a long one, as the programs allow
  });

  it("has to be looked at when it was released, the reader can't say, or its length can't be right", () => {
    expect(t3({ checked: false })).toMatchObject({ inMachine: true, lengthMm: null, released: true });
    expect(t3({ checked: null })).toMatchObject({ inMachine: true, lengthMm: null, lengthChanged: true });
    for (const mm of [177.5, 182.9]) expect(t3({}, mm)).toMatchObject({ inMachine: true, lengthMm: null, lengthChanged: true });
    expect(t3({}, 178.112, { ...job, fusionLengthMm: null })).toMatchObject({ lengthMm: null });
  });

  it("isn't certain when another job checked since then has a tool of that length here", () => {
    expect(t3({ rivals: [rival()] })).toMatchObject({ lengthMm: null, lengthChanged: true });
    for (const r of [rival({ checkedAt: at("19:00") }), rival({ fusionLengthMm: 150 }), rival({ toolJson: drill() })]) expect(t3({ rivals: [r] })?.lengthMm).toBe(178.112);
  });

  it("also loses a touch-off from the changeover itself once it's released by hand", () => {
    const during = [event("ASSIGN", "19:22"), event("POCKET_IN", "19:22"), event("MEASURED", "19:23", 178.112)];
    const run = (checked: boolean | null) => jobToolInSlot([job], newestFirst(...during), control(28, 178.112), true, { checked, rivals: [], guest: false });
    expect([run(true)?.lengthMm, run(null)?.lengthMm, run(false)?.lengthMm, run(false)?.released]).toEqual([178.112, 178.112, null, true]);
  });
});

// Bracket: in Fusion and on the Haas. T75 was another cutter by then.
describe("recognize", () => {
  const slot = (lengthMm: number, over: Partial<SlotState> = {}) => ({ toolNumber: 2, kind: "FLEX", occupant: null, heldByOpenPlan: false, control: control(3, lengthMm), ...over }) as SlotState;
  const tool = (fusionLengthMm: number | null, toolJson: unknown = drill()): JobTool => ({ fusionGuid: "g", toolJson, fusionLengthMm });
  const rival = (over: Partial<Rival> = {}): Rival => ({ fusionGuid: "other", toolJson: drill(5), fusionLengthMm: 120.7, checkedAt: at("10:00"), own: false, loaded: false, measuredMm: null, ...over });
  const run = (fusionMm: number | null, controlMm: number, facts: Partial<SlotFacts> = {}, s: Partial<SlotState> = {}, beingRead = true) =>
    recognize(slot(controlMm, s), tool(fusionMm), { checked: true, rivals: [], guest: false, ...facts }, beingRead, at("21:00"));

  it.each([[120.65, 120.771], [177.8, 178.112], [138.1, 138.85], [128.6, 128.907]])("knows the tool: %s mm in Fusion, %s on the Haas", (fusionMm, controlMm) => {
    const found = run(fusionMm, controlMm);
    expect(found).toMatchObject({ inMachine: true, lengthMm: controlMm });
    expect(found?.recognizedOverMm).toBeCloseTo(controlMm - fusionMm, 3);
  });

  it("doesn't take the cutter that replaced T75, or any length outside 0.25 under to 1.5 over", () => {
    expect(run(130.175, 133.612)).toBeNull();
    expect([99.74, 99.75, 101.5, 101.51].map((mm) => run(100, mm) !== null)).toEqual([false, true, true, false]);
    expect(run(null, 100)).toBeNull();
  });

  it("needs the reader's word, a good read, and a number that can be a job tool's", () => {
    for (const checked of [false, null]) expect(run(120.65, 120.771, { checked })).toBeNull();
    expect(run(120.65, 120.771, {}, {}, false)).toBeNull();
    for (const s of [{ heldByOpenPlan: true }, { occupant: { buildId: "b", rtaId: "r", jobTemp: false } }, { kind: "RESIDENT" as const }, { control: control(null, 120.771) }]) expect(run(120.65, 120.771, {}, s)).toBeNull();
  });

  it("asks instead when another tool checked at this number would measure the same", () => {
    expect(run(120.65, 120.771, { rivals: [rival()] })).toBeNull();
    expect(run(120.65, 120.771, { rivals: [rival({ own: true })] })).toBeNull(); // this job had another cutter here
    expect(run(120.65, 120.771, { rivals: [rival({ fusionLengthMm: 117 })] })).not.toBeNull();
    expect(run(120.65, 120.771, { rivals: [rival({ fusionLengthMm: 117, loaded: true })] })).toBeNull(); // one that was loaded gets more room
  });

  it("asks when it can't rule another one out", () => {
    expect(run(120.65, 120.771, { rivals: [rival({ fusionLengthMm: null })] })).toBeNull();
    expect(run(120.65, 120.771, { rivals: [rival({ fusionLengthMm: 110, measuredMm: 120.771 })] })).toBeNull(); // it was that one, at just this length
    expect(run(120.65, 120.771, { guest: true })).toBeNull();
  });

  it("doesn't take a tool edited into another cutter for the old one in the machine", () => {
    // Fusion keeps the guid. A bull nose from R0.5 to R1, a tap to another pitch.
    const was = (over: object) => ({ ...drill(), geometry: { DC: 0.28125, LB: 3, RE: 0.5, TP: 1, SIG: 135, LCF: 2 }, ...over });
    const now = tool(120.65, was({}));
    const asks = (toolJson: unknown) => recognize(slot(120.771), now, { checked: true, guest: false, rivals: [rival({ fusionGuid: "g", own: true, toolJson })] }, true, at("21:00")) === null;
    for (const g of [{ RE: 1 }, { TP: 0.75 }, { SIG: 118 }, { LCF: 1 }]) expect(asks(was({ geometry: { DC: 0.28125, LB: 3, RE: 0.5, TP: 1, SIG: 135, LCF: 2, ...g } }))).toBe(true);
    expect(asks(was({ "product-id": "other" }))).toBe(true);
    expect(asks(was({ geometry: { DC: 0.28125, LB: 3.01, RE: 0.5, TP: 1, SIG: 135, LCF: 2, assemblyGaugeLength: 4.76 }, holder: { description: "other" } }))).toBe(false);
  });

  it("isn't confused by a copy of the tool, or its own stickout from before a correction", () => {
    expect(run(120.65, 120.771, { rivals: [rival({ toolJson: drill() })] })).not.toBeNull();
    expect(run(120.65, 120.771, { rivals: [rival({ fusionGuid: "g", own: true })] })).not.toBeNull();
    expect(run(120.65, 120.771, { rivals: [rival({ fusionGuid: "g" })] })).toBeNull(); // another job's at another stickout
  });
});

describe("movedSinceCheck", () => {
  const at6 = { pocket: "6", lengthMm: 178.2 };
  it("is only what's still in, with the length it was done at", () => {
    expect(movedSinceCheck(178.2, at6, false)).toBe(false);
    expect(movedSinceCheck(null, { ...at6, lengthMm: 150 }, false)).toBe(false); // to touch off anyway
    expect(movedSinceCheck(178.2, { ...at6, lengthMm: 150 }, false)).toBe(true);
    for (const done of [178.2, null]) {
      expect(movedSinceCheck(done, { ...at6, pocket: null }, false)).toBe(true);
      expect(movedSinceCheck(done, null, false)).toBe(true);
      expect(movedSinceCheck(done, at6, true)).toBe(true); // went in since: may be another tool
    }
  });
});

describe("isBeingRead", () => {
  it("needs a good last read, under 2 minutes old", () => {
    const run = (last: Date | null, lastPollError: string | null = null) => isBeingRead({ lastGoodPollAt: last, lastPollError }, at("19:10"));
    expect([run(at("19:09")), run(at("19:08")), run(null), run(at("19:09"), "Can't reach it")]).toEqual([true, false, false, false]);
  });
});

describe("a job tool the person says is already in", () => {
  // Bracket: proven out with T2, T4 and T5 loaded by hand, and Check wanted them out and renumbered.
  const slot = (over: Partial<SlotState> = {}): SlotState =>
    ({ toolNumber: 2, kind: "FLEX", occupant: null, heldByOpenPlan: false, control: control(3, 120.771), jobTool: null, ...over }) as SlotState;
  const line = (over: Partial<Answer> = {}): Answer => ({ createdAt: at("20:00"), fusionGuid: "g", toolJson: drill(), lengthMm: 120.771, here: true, own: true, no: false, ...over });
  type Told = Parameters<typeof jobToolSaid>[1];
  const said = (told: Partial<Told>, s: Partial<SlotState> = {}, beingRead = true) =>
    jobToolSaid(slot(s), { now: null, denied: false, before: null, starts: [], events: [], ...told }, beingRead);
  /** What the control's log says on its own: a drill loaded for a cancelled changeover. */
  const logged = { fusionGuid: "g", toolJson: drill(), startedAt: at("19:05"), inMachine: true, lengthMm: null, lengthChanged: false };

  it("counts as in, at the length on the control", () => {
    expect(said({ now: line() })).toMatchObject({ fusionGuid: "g", inMachine: true, lengthMm: 120.771, confirmed: true });
  });

  it.each<[string, Partial<SlotState>]>([
    ["a library tool has the number", { occupant: { buildId: "b", rtaId: "r", jobTemp: false } }],
    ["another open changeover has it", { heldByOpenPlan: true }],
    ["it isn't in the changer", { control: control(null, 120.771) }],
    ["the control has no reading for it", { control: null }],
    ["it's a permanent number", { kind: "RESIDENT" }],
    ["the length isn't the one they saw", { control: control(3, 121) }],
  ])("doesn't count, now or later, when %s", (_why, s) => {
    expect(said({ now: line() }, s)).toBeNull();
    expect(said({ before: line() }, s)).toBeNull();
  });

  it("doesn't count when something happened there since the check they were looking at, or the machine isn't read", () => {
    expect(said({ now: line(), events: [event("POCKET_OUT", "20:01"), event("POCKET_IN", "20:02")] })).toBeNull();
    expect(said({ now: line() }, {}, false)).toBeNull();
  });

  it("stays so at the next check, without a length while the machine isn't read", () => {
    expect(said({ before: line() })).toMatchObject({ confirmed: true, lengthMm: 120.771, startedAt: at("20:00") });
    expect(said({ before: line() }, {}, false)).toMatchObject({ confirmed: true, inMachine: true, lengthMm: null });
  });

  it("stops being so once anything happens at the number", () => {
    const still = (events: JobSlotEvent[], starts: StartedJobLine[] = []) => stillConfirmed(line(), starts, events, slot());
    expect(still([event("POCKET_IN", "19:00")])).toBe(true);
    for (const type of ["POCKET_OUT", "POCKET_IN", "MEASURED", "OFFSET_CLEARED", "ASSIGN"]) expect(still([event(type, "20:10")])).toBe(false);
    // Its own changeover starting isn't anything happening to it.
    expect(still([event("ASSIGN", "20:10")], [started("20:10", "20:30")])).toBe(true);
    expect(still([event("ASSIGN", "20:10")], [started("20:10", "20:30", { fusionGuid: "other" })])).toBe(false);
  });

  it("is out on their word, also when the control's log has it in", () => {
    expect(said({ denied: true, before: line() }, { jobTool: logged })).toBeNull();
    const no = line({ here: false, no: true, lengthMm: null });
    expect(said({ before: no }, { jobTool: logged })).toBeNull();
    expect(said({ before: no, events: [event("MEASURED", "20:10", 120.771)] }, { jobTool: logged })).toBeNull();
    expect(said({ before: no, starts: [started("19:05", "19:25")], events: [event("POCKET_IN", "20:10")] }, { jobTool: logged })).toBeNull();
  });

  it("doesn't hide a changeover started after the answer: that one's log counts, and nothing from before", () => {
    const starts = [started("19:05", "19:25"), started("20:10", "20:30")];
    for (const before of [line({ here: false }), line({ fusionGuid: "other" })]) {
      // Swapped by hand, the control shows no pocket change: only the touch-off.
      const touched = said({ before, starts, events: newestFirst(event("ASSIGN", "20:10"), event("MEASURED", "20:20", 120.771)) }, { jobTool: logged });
      expect(touched).toMatchObject({ inMachine: true, lengthMm: 120.771 });
      expect(touched?.confirmed).toBeUndefined();
      expect(said({ before, starts, events: [event("ASSIGN", "20:10")] }, { jobTool: logged })).toMatchObject({ inMachine: false });
    }
  });

  it("goes by the newest answer, also one about another tool", () => {
    const other = line({ toolJson: drill(5), lengthMm: 1 });
    expect(said({ before: other }, { jobTool: logged })).toBeNull();
    // Confirmed, then touched off again: the log still has the same tool there.
    expect(said({ before: line(), events: [event("MEASURED", "20:10", 121)] }, { jobTool: logged, control: control(3, 121) })).toBe(logged);
  });

  describe("with a tool the app would recognize", () => {
    const tool: JobTool = { fusionGuid: "g", toolJson: drill(), fusionLengthMm: 120.65 };
    const facts: SlotFacts = { checked: true, rivals: [], guest: false };
    const auto = (told: Partial<Told>, s: Partial<SlotState> = {}) =>
      jobToolSaid(slot(s), { now: null, denied: false, before: null, starts: [], events: [], tool, ...told }, true, facts);
    const no = line({ here: false, no: true, lengthMm: null });

    it("takes it without being told, unless the log already knows the tool", () => {
      expect(auto({})).toMatchObject({ fusionGuid: "g", inMachine: true, lengthMm: 120.771 });
      expect(auto({}, { jobTool: logged })).toBe(logged);
      expect(auto({}, { jobTool: { ...logged, inMachine: false } })?.recognizedOverMm).toBeDefined();
      expect(auto({ tool: null })).toBeNull();
    });

    it("believes \"It isn't\" until another tool goes in or it's touched off again", () => {
      expect(auto({ denied: true })).toBeNull();
      const noAt = no.createdAt;
      expect(auto({ before: no, noAt })).toBeNull();
      expect(auto({ before: no, noAt, events: [event("POCKET_OUT", "20:10"), event("MEASURED", "19:00", 1)] })).toBeNull();
      expect(auto({ before: no, noAt, events: [event("MEASURED", "20:10", 120.771)] })?.recognizedOverMm).toBeDefined();
      // Another document answered about the number since; its changeover started.
      for (const there of [{ ...no, own: false }, line({ here: false, own: false, createdAt: at("20:30") })]) expect(auto({ before: there, noAt, events: [event("ASSIGN", "20:40")] })).toBeNull();
      expect(auto({ before: { ...no, own: false } })?.recognizedOverMm).toBeDefined(); // said of another job's tool
    });

    it("leaves it to another document that said it's theirs, until something happens there", () => {
      const theirs = line({ here: false, own: false, fusionGuid: "h", toolJson: drill(5) });
      expect(auto({ before: theirs })).toBeNull();
      expect(auto({ before: theirs, events: [event("MEASURED", "20:10", 120.771)] })?.recognizedOverMm).toBeDefined();
      expect(auto({ before: { ...theirs, toolJson: drill() } })?.recognizedOverMm).toBeDefined(); // the same tool
    });
  });

  it("can be asked about only where the app doesn't know the tool", () => {
    expect(canBeJobTool(slot())).toBe(true);
    expect(canBeJobTool(slot({ control: null }))).toBe(false);
  });
});
