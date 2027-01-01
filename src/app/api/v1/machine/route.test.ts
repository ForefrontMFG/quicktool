import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockLoadMachine, mockLoadView, mockGetSession } = vi.hoisted(() => ({ mockLoadMachine: vi.fn(), mockLoadView: vi.fn(), mockGetSession: vi.fn() }));
vi.mock("@/lib/machine/load", () => ({ loadMachine: mockLoadMachine, loadMachineView: mockLoadView }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { buildMachineView } from "@/lib/machine/view";
import { GET } from "./route";

const get = () => GET(new NextRequest("http://localhost/api/v1/machine"), { params: Promise.resolve({}) });

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockLoadMachine.mockResolvedValue({ id: "m1", name: "Mill 1", runStatus: null, program: null, lastGoodPollAt: null, stale: true, pocketCount: 30, lengthMatchTolMm: { toNumber: () => 0.05 } });
  mockLoadView.mockResolvedValue(buildMachineView([], 30, 0.05));
});

describe("GET /api/v1/machine", () => {
  it("returns the summary and says when the reading is old", async () => {
    expect(await (await get()).json()).toMatchObject({ name: "Mill 1", stale: true, tools: [], lastReadAt: null });
  });

  it("returns 409 without a machine and 401 without a session", async () => {
    mockLoadMachine.mockResolvedValue(null);
    expect((await get()).status).toBe(409);
    mockGetSession.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });
});
