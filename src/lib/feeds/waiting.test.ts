import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/import/load", () => ({ loadPlan: vi.fn() }));

import { changesKey, type PendingChange } from "./store";
import { cutsDifferently, waitingIn } from "./waiting";

const v = { name: "NF", rpm: 5000, feed: 500, plunge: 1524, ramp: 300, retract: null, coolant: "flood" };
const change = (id: string, rtaId: string, library: string, c: object, type = "flat end mill") =>
  ({ rtaId, rtaNumber: 1, rtaName: rtaId, line: { id, presetName: `NF ${id}` }, tool: { url: `cloud://${library}`, library, type }, change: c }) as unknown as PendingChange;
const plunge = { kind: "change", from: v, to: { ...v, plunge: 2000 }, fields: ["plunge"] };

describe("waitingIn", () => {
  const list = [
    change("a", "r1", "Mills", plunge),
    change("b", "r2", "Drills", { kind: "add", to: v }),
    change("c", "r1", "Mills", { kind: "remove", from: v }),
    change("d", "r3", "Mills", { kind: "change", from: v, to: { ...v, rpm: 6000 }, fields: ["rpm"] }),
  ];
  const w = waitingIn(list);

  it("puts every change under its library and tool", () => {
    expect([w.count, w.tools]).toEqual([4, 3]);
    expect(w.libraries.map((l) => [l.name, l.count, l.tools.map((t) => t.lines.map((x) => x.id))])).toEqual([
      ["Drills", 1, [["b"]]],
      ["Mills", 3, [["a", "c"], ["d"]]],
    ]);
  });

  it("gives each library, and everything, the key its send is checked against", () => {
    expect(w.key).toBe(changesKey(list));
    expect(w.libraries[1].key).toBe(changesKey(list.filter((c) => c.tool.library === "Mills")));
  });

  it("says what changes", () => {
    expect(w.libraries[1].tools[0].lines[0].says).toEqual(["Plunge 1524 mm/min → 2000 mm/min"]);
    expect(w.libraries[0].tools[0].lines[0].says[0]).toContain("5,000 rpm");
  });

  it("says which numbers aren't sure: Fusion doesn't get the note", () => {
    const noted = waitingIn([{ ...list[1], notes: "Starting point, not cut yet. Peck." }, { ...list[0], notes: "Review: too slow?" }, { ...list[3], notes: "Ok" }]);
    expect(noted.starting).toBe(1);
    expect(noted.libraries.flatMap((l) => l.tools.flatMap((t) => t.lines.map((x) => x.doubt)))).toEqual(["Starting point, not cut yet. Peck.", "Review: too slow?", null]);
  });

  it("marks another speed or feed, and a drill's plunge, which is its feed", () => {
    expect(list.map(cutsDifferently)).toEqual([false, false, false, true]);
    expect(cutsDifferently(change("e", "r", "Drills", plunge, "drill"))).toBe(true);
    expect(cutsDifferently(change("f", "r", "Spot Drills", plunge, "spot drill"))).toBe(true);
    const ramp = { kind: "change", from: v, to: { ...v, ramp: 900 }, fields: ["ramp"] };
    expect(cutsDifferently(change("g", "r", "Mills", ramp))).toBe(true);
    expect(cutsDifferently(change("h", "r", "Mills", { ...ramp, fields: ["coolant"] }))).toBe(true);
    expect(cutsDifferently(change("i", "r", "Mills", { ...ramp, fields: ["name"] }))).toBe(false);
  });
});
