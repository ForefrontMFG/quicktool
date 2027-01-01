import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockGetPlan, mockPrint, mockGetSession } = vi.hoisted(() => ({ mockGetPlan: vi.fn(), mockPrint: vi.fn(), mockGetSession: vi.fn() }));

vi.mock("@/lib/changeover/store", () => ({ getPlan: mockGetPlan }));
vi.mock("@/lib/labels/print-tag", () => ({ printChangeoverLabel: mockPrint }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST } from "./route";

const print = () => POST(new NextRequest("http://localhost/api/plans/p1/label", { method: "POST" }), { params: Promise.resolve({ id: "p1" }) });
const plan = (over: object = {}) => ({
  title: "Bracket · Op 1",
  documentName: "Bracket",
  status: "LOADING",
  createdAt: new Date("2026-12-19T18:43:49Z"),
  errors: [],
  removals: [{ toolNumber: 16, reason: "Not used by this job." }],
  lines: [{ toolNumber: 2, action: "JOB_BUILD", status: "OPEN", needsBuild: true, manualTouchOff: false, notes: [] }],
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockPrint.mockResolvedValue({ ok: true });
});

describe("POST /api/plans/[id]/label", () => {
  it("prints the changeover's steps once", async () => {
    mockGetPlan.mockResolvedValue(plan());
    expect((await print()).status).toBe(200);
    expect(mockPrint.mock.calls).toEqual([[{ job: "Bracket · Op 1", checked: "12/19 1:43 PM", started: true, steps: [["TAKE OUT", ["T16"]], ["BUILD", ["T2"]], ["LOAD", ["T2"]]] }]]);
  });

  it("passes on what the printer said", async () => {
    mockGetPlan.mockResolvedValue(plan());
    mockPrint.mockResolvedValue({ ok: false, error: "The QL-600 is off or unplugged." });
    const res = await print();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "The QL-600 is off or unplugged." });
  });

  it("prints nothing for a cancelled plan, a missing one, or without a session", async () => {
    mockGetPlan.mockResolvedValue(plan({ status: "CANCELLED" }));
    expect((await print()).status).toBe(409);
    mockGetPlan.mockResolvedValue(null);
    expect((await print()).status).toBe(404);
    mockGetSession.mockResolvedValue(null);
    expect((await print()).status).toBe(401);
    expect(mockPrint).not.toHaveBeenCalled();
  });
});
