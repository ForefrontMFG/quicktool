import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { csvFile, parseToolCsv } from "./csv";

const HEAD = "tool,pocket,length_mm";

describe("parseToolCsv", () => {
  it("reads tools in the spindle, a pocket and out of the changer", () => {
    const tools = parseToolCsv(`\uFEFFTool,Pocket,Length_mm,length_wear_mm,type\r\n1,spindle,120.5,-0.01,"Drill"\r\n2,14,98.25,,\r\n3,,0,,\r\n`);
    expect(tools.map((t) => [t.toolNumber, t.pocket, t.lengthMm, t.lengthWearMm, t.toolType])).toEqual([
      [1, "SPINDLE", 120.5, -0.01, "Drill"],
      [2, 14, 98.25, 0, ""],
      [3, null, 0, 0, ""],
    ]);
  });

  it.each([
    ["a missing column", "tool,pocket\n1,2", "no column length_mm"],
    ["a missing length, which isn't 0", `${HEAD}\n1,2,`, "Line 2 of the tool file has no number for length_mm"],
    ["a length that isn't a number", `${HEAD}\n1,2,abc`, "no number for length_mm"],
    ["a tool twice", `${HEAD}\n1,2,100\n1,3,100`, "T1 a second time"],
    ["a strange pocket", `${HEAD}\n1,A4,100`, 'pocket "a4"'],
    ["a tool that isn't a whole number", `${HEAD}\n1.5,2,100`, "whole number"],
    ["no tools", HEAD, "no tools"],
  ])("refuses %s", (_why, text, message) => {
    expect(() => parseToolCsv(text)).toThrow(new RegExp(message, "i"));
  });
});

/** A row for every number the test machine has, but not the ones in `without`. */
const all = (...without: number[]) =>
  [HEAD, ...Array.from({ length: 200 }, (_, i) => i + 1).filter((t) => !without.includes(t)).map((t) => `${t},,0`)].join("\n");

describe("csvFile", () => {
  let dir = "";
  beforeAll(() => void (dir = mkdtempSync(path.join(tmpdir(), "quicktool-"))));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("reads the file, and refuses one that's old or gone", async () => {
    const file = path.join(dir, "tools.csv");
    writeFileSync(file, all());
    expect((await csvFile.read({ host: file, port: 0 })).tools).toHaveLength(200);
    const old = new Date(Date.now() - 13 * 3600_000);
    utimesSync(file, old, old);
    await expect(csvFile.read({ host: file, port: 0 })).rejects.toThrow("more than 12 hours old");
    await expect(csvFile.read({ host: path.join(dir, "gone.csv"), port: 0 })).rejects.toThrow("Can't read the tool file");
  });

  it("refuses a file that leaves tools out: one that turns up later wouldn't be noticed", async () => {
    const file = path.join(dir, "some.csv");
    writeFileSync(file, all(23));
    await expect(csvFile.read({ host: file, port: 0 })).rejects.toThrow("no row for T23. It needs one for every number up to T200");
    writeFileSync(file, all(4, 5, 6, 7, 8));
    await expect(csvFile.read({ host: file, port: 0 })).rejects.toThrow("no row for T4, T5, T6 and 2 more");
  });
});
