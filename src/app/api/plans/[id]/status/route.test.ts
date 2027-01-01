import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockStart, mockClose, mockCancelDraft, mockGetPlan, mockGetSession } = vi.hoisted(() => ({
  mockStart: vi.fn(),
  mockClose: vi.fn(),
  mockCancelDraft: vi.fn(),
  mockGetPlan: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/changeover/store", () => ({ startLoading: mockStart, closePlan: mockClose, cancelDraft: mockCancelDraft, getPlan: mockGetPlan }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const ctx = (id = "p1") => ({ params: Promise.resolve({ id }) });
const post = (body: unknown, id = "p1") =>
  POST(new NextRequest(`http://localhost/api/plans/${id}/status`, { method: "POST", body: JSON.stringify(body) }), ctx(id));

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockStart.mockResolvedValue({ ok: true });
  mockClose.mockResolvedValue({ ok: true });
});

describe("POST /api/plans/[id]/status", () => {
  it("starts loading, closes as done, or cancels", async () => {
    expect((await post({ action: "start" })).status).toBe(200);
    expect(mockStart).toHaveBeenCalledWith("p1");
    await post({ action: "close" });
    expect(mockClose).toHaveBeenLastCalledWith("p1", "DONE");
    await post({ action: "cancel" });
    expect(mockClose).toHaveBeenLastCalledWith("p1", "CANCELLED");
  });

  it("cancels a draft for Check again, and passes on that it had already started", async () => {
    mockCancelDraft.mockResolvedValue({ ok: false, status: 409, error: "This changeover has started." });
    const res = await post({ action: "cancelDraft" });
    expect(res.status).toBe(409);
    expect(mockCancelDraft).toHaveBeenCalledWith("p1");
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("passes the store's refusal through", async () => {
    mockStart.mockResolvedValue({ ok: false, status: 409, error: "Only a draft plan can start loading." });
    const res = await post({ action: "start" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/draft/);
  });

  it("returns 400 for a bad action and 401 without a session", async () => {
    expect((await post({ action: "send-to-machine" })).status).toBe(400);
    mockGetSession.mockResolvedValue(null);
    expect((await post({ action: "start" })).status).toBe(401);
    expect(mockStart).not.toHaveBeenCalled();
  });
});
