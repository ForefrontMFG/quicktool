import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockCreatePlan, mockMarkPrepared, mockClearPrepared, mockLoadMachine, mockPlanForAddIn, mockOpenPlan, mockGetSession } = vi.hoisted(() => ({
  mockCreatePlan: vi.fn(),
  mockMarkPrepared: vi.fn(),
  mockClearPrepared: vi.fn(),
  mockLoadMachine: vi.fn(),
  mockPlanForAddIn: vi.fn(),
  mockOpenPlan: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/changeover/store", () => ({ createPlan: mockCreatePlan, markPrepared: mockMarkPrepared, clearPrepared: mockClearPrepared }));
vi.mock("@/lib/machine/load", () => ({ loadMachine: mockLoadMachine }));
vi.mock("@/lib/changeover/addin", () => ({ planForAddIn: mockPlanForAddIn, openPlanForDocument: mockOpenPlan }));
vi.mock("@/lib/session", () => ({ getStaffSession: mockGetSession }));

import { GET as findOpen, POST } from "./route";
import { GET } from "./[id]/route";
import { DELETE as unprepared, POST as prepared } from "./[id]/prepared/route";

const tool = {
  guid: "11111111-1111-4111-8111-111111111111",
  type: "flat end mill",
  description: "1/4 3FL job tool",
  unit: "inches",
  geometry: { DC: 0.25, NOF: 3, LB: 1.9, OAL: 3 },
  "post-process": { number: 39 },
};
const body = { title: "Job 1 · OP1", documentName: "Job 1", documentId: "urn:1", setups: ["OP1"], tools: [{ tool, setups: ["OP1"], operations: 2 }] };
const post = (b: unknown) => POST(new NextRequest("http://localhost/api/v1/plans", { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({}) });
const added = { id: "p1", status: "DRAFT", errors: [], readyToPrepare: true, tools: [{ fusionGuid: tool.guid, documentToolNumber: 39, toolNumber: 4, action: "JOB_BUILD" }] };

beforeEach(() => {
  vi.resetAllMocks();
  mockGetSession.mockResolvedValue({ userId: "u", name: "Owner" });
  mockLoadMachine.mockResolvedValue({ id: "m1" });
  mockCreatePlan.mockResolvedValue({ id: "p1" });
  mockPlanForAddIn.mockImplementation(async (id: string) => (id === "p1" ? added : null));
});

describe("POST /api/v1/plans (Check)", () => {
  it("plans the document's tools and returns each tool's slot", async () => {
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(added);
    const input = mockCreatePlan.mock.calls[0][0];
    expect(input).toMatchObject({ machineId: "m1", title: "Job 1 · OP1", documentName: "Job 1", documentId: "urn:1", setups: ["OP1"] });
    expect(input.tools[0]).toMatchObject({ guid: tool.guid, toolNumber: 39, setups: ["OP1"], operations: 2 });
    expect(input.tools[0].stickoutMm).toBeCloseTo(48.26, 3);
  });

  it("passes on what the person says is in the machine, and refuses a length that isn't one", async () => {
    const alreadyIn = [{ lineId: "l4", toolNumber: 4, lengthMm: 138.85 }];
    const notIn = [{ fusionGuid: tool.guid, toolNumber: 2 }];
    expect((await post({ ...body, alreadyIn, notIn })).status).toBe(201);
    expect(mockCreatePlan.mock.calls[0][0]).toMatchObject({ alreadyIn, notIn });
    expect((await post({ ...body, alreadyIn: [{ ...alreadyIn[0], lengthMm: 0 }] })).status).toBe(400);
  });

  it("refuses an empty tool list, a tool without a guid, and no session", async () => {
    expect((await post({ ...body, tools: [] })).status).toBe(400);
    const bad = await post({ ...body, tools: [{ tool: { type: "drill" }, setups: [], operations: 1 }] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/Bad document tool/);
    mockGetSession.mockResolvedValue(null);
    expect((await post(body)).status).toBe(401);
    expect(mockCreatePlan).not.toHaveBeenCalled();
  });

  it("returns 409 before the machine is set up", async () => {
    mockLoadMachine.mockResolvedValue(null);
    expect((await post(body)).status).toBe(409);
  });
});

describe("GET /api/v1/plans?documentId= (the panel picks up an open plan)", () => {
  const find = (query: string) => findOpen(new NextRequest(`http://localhost/api/v1/plans${query}`), { params: Promise.resolve({}) });

  it("returns the document's open plan, or none", async () => {
    mockOpenPlan.mockImplementation(async (docId: string) => (docId === "urn:a:b&1" ? { plan: added, olderOpen: 0 } : { plan: null, olderOpen: 0 }));
    expect(await (await find(`?documentId=${encodeURIComponent("urn:a:b&1")}`)).json()).toEqual({ plan: added, olderOpen: 0 });
    expect(await (await find("?documentId=other")).json()).toEqual({ plan: null, olderOpen: 0 });
  });

  it("needs a document id and a session", async () => {
    expect((await find("")).status).toBe(400);
    mockGetSession.mockResolvedValue(null);
    expect((await find("?documentId=urn:1")).status).toBe(401);
  });
});

describe("GET /api/v1/plans/[id] (Prepare reads the slots)", () => {
  const get = (id: string) => GET(new NextRequest(`http://localhost/api/v1/plans/${id}`), { params: Promise.resolve({ id }) });

  it("returns the plan, or 404", async () => {
    expect(await (await get("p1")).json()).toEqual(added);
    expect((await get("nope")).status).toBe(404);
  });
});

describe("POST /api/v1/plans/[id]/prepared", () => {
  const mark = (id: string) => prepared(new NextRequest(`http://localhost/api/v1/plans/${id}/prepared`, { method: "POST" }), { params: Promise.resolve({ id }) });

  it("records that Prepare wrote the numbers, and refuses a closed plan", async () => {
    mockMarkPrepared.mockResolvedValue({ ok: true });
    expect((await mark("p1")).status).toBe(200);
    expect(mockMarkPrepared).toHaveBeenCalledWith("p1");
    mockMarkPrepared.mockResolvedValue({ ok: false, status: 409, error: "The plan is closed." });
    expect((await mark("p1")).status).toBe(409);
  });

  it("stops counting as prepared while Prepare writes", async () => {
    const clear = () => unprepared(new NextRequest("http://localhost/api/v1/plans/p1/prepared", { method: "DELETE" }), { params: Promise.resolve({ id: "p1" }) });
    mockClearPrepared.mockResolvedValue({ ok: true });
    expect((await clear()).status).toBe(200);
    mockClearPrepared.mockResolvedValue({ ok: false, status: 409, error: "The plan is closed." });
    expect((await clear()).status).toBe(409);
  });
});
