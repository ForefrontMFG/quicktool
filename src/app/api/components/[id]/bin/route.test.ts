import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { bins, mockGetSession } = vi.hoisted(() => ({
  bins: { takeBin: vi.fn(), handOver: vi.fn(), keepStocking: vi.fn(), stopStocking: vi.fn() },
  mockGetSession: vi.fn(),
}));
vi.mock("@/lib/bins", () => bins);
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/components/c1/bin", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "c1" }) });
const take = { action: "take", bin: 171, holder: 171, useUpFirst: false };

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  for (const f of Object.values(bins)) f.mockResolvedValue({ ok: true, bin: 171 });
});
const called = () => Object.values(bins).filter((f) => f.mock.calls.length > 0);

describe("POST /api/components/[id]/bin", () => {
  it.each([
    [take, bins.takeBin],
    [{ action: "used-up" }, bins.handOver],
    [{ action: "keep" }, bins.keepStocking],
    [{ action: "stop" }, bins.stopStocking],
  ])("runs %j", async (body, fn) => {
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bin: 171 });
    expect(called()).toEqual([fn]);
    expect(fn.mock.calls[0][0]).toBe("c1");
  });

  it("passes a refusal on in plain words", async () => {
    bins.takeBin.mockResolvedValue({ ok: false, status: 409, error: "Bin 171 is held for CT #210." });
    const res = await post(take);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Bin 171 is held for CT #210." });
  });

  // `holder` has to be there: without it nobody said which cutter they saw in the bin.
  it.each([[{}], [{ action: "zap" }], [{ ...take, bin: 0 }], [{ ...take, bin: 1.5 }], [{ ...take, holder: undefined }], [{ ...take, useUpFirst: undefined }]])(
    "changes nothing for %j",
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(called()).toEqual([]);
    },
  );

  it("changes nothing without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await post(take)).status).toBe(401);
    expect(called()).toEqual([]);
  });
});
