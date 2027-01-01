import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RawPreset } from "./presets";
import type { PendingChange } from "./store";

const m = vi.hoisted(() => ({ capture: vi.fn(), script: vi.fn(), pending: vi.fn(), sync: vi.fn(), followed: vi.fn(), update: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { cuttingData: { updateMany: m.update } } }));
vi.mock("@/lib/fusion/capture", () => ({ captureStandardTools: m.capture }));
vi.mock("@/lib/fusion/run-script", () => ({ runFusionScript: m.script }));
vi.mock("./store", async () => {
  const { createHash } = await import("node:crypto");
  return { feedsOverview: async () => ({ pending: await m.pending(), followed: m.followed() }), isSending: () => false, setSending: () => {}, SENDING: "", syncFeeds: m.sync, toolsIn: () => new Map(), changesKey: (c: PendingChange[]) => createHash("sha256").update(JSON.stringify(c.map((x) => [x.line.id, x.change]))).digest("hex") };
});
vi.mock("node:fs", async (real) => ({ ...(await real<typeof import("node:fs")>()), mkdirSync: vi.fn(), writeFileSync: m.write, readdirSync: () => [], rmSync: vi.fn() }));

import { jobFor, sendChanges } from "./send";
import { changesKey } from "./store";

const cut = { rpm: 5000, surfaceMPerMin: null, feedPerToothMm: 0.05, feedMmPerMin: null, plungePerRevMm: null, plungeMmPerMin: 500, rampMmPerMin: null, retractMmPerMin: null, coolant: "flood" };
const change = (id: string, kind: "add" | "change" | "remove", url = "cloud://T/Mills", guid = "t1") =>
  ({
    rtaId: "r",
    rtaNumber: 39,
    rtaName: "Mill",
    line: { ...cut, id, presetName: `NF ${id}`, fusionPresetGuid: kind === "add" ? null : `p-${id}` },
    tool: { url, guid, library: url.slice(10), type: "flat end mill", unit: "MM", presets: [{ guid: "p-a", name: "NF a" }] as RawPreset[] },
    change: { kind },
    cut,
  }) as unknown as PendingChange;

const three = [change("a", "change"), change("b", "add"), change("c", "remove", "cloud://T/Drills", "t2")];
const snapshot = { libraries: [{ url: "cloud://T/Mills", version: 37, tools: [{ guid: "t1" }] }, { url: "cloud://T/Drills", version: 37, tools: [{ guid: "t2" }] }] };

beforeEach(() => {
  vi.clearAllMocks();
  m.capture.mockResolvedValue({ snapshot });
  m.sync.mockResolvedValue({ added: 0, updated: 0 });
  m.followed.mockReturnValue([]);
});

describe("jobFor", () => {
  it("puts the changes together by library and tool, with the presets as they were read", () => {
    const job = jobFor(three);
    expect(job.map((l) => l.url)).toEqual(["cloud://T/Mills", "cloud://T/Drills"]);
    expect(job[0].tools).toEqual([
      {
        guid: "t1",
        expect: [{ guid: "p-a", name: "NF a" }],
        change: [{ guid: "p-a", name: "NF a", values: [["tool_spindleSpeed", "5000 rpm"], ["tool_feedPerTooth", "0.05 mm"], ["tool_feedPlunge", "500 mmpm"], ["tool_coolant", "'flood'"]] }],
        add: [expect.objectContaining({ line: "b", name: "NF b" })],
        remove: [],
      },
    ]);
    expect(job[1].tools[0].remove).toEqual(["p-c"]);
  });
});

describe("sendChanges", () => {
  it("sends nothing when the list isn't the one that was looked at", async () => {
    m.pending.mockResolvedValue(three);
    expect(await sendChanges({ rtaId: "r" }, "0".repeat(64))).toMatchObject({ ok: false, status: 409 });
    expect(m.script).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });

  it("sends one RTA's changes and leaves the others waiting", async () => {
    const other = { ...change("x", "change", "cloud://T/Saws", "t9"), rtaId: "other" };
    m.pending.mockResolvedValueOnce([other, ...three]).mockResolvedValueOnce([other]);
    m.script.mockResolvedValue({ ok: true, added: {}, presets: {} });
    expect(await sendChanges({ rtaId: "r" }, changesKey(three))).toMatchObject({ ok: true, sent: 3, problems: [] });
    expect(m.script.mock.calls.some(([script]) => script.includes("cloud://T/Saws"))).toBe(false);
  });

  it("sends everything in the libraries asked for, of every RTA, and nothing else", async () => {
    const other = { ...change("x", "change", "cloud://T/Mills", "t9"), rtaId: "other" };
    const all = [other, ...three];
    const mills = all.filter((c) => c.tool.url === "cloud://T/Mills");
    m.pending.mockResolvedValueOnce(all).mockResolvedValueOnce([three[2]]);
    m.script.mockResolvedValue({ ok: true, added: {}, presets: {} });
    expect(await sendChanges({ libraries: ["cloud://T/Mills"] }, changesKey(mills))).toMatchObject({ ok: true, sent: 3, problems: [] });
    expect(m.script).toHaveBeenCalledTimes(1);
    expect(m.script.mock.calls[0][0]).toContain("cloud://T/Mills");
  });

  it("sends nothing when another change came in since the page was opened", async () => {
    const other = { ...change("x", "change", "cloud://T/Mills", "t9"), rtaId: "other" };
    m.pending.mockResolvedValueOnce([other, ...three]);
    expect(await sendChanges({ libraries: ["cloud://T/Mills", "cloud://T/Drills"] }, changesKey(three))).toMatchObject({ ok: false, status: 409 });
    expect(m.script).not.toHaveBeenCalled();
  });

  it("copies the libraries before it writes, and keeps the guids of new presets", async () => {
    m.pending.mockResolvedValueOnce(three).mockResolvedValueOnce([]);
    const order: string[] = [];
    m.write.mockImplementation((f: string, text: string) => order.push(`copy ${f.split("/").at(-1)} v${JSON.parse(text).version}`));
    m.script.mockImplementation(async () => (order.push("write"), { ok: true, added: order.length === 3 ? { b: "new-guid" } : {}, presets: {} }));
    const r = await sendChanges({ rtaId: "r" }, changesKey(three));
    expect(order).toEqual(["copy T - Mills.json v37", "copy T - Drills.json v37", "write", "write"]);
    expect(r).toMatchObject({ ok: true, sent: 3, problems: [] });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "b" }, data: { fusionPresetGuid: "new-guid" } });
    expect(m.script.mock.calls.every(([, o]) => o.write === true)).toBe(true);
  });

  it("refuses without a copy to go back to", async () => {
    m.pending.mockResolvedValue(three);
    m.capture.mockResolvedValue({ snapshot: { libraries: [{ url: "cloud://T/Mills", tools: [] }] } });
    await expect(sendChanges({ rtaId: "r" }, changesKey(three))).rejects.toThrow("No copy");
    expect(m.script).not.toHaveBeenCalled();
  });

  it("stops when it can't tell what Fusion did, and says what wasn't sent", async () => {
    m.pending.mockResolvedValueOnce(three).mockResolvedValueOnce(three);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    m.script.mockRejectedValueOnce(new Error("Fusion fell over"));
    const r = await sendChanges({ rtaId: "r" }, changesKey(three));
    quiet.mockRestore();
    expect(m.script).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: true, sent: 0, problems: [expect.stringMatching(/Mills: .*data\/fusion-backups/), "Not sent: Drills."] });
  });

  it("counts what Fusion has after all when its answer was lost", async () => {
    m.pending.mockResolvedValueOnce(three).mockResolvedValueOnce([three[2]]);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    m.script.mockRejectedValueOnce(new Error("timed out"));
    const r = await sendChanges({ rtaId: "r" }, changesKey(three));
    quiet.mockRestore();
    expect(r).toMatchObject({ ok: true, sent: 2 });
  });

  it("says so when Fusion kept another number, though the line followed it", async () => {
    m.pending.mockResolvedValueOnce(three).mockResolvedValueOnce([]);
    m.followed.mockReturnValueOnce([]).mockReturnValueOnce([three[0]]);
    m.script.mockResolvedValue({ ok: true, added: {}, presets: {} });
    expect(await sendChanges({ rtaId: "r" }, changesKey(three))).toMatchObject({ sent: 2, problems: [expect.stringContaining("Fusion didn't take it")] });
  });

  it("goes on when a library was left as it was", async () => {
    m.pending.mockResolvedValueOnce(three).mockResolvedValueOnce([three[0], three[1]]);
    m.script.mockResolvedValueOnce({ ok: false, reason: "No.", putBack: true }).mockResolvedValueOnce({ ok: true, added: {}, presets: {} });
    expect(await sendChanges({ rtaId: "r" }, changesKey(three))).toMatchObject({ ok: true, sent: 1, problems: ["Mills: No. Nothing in it was changed."] });
  });

  it("still says what was sent and where the copy is when Fusion closes right after", async () => {
    m.pending.mockResolvedValueOnce(three);
    m.script.mockResolvedValue({ ok: true, added: {}, presets: {} });
    m.capture.mockResolvedValueOnce({ snapshot }).mockRejectedValueOnce(new Error("gone"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await sendChanges({ rtaId: "r" }, changesKey(three));
    quiet.mockRestore();
    expect(r).toMatchObject({ ok: true, sent: 3, backup: expect.stringContaining("fusion-backups"), problems: [expect.stringContaining("Reading Fusion back")] });
  });
});
