import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockBuilt, mockTornDown, mockTouchedOff, mockGetSession } = vi.hoisted(() => ({
  mockTouchedOff: vi.fn(),
  mockBuilt: vi.fn(),
  mockTornDown: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/builds", () => ({ markBuilt: mockBuilt, markTornDown: mockTornDown, confirmTouchOff: mockTouchedOff }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const post = (body: unknown, id = "rta52") =>
  POST(new NextRequest(`http://localhost/api/rtas/${id}/builds`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
});

describe("POST /api/rtas/[id]/builds", () => {
  it("takes an RTA apart", async () => {
    mockTornDown.mockResolvedValue({ ok: true, buildSeq: 1 });
    const res = await post({ action: "teardown" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ buildSeq: 1 });
    expect(mockTornDown).toHaveBeenCalledWith("rta52");
    expect(mockBuilt).not.toHaveBeenCalled();
  });

  it("builds it again as a new build", async () => {
    mockBuilt.mockResolvedValue({ ok: true, buildSeq: 2 });
    expect(await (await post({ action: "build" })).json()).toEqual({ buildSeq: 2 });
  });

  it("refuses a second build while one exists (no sister tools)", async () => {
    mockBuilt.mockResolvedValue({ ok: false, status: 409, error: "It's already built. Take it apart first (no sister tools)." });
    const res = await post({ action: "build" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/already built/);
  });

  it("returns 404 for an unknown RTA, 400 for a bad action, 401 without a session", async () => {
    mockTornDown.mockResolvedValue({ ok: false, status: 404, error: "Not found" });
    expect((await post({ action: "teardown" }, "nope")).status).toBe(404);
    expect((await post({ action: "explode" })).status).toBe(400);
    mockGetSession.mockResolvedValue(null);
    expect((await post({ action: "build" })).status).toBe(401);
  });
});

describe("POST /api/rtas/[id]/builds with touched-off", () => {
  it("confirms the touch-off with the length sent", async () => {
    mockTouchedOff.mockResolvedValue({ ok: true, buildSeq: 2 });
    const res = await post({ action: "touched-off", lengthMm: 112.347 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ buildSeq: 2 });
    expect(mockTouchedOff).toHaveBeenCalledWith("rta52", 112.347);
    expect(mockBuilt).not.toHaveBeenCalled();
    expect(mockTornDown).not.toHaveBeenCalled();
  });

  it("passes the refusal's reason through", async () => {
    mockTouchedOff.mockResolvedValue({ ok: false, status: 409, error: "This build isn't waiting for a touch-off." });
    const res = await post({ action: "touched-off", lengthMm: 112.347 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("This build isn't waiting for a touch-off.");
  });

  it.each([
    ["no length", { action: "touched-off" }],
    ["a zero length", { action: "touched-off", lengthMm: 0 }],
    ["a negative length", { action: "touched-off", lengthMm: -1 }],
    ["a length that isn't a number", { action: "touched-off", lengthMm: "112.347" }],
  ])("returns 400 for %s, and doesn't ask the store", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mockTouchedOff).not.toHaveBeenCalled();
  });

  it("returns 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await post({ action: "touched-off", lengthMm: 112.347 })).status).toBe(401);
    expect(mockTouchedOff).not.toHaveBeenCalled();
  });
});
