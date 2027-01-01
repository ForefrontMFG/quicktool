import { describe, expect, it } from "vitest";
import { depthFindings, numberShown, operationsRead, parseDepths, type DrillDepth, type MillDepth, type NeckedDepth, type OperationDepth, type TapDepth } from "./cut-depths";

// A 4-40 tap drill.
const t100: DrillDepth = {
  setup: "Op 2", operation: "Drill5", toolNumber: 100, kind: "drill",
  diameterMm: 2.3, shaftMm: 4, fluteMm: 12, shoulderMm: 21, tipAngle: 2.478, cycle: "deep-drilling", depthMm: 14.6308, peckMm: 6,
};
const t78: DrillDepth = { ...t100, toolNumber: 78, kind: "spot", diameterMm: 6.35, shaftMm: 6.35, fluteMm: 1.0922, shoulderMm: 1.0922, cycle: "drilling", depthMm: 0.8608, peckMm: 0.8608 };

// A 3/16 finisher in a contour cut to its full depth at once.
const t63: MillDepth = {
  setup: "Op 3", operation: "2D Contour21", toolNumber: 63, kind: "mill", strategy: "contour2d", diameterMm: 4.7625, fluteMm: 15.875,
  topMm: 66.86, lowestMm: 50.8, stepdownMm: 0, wallMm: 0, passMm: 0, shankMm: 0, shankDiameterMm: 0,
};

const reads = ["drills", "end mills", "taps", "necked tools"];
const check = (...operations: OperationDepth[]) => depthFindings({ documentName: "Job", documentId: "urn:1", reads, operations, unread: [] });
const one = (d: OperationDepth) => check(d).map((f) => [f.tone, f.text]);

describe("drills", () => {
  it("may go past the flutes when they peck all the way out, up to the shoulder", () => {
    expect(check(t100)).toEqual([]);
    expect(check({ ...t100, depthMm: 21 })).toEqual([]);
    expect(check({ ...t100, cycle: "drilling", depthMm: 12, peckMm: 12 })).toEqual([]);
  });

  it("need a deep drilling cycle past the flutes", () => {
    for (const cycle of ["drilling", "counter-boring", "break-through-drilling"]) {
      expect(one({ ...t100, cycle })).toEqual([["warning", "Goes 14.6 mm deep, and it's good for 12.0 mm without pecking. Use a deep drilling cycle."]]);
    }
    expect(one({ ...t100, cycle: "chip-breaking" })).toEqual([["warning", expect.stringContaining("Chip breaking doesn't clear the hole")]]);
    expect(one({ ...t100, peckMm: 14.6 })).toEqual([["warning", expect.stringContaining("Its first peck is 14.6 mm")]]);
  });

  it("never go past the shoulder, pecking or not", () => {
    expect(one({ ...t100, depthMm: 21.2 })).toEqual([["danger", "Goes 21.2 mm deep. The drill gets thicker at 21.0 mm and would hit the hole."]]);
    expect(one({ ...t100, shaftMm: 2.3, depthMm: 30 })).toEqual([["danger", "Goes 30.0 mm deep, past the end of its flutes at 21.0 mm."]]);
  });

  it("use the flute length when no longer shoulder is entered", () => {
    for (const shoulderMm of [12, 0]) expect(one({ ...t100, shoulderMm })[0][0]).toBe("danger");
  });
});

describe("spot drills", () => {
  it("stop at the height of the point", () => {
    expect(check(t78)).toEqual([]);
    expect(check({ ...t78, depthMm: 1.0922 + 0.01 })).toEqual([]);
    expect(one({ ...t78, depthMm: 3 })).toEqual([["danger", "Goes 3.0 mm deep. Its flutes are only 1.1 mm, so the shank would rub."]]);
    expect(one({ ...t78, depthMm: 3, cycle: "deep-drilling", peckMm: 0.5 })[0][0]).toBe("danger");
  });

  it("are checked against their point when the flute length can't be right", () => {
    const t152 = { ...t78, toolNumber: 152, diameterMm: 3.175, fluteMm: 15.875, shoulderMm: 15.875 };
    expect(check({ ...t152, depthMm: 0.54 })).toEqual([]);
    expect(one({ ...t152, depthMm: 5 })).toEqual([["warning", "Goes 5.0 mm deep. Its point is only 0.5 mm high, though Fusion has 15.9 mm of flutes: check the tool."]]);
    // T88: 3.00 mm of flutes on a 2.89 mm point is fine.
    expect(check({ ...t78, diameterMm: 10, tipAngle: 2.0944, fluteMm: 3, depthMm: 2.98 })).toEqual([]);
  });
});

describe("end mills", () => {
  const wall = { ...t63, wallMm: 20, passMm: 20, shankMm: 15.88, shankDiameterMm: 4.76 };

  it("are fine until a wall beside them passes the flutes, whatever the top height says", () => {
    expect(check(t63)).toEqual([]);
    expect(check({ ...t63, topMm: 100 })).toEqual([]);
  });

  it("warn when the shank would rub or the wall is cut at once", () => {
    expect(one(wall)).toEqual([["warning", "The wall beside it is 20.0 mm high, and its flutes are only 15.9 mm. It cuts that in one pass."]]);
    expect(one({ ...wall, passMm: 5 })).toEqual([["warning", "The wall beside it is 20.0 mm high, and its flutes are only 15.9 mm, so the shank would rub."]]);
    // Just past the flutes: the shank touches, but it's no deeper a pass.
    expect(one({ ...wall, wallMm: 16.1, passMm: 16.1 })[0][1]).toContain("shank would rub");
  });

  it("let a reach tool go deeper in steps", () => {
    const reach = { ...wall, shankMm: 0, shankDiameterMm: 0 };
    expect(check({ ...reach, passMm: 10 })).toEqual([]);
    expect(one(reach)[0][1]).toContain("in one pass");
  });

  it("are red where a thicker shank would hit, or when the stepdown is deeper than the flutes", () => {
    expect(one({ ...wall, wallMm: 0, passMm: 0, shankMm: 6.35, shankDiameterMm: 6.35 })).toEqual([["danger", "It gets thicker (6.3 mm) 6.3 mm up from the tip, and would hit the wall there."]]);
    const rough = { ...t63, strategy: "adaptive", stepdownMm: 18 };
    expect(check(rough)[0]).toMatchObject({ tone: "danger", text: "Takes up to 16.1 mm in one pass, and its flutes are only 15.9 mm." });
    expect(check({ ...rough, lowestMm: 60 })).toEqual([]); // not as deep as its stepdown
    expect(check({ ...rough, stepdownMm: 15 })).toEqual([]);
  });

  it("take the whole depth at once when multiple depths is off", () => {
    expect(one({ ...t63, strategy: "adaptive2d" })[0][0]).toBe("danger");
    expect(one({ ...t63, strategy: "pocket2d" })).toEqual([["warning", expect.stringContaining("Goes 16.1 mm down from its top height without multiple depths")]]);
    expect(check({ ...t63, strategy: "pocket2d", lowestMm: 60 })).toEqual([]);
  });

  it("are never fine with a value missing, and say why they weren't checked", () => {
    const read = (row: unknown) => parseDepths({ documentName: "Job", documentId: null, reads, operations: [row], unread: [] });
    expect(read(t63).operations).toHaveLength(1);
    for (const key of ["strategy", "diameterMm", "fluteMm", "lowestMm", "wallMm", "passMm", "shankMm", "shankDiameterMm"]) {
      expect([read({ ...t63, [key]: null }).operations, read({ ...t63, [key]: null }).unread.map((u) => u.why)], key).toEqual([[], ["failed"]]);
    }
    for (const key of ["topMm", "stepdownMm"]) expect(read({ ...t63, strategy: "adaptive", [key]: undefined }).operations, key).toEqual([]);
    expect(read({ ...t63, strategy: "adaptive2d", topMm: 0 }).operations).toEqual([]); // a top height that can't be right
    expect(check({ ...t63, fluteMm: 0 })[0].text).toContain("no flute length");
    for (const why of ["tilts", "control", "cycle", "no cuts", "part", "slow", "failed"]) {
      const r = read({ ...t63, why });
      expect([r.operations.length, depthFindings(r)[0].text.startsWith("Not checked")], why).toEqual([0, true]);
    }
    expect(read({ operation: "x", why: "part" }).unread).toEqual([{ setup: "?", operation: "x", why: "part" }]);
  });
});

describe("taps", () => {
  // As they're in the library: T130 4-40, T135 1/4-20 form, T138 1/2-13, T146 M12.
  const t130: TapDepth = { setup: "Op 1", operation: "Tap", toolNumber: 130, kind: "tap", holeMm: 2.2098, depthMm: 14.3, above: [[14.3002, 3.5814]] };
  const t135: TapDepth = { ...t130, toolNumber: 135, holeMm: 5.715, above: [[17, 4.826], [30, 4.826], [30, 6.4770], [55.4, 6.4770], [55.4, 4.826]] };

  it("may go past their threads, up to where they're thicker than the hole", () => {
    expect(check(t130)).toEqual([]);
    expect(one({ ...t130, depthMm: 15 })).toEqual([["danger", "Goes 15.0 mm deep. The tap is 3.6 mm thick from 14.3 mm up, and its hole is only about 2.2 mm."]]);
    expect(check({ ...t135, depthMm: 30 })).toEqual([]);
    expect(one({ ...t135, depthMm: 31 })[0]).toEqual(["danger", expect.stringContaining("6.5 mm thick from 30.0 mm up")]);
  });

  it("have no limit when the shank fits in the hole, and a warning when it only just does", () => {
    expect(check({ ...t130, holeMm: 10.7462, depthMm: 50, above: [[16, 9.3218]] })).toEqual([]);
    const t146: TapDepth = { ...t130, holeMm: 10.25, above: [[18, 10.2], [28, 10.2], [28, 10.2]] };
    expect(check({ ...t146, depthMm: 18 })).toEqual([]);
    expect(one({ ...t146, depthMm: 25 })).toEqual([["warning", expect.stringContaining("10.2 mm thick from 18.0 mm up, about the size of its hole")]]);
  });
});

describe("chamfer mills, thread mills and undercutting tools", () => {
  const t90: NeckedDepth = { setup: "Op 1", operation: "Thread1", toolNumber: 90, kind: "necked", diameterMm: 6.096, edgeMm: 1.4224, hitMm: 0, hitDiameterMm: 0, partMm: 0, pastEdge: false };

  it("are red when anything above their edges would hit the part", () => {
    expect(check(t90)).toEqual([]);
    expect(one({ ...t90, hitMm: 15.875, hitDiameterMm: 6.35, partMm: 20 })).toEqual([["danger", "It's 6.3 mm thick from 15.9 mm up from the tip, and would hit the part there. The part goes 20.0 mm up."]]);
    expect(one({ ...t90, edgeMm: 2.7, pastEdge: true })).toEqual([["danger", "The chamfer goes higher than its angled edge, which is only 2.7 mm."]]);
    expect(one({ ...t90, edgeMm: 0 })[0][1]).toContain("Not checked");
  });
});

describe("what's listed", () => {
  it("puts the worst first and never passes over something it couldn't check", () => {
    const found = depthFindings({
      documentName: "Job", documentId: null, reads,
      operations: [{ ...t100, fluteMm: 0 }, { ...t100, cycle: "drilling" }, { ...t78, depthMm: 3 }],
      unread: [{ setup: "Op 1", operation: "Drill1", why: "toolpath" }, { setup: "Op 1", operation: "Drill2", why: "failed" }],
    });
    expect(found.map((f) => [f.tone, f.toolNumber, f.where])).toEqual([
      ["danger", 78, "Op 2 · Drill5"], ["warning", 100, "Op 2 · Drill5"], ["warning", 100, "Op 2 · Drill5"], ["warning", null, "Op 1 · Drill1"], ["warning", null, "Op 1 · Drill2"],
    ]);
    expect(found.filter((f) => f.text.startsWith("Not checked"))).toHaveLength(3);
  });
});

describe("the add-in's reply", () => {
  const reply = (operations: unknown[]) => parseDepths({ documentName: "Job", documentId: "urn:1", operations, unread: [] });

  it("never takes a missing value for a fine one", () => {
    expect(reply([t100]).operations).toHaveLength(1);
    for (const key of ["depthMm", "peckMm", "shoulderMm", "fluteMm", "cycle", "kind"]) {
      for (const bad of [null, undefined]) {
        const read = reply([{ ...t100, [key]: bad }]);
        expect([read.operations, depthFindings(read).map((f) => f.text)], key).toEqual([[], ["Not checked: Fusion couldn't read its depth."]]);
      }
    }
    for (const odd of [{ ...t100, peckMm: 0 }, { ...t100, depthMm: -1 }, { ...t78, tipAngle: 0 }]) expect(reply([odd]).operations).toEqual([]);
    expect(() => parseDepths({ operations: [] })).toThrow();
    expect(reply([]).reads).toEqual([]); // an add-in from before end mills
  });

  it("never takes a tap or a necked tool with a missing value for a fine one", () => {
    const tap = { setup: "Op 1", operation: "Tap", toolNumber: 130, kind: "tap", holeMm: 2.2, depthMm: 5, above: [[14.3, 3.6]] };
    const necked = { setup: "Op 1", operation: "Thread", toolNumber: 90, kind: "necked", diameterMm: 6, edgeMm: 1.4, hitMm: 0, hitDiameterMm: 0, partMm: 0, pastEdge: false };
    for (const row of [tap, necked]) {
      expect(reply([row]).operations).toHaveLength(1);
      for (const key of Object.keys(row).filter((k) => !["setup", "operation", "kind"].includes(k))) {
        expect(reply([{ ...row, [key]: null }]), key).toMatchObject({ operations: [], unread: [{ why: "failed" }] });
      }
    }
    for (const odd of [{ ...tap, holeMm: 0 }, { ...tap, above: [] }, { ...tap, above: [[14.3, 0]] }]) expect(reply([odd]).operations).toEqual([]);
    expect(reply([{ ...tap, holes: 0, depthMm: undefined }]).unread[0].why).toBe("no cycle");
    expect(reply([{ ...necked, why: "slow" }]).unread[0].why).toBe("slow");
  });

  it("still shows red when only something its rule doesn't need is missing", () => {
    const read = reply([{ ...t100, cycle: "drilling", depthMm: 30, peckMm: null, tipAngle: null, shaftMm: null }]);
    expect(depthFindings(read).map((f) => f.tone)).toEqual(["danger"]);
  });

  it("says so when a drill is used without a drilling cycle", () => {
    const chamfer = { ...t78, holes: 0, cycle: undefined, depthMm: undefined, peckMm: undefined };
    expect(depthFindings(reply([chamfer])).map((f) => [f.where, f.text])).toEqual([["Op 2 · Drill5", "Not checked: it doesn't use a drilling cycle."]]);
  });

  it("counts and lists an operation once, however often it was posted", () => {
    const read = reply([{ ...t100, depthMm: 25 }, { ...t100, depthMm: 25 }]);
    expect([operationsRead(read), depthFindings(read)]).toEqual([1, [expect.objectContaining({ toolNumber: 100 })]]);
  });
});

describe("numberShown", () => {
  const tools = [{ documentToolNumber: 7, toolNumber: 112 }, { documentToolNumber: 9, toolNumber: 7 }, { documentToolNumber: 53, toolNumber: 53 }, { documentToolNumber: 3, toolNumber: 2 }, { documentToolNumber: 3, toolNumber: 4 }];
  it("shows what the plan makes of the document's number until it's written", () => {
    expect([7, 53, 3, 60].map((n) => numberShown(n, tools, false))).toEqual(["T7 → T112", "T53", "T3 in Fusion", "T60 in Fusion"]);
    expect(numberShown(7, tools, true)).toBe("T7");
  });
});
