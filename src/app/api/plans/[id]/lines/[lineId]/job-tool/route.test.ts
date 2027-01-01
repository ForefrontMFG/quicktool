import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockDecide, mockGetSession } = vi.hoisted(() => ({ mockDecide: vi.fn(), mockGetSession: vi.fn() }));

vi.mock("@/lib/changeover/keep", () => ({ decideJobTool: mockDecide }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/plans/p1/lines/l1/job-tool", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "p1", lineId: "l1" }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
});

describe("POST /api/plans/[id]/lines/[lineId]/job-tool", () => {
  it("keeps built, keeps the recipe, or discards", async () => {
    mockDecide.mockResolvedValue({ ok: true, rtaNumber: 203 });
    expect(await (await post({ choice: "built" })).json()).toEqual({ rtaNumber: 203 });
    expect(mockDecide).toHaveBeenLastCalledWith("p1", "l1", "KEPT_BUILT");
    await post({ choice: "recipe" });
    expect(mockDecide).toHaveBeenLastCalledWith("p1", "l1", "KEPT_RECIPE");
    await post({ choice: "discard" });
    expect(mockDecide).toHaveBeenLastCalledWith("p1", "l1", "DISCARDED");
  });

  it("passes refusals through; 400 for a bad choice, 401 without a session", async () => {
    mockDecide.mockResolvedValue({ ok: false, status: 409, error: "Same holder, cutter and stickout as RTA #61." });
    const res = await post({ choice: "built" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/RTA #61/);
    expect((await post({ choice: "keep" })).status).toBe(400);
    mockGetSession.mockResolvedValue(null);
    expect((await post({ choice: "discard" })).status).toBe(401);
  });
});
