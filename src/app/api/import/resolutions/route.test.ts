import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ImportPlan } from "@/lib/import/types";

const { mockUpsert, mockDeleteMany, mockLoadPlan, mockGetSession } = vi.hoisted(() => ({
  mockUpsert: vi.fn(),
  mockDeleteMany: vi.fn(),
  mockLoadPlan: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { importResolution: { upsert: mockUpsert, deleteMany: mockDeleteMany } },
}));
vi.mock("@/lib/import/load", () => ({ loadPlan: mockLoadPlan }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const plan: Pick<ImportPlan, "review"> = {
  review: [
    {
      key: "rta-number:FAN",
      kind: "rta-number",
      blocking: true,
      title: "T198 Chip Fan",
      detail: [],
      tools: [],
      options: [
        { id: "accept", label: "Give it RTA #201" },
        { id: "skip", label: "Leave it out for now" },
      ],
      suggested: "accept",
      resolution: null,
    },
  ],
};

function post(body: unknown): Promise<Response> {
  const req = new NextRequest("http://localhost/api/import/resolutions", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({}) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockLoadPlan.mockResolvedValue({ plan, summary: {} });
  mockUpsert.mockImplementation(async ({ create }) => create);
});

describe("POST /api/import/resolutions", () => {
  it("saves a choice the review item offers", async () => {
    const res = await post({ reviewKey: "rta-number:FAN", choice: "accept" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reviewKey: "rta-number:FAN", choice: "accept" });
    expect(mockUpsert).toHaveBeenCalledWith({
      where: { reviewKey: "rta-number:FAN" },
      create: { reviewKey: "rta-number:FAN", choice: "accept", note: undefined },
      update: { choice: "accept", note: undefined },
    });
  });

  it("refuses a choice the item doesn't offer", async () => {
    const res = await post({ reviewKey: "rta-number:FAN", choice: "renumber-to-5" });
    expect(res.status).toBe(400);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("returns 404 for a review item that isn't in the current import", async () => {
    const res = await post({ reviewKey: "rta-number:GONE", choice: "accept" });
    expect(res.status).toBe(404);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("clears a decision with choice null", async () => {
    const res = await post({ reviewKey: "rta-number:FAN", choice: null });
    expect(res.status).toBe(200);
    expect(mockDeleteMany).toHaveBeenCalledWith({ where: { reviewKey: "rta-number:FAN" } });
  });

  it("rejects a malformed body", async () => {
    const res = await post({ choice: "accept" });
    expect(res.status).toBe(400);
  });

  it("returns 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await post({ reviewKey: "rta-number:FAN", choice: "accept" });
    expect(res.status).toBe(401);
    expect(mockUpsert).not.toHaveBeenCalled();
  });
});
