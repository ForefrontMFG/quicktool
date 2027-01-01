import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cutOfForm, formOf, lineText, type Sent } from "./form";
import { LINE_MATERIALS } from "@/lib/materials";
import { presetNameFor, readPresetName } from "./names";
import { cutProblem } from "./limits";
import { cutFromPreset, differences, feedsOf, parseRate, presetExpressions, presetTools, valuesOfCut, valuesOfPreset } from "./presets";

const snapshot = JSON.parse(readFileSync("data/sample/standard-tools.json", "utf8"));
const tools = [...presetTools(snapshot, {}).values()];
const each = tools.flatMap((tool) => tool.presets.map((p) => ({ tool, p })));

const mill = { type: "flat end mill", diameterMm: 12.7, flutes: 3 };
const line = { rpm: null, surfaceMPerMin: null, feedPerToothMm: null, feedMmPerMin: null, plungePerRevMm: null, plungeMmPerMin: null, rampMmPerMin: null, retractMmPerMin: null, coolant: "flood" };

describe("the presets in the sample tools", () => {
  it("are all read, except the probe's", () => {
    expect(each.length).toBeGreaterThan(15);
    expect(tools.some((t) => t.type === "probe" || t.type === "holder")).toBe(false);
  });

  it("come out of a line the way they went in", () => {
    const off = each.filter(({ tool, p }) => differences(valuesOfPreset(tool, p), valuesOfCut(tool, p.name, cutFromPreset(tool, p))).length > 0);
    expect(off.map((o) => `${o.tool.description}: ${o.p.name}`)).toEqual([]);
  });

  it("don't change when a form is saved without touching it", () => {
    const off = each.filter(({ tool, p }) => {
      const cut = cutFromPreset(tool, p);
      const has = feedsOf(tool.type);
      const f = formOf({ ...cut, material: null, operation: null, depthMm: null, widthMm: null, notes: null }, tool.type);
      const n = (s: string) => (s === "" ? null : Number(s));
      const pair = <T extends { by: string; value: string }>(e: T) => (e.value === "" ? null : { by: e.by, value: Number(e.value) });
      const sent = {
        speed: pair(f.speed),
        feed: has.cut ? pair(f.feed) : null,
        plunge: has.plunge ? pair(f.plunge) : null,
        ramp: n(f.ramp),
        retract: n(f.retract),
        depth: null,
        width: null,
        coolant: f.coolant,
      } as Sent;
      return differences(valuesOfPreset(tool, p), valuesOfCut(tool, p.name, cutOfForm(sent))).length > 0;
    });
    expect(off.map((o) => `${o.tool.description}: ${o.p.name}`)).toEqual([]);
  });
});

describe("cutProblem", () => {
  const good = { ...line, rpm: 10000, feedPerToothMm: 0.05, plungeMmPerMin: 1524, rampMmPerMin: 1016 };
  it("has nothing against any preset in the sample tools", () => {
    expect(each.flatMap(({ tool, p }) => cutProblem(cutFromPreset(tool, p), tool, null) ?? [])).toEqual([]);
  });
  it.each([
    [{}, null],
    [{ rampMmPerMin: null }, "Fill in the ramp."],
    [{ plungeMmPerMin: null }, "Fill in the plunge."],
    [{ rpm: null }, "Fill in the speed."],
    [{ feedPerToothMm: 60 * 25.4 }, "That feed per tooth is too big. Is it per minute?"],
    [{ feedPerToothMm: 5 }, "That comes to 150000 mm/min. Check the feeds."],
    [{ rpm: 120000 }, "That comes to 120,000 rpm. Check the speed."],
  ])("%j", (over, says) => expect(cutProblem({ ...good, ...over }, mill, null)).toBe(says));

  it("lets a small tool ask for more rpm than the machine has, and catches a slip", () => {
    const small = { ...mill, diameterMm: 1 };
    const wants = (surfaceMPerMin: number) => ({ ...good, rpm: null, surfaceMPerMin });
    expect(cutProblem(wants(200), small, 11500)).toBeNull();
    expect(cutProblem(wants(200), small, null)).toBe("That comes to 63,662 rpm. Check the speed.");
    expect(cutProblem(wants(9000), mill, 11500)).toBe("That surface speed is too high. Is it rpm?");
    expect(cutProblem({ ...good, rpm: 120000 }, mill, 11500)).toBe("That comes to 120,000 rpm. Check the speed.");
    expect(cutProblem({ ...good, rpm: 15000 }, mill, 11500)).toContain("isn't run over 11,500 rpm");
    expect(cutProblem({ ...wants(200), feedPerToothMm: null, feedMmPerMin: 2500 }, small, 11500)).toContain("Give the feed per tooth");
    expect(cutProblem({ ...wants(200), feedPerToothMm: null, feedMmPerMin: 2500 }, mill, 11500)).toBeNull();
  });
});

describe("parseRate", () => {
  it.each([
    ["600 fpm", 182.88],
    ["200 mpm", 200],
    ["60 in/min", 1524],
    ["60 inpm", 1524],
    [".3 mm", 0.3],
    ["0.002 in", 0.0508],
    ["11500 rpm", 11500],
    ["tool_diameter * 2", null],
    ["11500.", null],
    [undefined, null],
  ])("%s", (text, is) => expect(parseRate(text)).toBe(is));
});

describe("valuesOfCut", () => {
  it("works the speed out from the surface speed and the feed from the teeth", () => {
    const v = valuesOfCut(mill, "NF", { ...line, surfaceMPerMin: 182.88, feedPerToothMm: 0.0508 });
    expect(v.rpm).toBeCloseTo(4583.66, 1);
    expect(v.feed! / 25.4).toBeCloseTo(27.5, 1);
  });
  it("gives a tap only a speed", () => {
    expect(valuesOfCut({ type: "tap right hand", diameterMm: 6, flutes: 4 }, "NF", { ...line, rpm: 500, feedPerToothMm: 1, rampMmPerMin: 1 })).toEqual({ name: "NF", rpm: 500, feed: null, plunge: null, ramp: null, retract: null, coolant: "flood" });
  });
});

describe("presetExpressions", () => {
  it("sets the speed before the feeds and the plunge before the ramp, with units on all of them", () => {
    expect(presetExpressions(mill, { ...line, surfaceMPerMin: 182.88, feedPerToothMm: 0.0508, plungeMmPerMin: 1524, rampMmPerMin: 1016 }, "INCH")).toEqual([
      ["tool_surfaceSpeed", "600 fpm"],
      ["tool_feedPerTooth", "0.002 in"],
      ["tool_feedPlunge", "60 inpm"],
      ["tool_feedRamp", "40 inpm"],
      ["tool_coolant", "'flood'"],
    ]);
  });
  it("gives a drill its feed per rev", () => {
    expect(presetExpressions({ type: "drill" }, { ...line, rpm: 5000, plungePerRevMm: 0.25, retractMmPerMin: 1000, feedPerToothMm: 9 }, "MM").map((e) => e.join(" "))).toEqual([
      "tool_spindleSpeed 5000 rpm",
      "tool_feedPerRevolution 0.25 mm",
      "tool_feedRetract 1000 mmpm",
      "tool_coolant 'flood'",
    ]);
  });
});

describe("preset names", () => {
  it.each([
    ["NF Roughing", "Non-Ferrous/Non-Ferrous Roughers", "Non-Ferrous", "Roughing"],
    ["Finishing F", "Ferrous/Ferrous Finishers", "Ferrous", "Finishing"],
    ["SS", "Drills", "Stainless", null],
    ["Stainless/Ti", "Drills", "Stainless", null],
    ["Stainless Steel Roughing", "Drills", "Stainless", "Roughing"],
    ["Aluminum Finishing", "Drills", "Non-Ferrous", "Finishing"],
    ["Steel", "Non-Ferrous/Reach", "Ferrous", null],
    ["Titanium Roughing", "Ferrous/Ferrous Roughers", null, "Titanium Roughing"],
    ["Face Finishing", "Ferrous/Ferrous Facing", "Ferrous", "Face Finishing"],
    ["Side Finishing - Fine", "Non-Ferrous/Non-Ferrous Finishers", "Non-Ferrous", "Side Finishing - Fine"],
    ["F Low Carbon", "Drills", "Low Carbon", null],
    ["F Pre-Hard Roughing", "Ferrous/Ferrous Roughers", "Pre-Hard", "Roughing"],
    ["Prehard", "Drills", "Pre-Hard", null],
    ["Default preset", "Drills", null, null],
    ["5C Output Gear", "Thread Mills", null, "5C Output Gear"],
  ])("%s", (name, library, material, operation) => expect(readPresetName(name, library)).toEqual({ material, operation }));
  it("are made from a line's material and operation", () => {
    expect(presetNameFor("Non-Ferrous", "Roughing")).toBe("NF Roughing");
    expect(presetNameFor("Stainless", null)).toBe("SS");
    expect(presetNameFor("Pre-Hard", "Roughing")).toBe("F Pre-Hard Roughing");
    expect(presetNameFor(null, null)).toBe("Default preset");
  });
  it("read back the way they were made, whatever the library's folder says", () => {
    for (const material of LINE_MATERIALS) {
      for (const operation of [null, "Roughing"]) {
        expect(readPresetName(presetNameFor(material, operation), "Ferrous/Ferrous Roughers")).toEqual({ material, operation });
      }
    }
  });
});

describe("lineText", () => {
  it("shows an inch mill in metric", () => {
    const t = lineText({ ...line, rpm: 11500, feedPerToothMm: 0.0508, plungeMmPerMin: 1524, rampMmPerMin: 1016, depthMm: 6.35, widthMm: 2.54 }, { ...mill, diameterMm: 6.35 }, null);
    expect(t).toEqual({ speed: "11,500 rpm", surface: "229 m/min", feed: "1753 mm/min", each: "0.0508 mm / tooth", more: "Plunge 1524 mm/min · Ramp 1016 mm/min", cut: "6.35 mm deep · 2.54 mm wide", coolant: "Flood" });
  });
  it("shows a drill by its feed per rev", () => {
    const t = lineText({ ...line, surfaceMPerMin: 200, plungePerRevMm: 0.3, coolant: "tool", depthMm: null, widthMm: null }, { type: "drill", diameterMm: 10.5, flutes: 2 }, 11500);
    expect(t).toMatchObject({ speed: "6,063 rpm", surface: "200 m/min", feed: "1819 mm/min", each: "0.3 mm / rev", cut: "—", coolant: "Through tool" });
  });
});

describe("a new line", () => {
  it("starts with the standard plunge on a mill, and leaves a drill's open", () => {
    expect(formOf(null, "flat end mill").plunge).toEqual({ by: "min", value: "1000" });
    expect(formOf(null, "drill").plunge).toEqual({ by: "rev", value: "" });
    expect(formOf(null, "tap right hand").plunge.value).toBe("");
  });
});

describe("a spot drill", () => {
  const spot = { type: "spot drill", diameterMm: 10, flutes: 2 };
  const l = { ...line, surfaceMPerMin: 60, plungePerRevMm: 0.075, retractMmPerMin: 2500, feedPerToothMm: 0.2618, rampMmPerMin: 333 };
  it("shows its plunge feed, and nothing it would cut sideways with", () => {
    expect(lineText({ ...l, depthMm: null, widthMm: null }, spot, 11500)).toMatchObject({ feed: "143 mm/min", each: "0.075 mm / rev", more: "" });
  });
  it("leaves Fusion's cutting and ramp feed alone, and doesn't ask for them", () => {
    expect(presetExpressions(spot, l, "MM").map(([name]) => name)).toEqual(["tool_surfaceSpeed", "tool_feedPerRevolution", "tool_feedRetract", "tool_coolant"]);
    expect(cutProblem({ ...l, feedPerToothMm: null, rampMmPerMin: null }, spot, 11500)).toBeNull();
    expect(cutProblem({ ...l, plungePerRevMm: null }, spot, 11500)).toBe("Fill in the plunge feed.");
  });
});

describe("a drill at the machine's fastest", () => {
  it("shows what it runs at, and the surface speed it wants", () => {
    const l = { ...line, surfaceMPerMin: 200, plungePerRevMm: 0.2, depthMm: null, widthMm: null };
    const drill = { type: "drill", diameterMm: 4, flutes: 2 };
    expect(lineText(l, drill, 11500)).toMatchObject({ speed: "11,500 rpm", surface: "145 of 200 m/min", feed: "2300 mm/min", each: "0.2 mm / rev" });
    expect(lineText(l, drill, 20000)).toMatchObject({ speed: "15,915 rpm", surface: "200 m/min", feed: "3183 mm/min" });
  });
});
