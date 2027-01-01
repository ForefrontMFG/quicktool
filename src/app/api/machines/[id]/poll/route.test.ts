import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockFindUnique, mockPoll, mockAdopt, mockGetSession } = vi.hoisted(() => ({
  mockFindUnique: vi.fn(),
  mockPoll: vi.fn(),
  mockAdopt: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { machine: { findUnique: mockFindUnique } } }));
vi.mock("@/lib/machine/poll", () => ({ pollMachine: mockPoll, adoptControlLengths: mockAdopt }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { POST as poll } from "./route";
import { POST as adopt } from "../adopt-lengths/route";

const req = () => new NextRequest("http://localhost/api/machines/m1/poll", { method: "POST" });
const ctx = (id = "m1") => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockFindUnique.mockImplementation(async ({ where }) => (where.id === "m1" ? { id: "m1" } : null));
});

describe("POST /api/machines/[id]/poll", () => {
  it("reads the machine and reports how many changes it saw", async () => {
    mockPoll.mockResolvedValue({ ok: true, changes: [{}, {}], readAt: new Date("2026-11-02T01:00:00Z") });
    const res = await poll(req(), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ changes: 2, readAt: "2026-11-02T01:00:00.000Z" });
    expect(mockPoll).toHaveBeenCalledWith("m1");
  });

  it("returns 502 with the reason when the control can't be reached", async () => {
    mockPoll.mockResolvedValue({ ok: false, error: "Can't reach the MTConnect agent at 192.0.2.10:8082" });
    const res = await poll(req(), ctx());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/Can't reach/);
  });

  it("returns 404 for an unknown machine and 401 without a session", async () => {
    expect((await poll(req(), ctx("nope"))).status).toBe(404);
    mockGetSession.mockResolvedValue(null);
    expect((await poll(req(), ctx())).status).toBe(401);
    expect(mockPoll).not.toHaveBeenCalled();
  });
});

describe("POST /api/machines/[id]/adopt-lengths", () => {
  it("takes the control's lengths and says how many", async () => {
    mockAdopt.mockResolvedValue({ adopted: 105 });
    const res = await adopt(req(), ctx());
    expect(await res.json()).toEqual({ adopted: 105 });
  });

  it("returns 404 for an unknown machine", async () => {
    expect((await adopt(req(), ctx("nope"))).status).toBe(404);
    expect(mockAdopt).not.toHaveBeenCalled();
  });
});
