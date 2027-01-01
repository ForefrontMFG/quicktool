import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { haasPocket, parseCurrent } from "./haas-mtconnect";
import { parsePocket, pocketLabel } from "./types";

// The shape of a real reply, with made-up tools.
const whole = readFileSync(path.join(import.meta.dirname, "fixtures/haas-current.xml"), "utf8");

function xml(items: Record<string, string>): string {
  const body = Object.entries(items)
    .map(([id, v]) => `<Message dataItemId="${id}" timestamp="2026-01-01T00:00:00Z" sequence="1" name="${id}">${v}</Message>`)
    .join("\n");
  return `<MTConnectStreams><Streams><DeviceStream>${body}</DeviceStream></Streams></MTConnectStreams>`;
}

const table = (over: Record<string, string> = {}) =>
  xml({
    toolid: "1,2,3",
    pocket: "1,0,-101",
    tooltype: "PROBE,SHELL_MILL,END_MILL",
    lengthgeo: "138.277,183.152,164.219",
    lengthwear: "0.0,0.012,0.0",
    diamgeo: "0.0,0.0,-0.025",
    diamwear: "0.0,-0.034,0.0",
    actualdiam: "0.0,0.0,4.75",
    ...over,
  });

describe("parseCurrent", () => {
  it("reads every tool number with pocket, lengths and wear", () => {
    const r = parseCurrent(table());
    expect(r.tools).toEqual([
      { toolNumber: 1, pocket: 1, toolType: "PROBE", lengthMm: 138.277, lengthWearMm: 0, diameterGeometryMm: 0, diameterWearMm: 0, actualDiameterMm: 0 },
      { toolNumber: 2, pocket: "SPINDLE", toolType: "SHELL_MILL", lengthMm: 183.152, lengthWearMm: 0.012, diameterGeometryMm: 0, diameterWearMm: -0.034, actualDiameterMm: 0 },
      { toolNumber: 3, pocket: null, toolType: "END_MILL", lengthMm: 164.219, lengthWearMm: 0, diameterGeometryMm: -0.025, diameterWearMm: 0, actualDiameterMm: 4.75 },
    ]);
  });

  it("rounds off float noise from the control (80.80399999999997)", () => {
    expect(parseCurrent(table({ lengthgeo: "80.80399999999997,0,0" })).tools[0].lengthMm).toBe(80.804);
  });

  it("reads machine status, treating UNAVAILABLE as unknown", () => {
    const r = parseCurrent(xml({ ...Object.fromEntries(Object.entries({ toolid: "1", pocket: "-101", tooltype: "X", lengthgeo: "0", lengthwear: "0", diamgeo: "0", diamwear: "0", actualdiam: "0" })), avail: "AVAILABLE", mode: "AUTOMATIC", rstat: "UNAVAILABLE", ncprog: "O01234.nc" }));
    expect(r).toMatchObject({ availability: "AVAILABLE", controllerMode: "AUTOMATIC", runStatus: null, program: "O01234.nc" });
  });

  it("names the data item that's missing", () => {
    expect(() => parseCurrent("<MTConnectStreams/>")).toThrow(/TOOL_ASSET_ID/);
  });

  it("reads a whole reply: 200 tool numbers, one in the spindle and every pocket full", () => {
    const r = parseCurrent(whole);
    expect(r.tools).toHaveLength(200);
    expect(r.tools.map((t) => t.toolNumber)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    expect(r.tools[100]).toMatchObject({ toolNumber: 101, pocket: "SPINDLE", lengthMm: 150.125 });
    expect(r.tools[0]).toMatchObject({ toolNumber: 1, toolType: "PROBE" });
    expect(r.tools.filter((t) => typeof t.pocket === "number")).toHaveLength(30);
    expect(r.availability).toBe("AVAILABLE");
  });
});

describe("parseCurrent: a control that doesn't report every length", () => {
  const MSG = "The control didn't report every tool's length.";

  it.each(["lengthgeo", "lengthwear", "diamwear"])("throws when %s is UNAVAILABLE, instead of reading every offset as cleared", (id) => {
    expect(() => parseCurrent(table({ [id]: "UNAVAILABLE" }))).toThrow(MSG);
  });

  it.each([
    ["a blank value in the list", "138.277,,164.219"],
    ["a word in the list", "138.277,UNAVAILABLE,164.219"],
    ["a list that is too short", "138.277,183.152"],
    ["an empty list", ""],
    ["a value that isn't finite", "138.277,Infinity,164.219"],
  ])("throws for %s", (_why, lengths) => {
    expect(() => parseCurrent(table({ lengthgeo: lengths }))).toThrow(MSG);
    expect(() => parseCurrent(table({ lengthwear: lengths.replaceAll("138.277", "0") }))).toThrow(MSG);
    expect(() => parseCurrent(table({ diamwear: lengths.replaceAll("138.277", "0") }))).toThrow(MSG);
  });

  it("throws for an empty or unavailable tool list", () => {
    expect(() => parseCurrent(table({ toolid: "" }))).toThrow(/tool list/);
    expect(() => parseCurrent(table({ toolid: "UNAVAILABLE" }))).toThrow(/tool list/);
  });

  it("still reads a real 0 and negative wear", () => {
    const r = parseCurrent(table({ lengthgeo: "0,0,0", lengthwear: "-0.2,0,0.0", diamwear: "0,0,0" }));
    expect(r.tools.map((t) => [t.lengthMm, t.lengthWearMm])).toEqual([[0, -0.2], [0, 0], [0, 0]]);
  });
});

describe("pockets", () => {
  it.each([
    ["0", "SPINDLE"],
    ["-101", null],
    ["12", 12],
    ["", null],
    ["x", null],
  ] as const)("the control's %s → %s", (raw, want) => {
    expect(haasPocket(raw)).toBe(want);
  });

  it.each([
    ["SPINDLE", "SPINDLE"],
    ["12", 12],
    ["0", null],
    [null, null],
  ] as const)("stored %s → %s", (stored, want) => {
    expect(parsePocket(stored)).toBe(want);
  });

  it("labels them", () => {
    expect([pocketLabel("SPINDLE"), pocketLabel(4), pocketLabel(null)]).toEqual(["Spindle", "Pocket 4", "Not in changer"]);
  });
});
