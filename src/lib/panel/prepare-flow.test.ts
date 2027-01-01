import { describe, expect, it } from "vitest";
import type { DocLibraryTool, DocumentRead, PlanForPrepare, PrepareEdit } from "@/lib/changeover/prepare";
import { previewPrepare, writePrepare, type PrepareDeps } from "./prepare-flow";

const toolJson = (guid: string, n: number, extra = {}) => JSON.stringify({ guid, type: "flat end mill", "post-process": { number: n }, ...extra });
const docTool = (index: number, guid: string, n: number): DocLibraryTool => ({
  index,
  guid,
  description: `tool ${guid}`,
  toolNumber: n,
  lengthOffsetExpr: "tool_number",
  diameterOffsetExpr: "tool_number",
  compensationOffsetExpr: "tool_number",
  setups: ["Op 1"],
  json: toolJson(guid, n),
});

/** A document that behaves like Fusion: apply changes it, readLibrary reads it back. */
function fakeFusion(opts: { refuse?: boolean; throwAfter?: number; sideEffect?: boolean; switchAfter?: boolean; readFails?: boolean; markFails?: boolean } = {}) {
  const doc: DocumentRead = { documentName: "Job", documentId: "urn:1", setups: ["Op 1"], tools: [docTool(0, "a", 5), docTool(1, "b", 25)] };
  const plan: PlanForPrepare = {
    status: "DRAFT",
    errors: [],
    documentName: "Job",
    documentId: "urn:1",
    setups: ["Op 1"],
    tools: [
      { fusionGuid: "a", documentToolNumber: 5, toolNumber: 9, description: "tool a" },
      { fusionGuid: "b", documentToolNumber: 25, toolNumber: 25, description: "tool b" },
    ],
  };
  const log = { applied: [] as PrepareEdit[][], cleared: 0, marked: 0 };
  const deps: PrepareDeps = {
    plan: async () => plan,
    readLibrary: async () => {
      if (opts.readFails && log.applied.length > 0) throw new Error("Fusion didn't answer. Try again.");
      return structuredClone(doc);
    },
    apply: async (_doc, edits) => {
      log.applied.push(edits);
      if (opts.throwAfter === 0) throw new Error("Finish the open command first.");
      for (const e of edits) {
        if (opts.refuse) continue;
        const t = doc.tools[e.index];
        Object.assign(t, { toolNumber: e.to, json: toolJson(t.guid, e.to, opts.sideEffect ? { vendor: "changed" } : {}) });
      }
      if (opts.throwAfter === 1) throw new Error("Lost the connection.");
      if (opts.switchAfter) Object.assign(doc, { documentName: "Other job", documentId: "urn:2" });
      return { done: edits.map((e) => ({ index: e.index, updated: !opts.refuse })) };
    },
    clearPrepared: async () => void log.cleared++,
    markPrepared: async () => {
      if (opts.markFails) throw new Error("The plan is closed.");
      log.marked++;
    },
  };
  return { doc, plan, deps, log };
}

describe("Prepare from the panel", () => {
  it("shows the numbers without writing anything", async () => {
    const f = fakeFusion();
    const p = await previewPrepare(f.deps);
    expect(p).toMatchObject({ documentName: "Job", unchanged: 1, problems: [] });
    expect(p.edits.map((e) => [e.from, e.to])).toEqual([[5, 9]]);
    expect(f.log).toEqual({ applied: [], cleared: 0, marked: 0 });
  });

  it("writes what was shown, checks it, and marks the plan prepared", async () => {
    const f = fakeFusion();
    expect(await writePrepare(f.deps, await previewPrepare(f.deps))).toEqual({ state: "done", written: 1 });
    expect(f.doc.tools.map((t) => t.toolNumber)).toEqual([9, 25]);
    expect(f.log).toMatchObject({ cleared: 1, marked: 1 });
  });

  it("marks an already prepared document without writing", async () => {
    const f = fakeFusion();
    f.plan.tools[0].toolNumber = 5;
    expect(await writePrepare(f.deps, await previewPrepare(f.deps))).toEqual({ state: "done", written: 0 });
    expect(f.log).toEqual({ applied: [], cleared: 0, marked: 1 });
  });

  it("writes nothing when the plan, the tools or the document changed after the preview", async () => {
    for (const change of [
      (f: ReturnType<typeof fakeFusion>) => void (f.plan.tools[0].toolNumber = 10),
      (f: ReturnType<typeof fakeFusion>) => void (f.plan.status = "CANCELLED"),
      (f: ReturnType<typeof fakeFusion>) => void (f.doc.documentId = "urn:2"),
      // Only a warning: it wasn't on the list the person said yes to.
      (f: ReturnType<typeof fakeFusion>) => void (f.plan.tools[1].outOfDate = "stickout 40 vs 39"),
      (f: ReturnType<typeof fakeFusion>) => void (f.doc.tools[0].toolNumber = 6),
    ]) {
      const f = fakeFusion();
      const shown = await previewPrepare(f.deps);
      change(f);
      expect((await writePrepare(f.deps, shown)).state).toBe("changed");
      expect(f.log).toEqual({ applied: [], cleared: 0, marked: 0 });
    }
  });

  it("doesn't mark the plan when Fusion refuses a change or changes something else", async () => {
    for (const opts of [{ refuse: true }, { sideEffect: true }]) {
      const f = fakeFusion(opts);
      const r = await writePrepare(f.deps, await previewPrepare(f.deps));
      expect(r.state).toBe("failed");
      expect(f.log.marked).toBe(0);
    }
  });

  it("passes on the reason when nothing was written, and reports a write that was cut off", async () => {
    const none = fakeFusion({ throwAfter: 0 });
    await expect(writePrepare(none.deps, await previewPrepare(none.deps))).rejects.toThrow("Finish the open command first.");
    expect(none.log.marked).toBe(0);

    const cut = fakeFusion({ throwAfter: 1 });
    const r = await writePrepare(cut.deps, await previewPrepare(cut.deps));
    expect(r).toEqual({ state: "failed", issues: ["Fusion stopped partway: Lost the connection."] });
    expect(cut.log.marked).toBe(0);
  });

  it("never says nothing happened once the write was sent", async () => {
    for (const opts of [{ readFails: true }, { switchAfter: true }, { readFails: true, throwAfter: 0 }]) {
      const f = fakeFusion(opts);
      const r = await writePrepare(f.deps, await previewPrepare(f.deps));
      expect(r).toEqual({ state: "failed", issues: [expect.stringMatching(/may have been written/)] });
      expect(f.log).toMatchObject({ cleared: 1, marked: 0 });
    }
    const f = fakeFusion({ markFails: true });
    expect(await writePrepare(f.deps, await previewPrepare(f.deps))).toEqual({ state: "unrecorded", written: 1, error: "The plan is closed." });
  });
});
