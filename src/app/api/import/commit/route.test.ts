import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockCommitPlan, mockLoadPlan, mockGetSession } = vi.hoisted(() => ({
  mockCommitPlan: vi.fn(),
  mockLoadPlan: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/import/apply", () => ({ commitPlan: mockCommitPlan }));
vi.mock("@/lib/import/load", () => ({ loadPlan: mockLoadPlan }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const call = () =>
  POST(new NextRequest("http://localhost/api/import/commit", { method: "POST" }), { params: Promise.resolve({}) });

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockLoadPlan.mockResolvedValue({ plan: { rtas: [] }, summary: {} });
});

describe("POST /api/import/commit", () => {
  it("commits the current plan and returns what was created", async () => {
    mockCommitPlan.mockResolvedValue({ rtasCreated: 1, cuttersCreated: 1, holdersCreated: 0, stillInReview: 33 });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ rtasCreated: 1, cuttersCreated: 1, holdersCreated: 0, stillInReview: 33 });
    expect(mockCommitPlan).toHaveBeenCalledWith({ rtas: [] });
  });

  it("reports a failed commit without leaking the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockCommitPlan.mockRejectedValue(new Error("unique constraint failed on secret_column"));
    const res = await call();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret_column");
  });

  it("returns 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(mockCommitPlan).not.toHaveBeenCalled();
  });
});
