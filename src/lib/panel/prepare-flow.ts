import { preparePlan, verifyPrepared, type DocumentRead, type PlanForPrepare, type PrepareEdit, type PrepareResult } from "@/lib/changeover/prepare";

// Prepare from the panel: show what would change, then write exactly that.
// The rules are src/lib/changeover/prepare.ts, the same as the command line.

export type PrepareDeps = {
  plan(): Promise<PlanForPrepare>;
  readLibrary(): Promise<DocumentRead>;
  apply(doc: DocumentRead, edits: PrepareEdit[]): Promise<{ done: { index: number; updated: boolean }[] }>;
  /** Before writing: the plan doesn't count as prepared until it's checked again. */
  clearPrepared(): Promise<unknown>;
  markPrepared(): Promise<unknown>;
};

export type PreparePreview = PrepareResult & { documentName: string; documentId: string | null };

export type WriteResult =
  /** Something moved since the preview: nothing written, look at this one. */
  | { state: "changed"; preview: PreparePreview }
  /** Numbers were, or may have been, written and the check didn't pass. */
  | { state: "failed"; issues: string[] }
  /** Written and checked, but the app didn't hear about it. */
  | { state: "unrecorded"; written: number; error: string }
  | { state: "done"; written: number };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sameDocument = (a: DocumentRead, b: DocumentRead) => a.documentName === b.documentName && (a.documentId ?? null) === (b.documentId ?? null);

async function look(deps: PrepareDeps) {
  const [plan, doc] = [await deps.plan(), await deps.readLibrary()];
  return { doc, preview: { ...preparePlan(doc, plan), documentName: doc.documentName, documentId: doc.documentId ?? null } };
}

export async function previewPrepare(deps: PrepareDeps): Promise<PreparePreview> {
  return (await look(deps)).preview;
}

/** Write the edits and read the document back. An empty list means it's right; a throw means nothing changed. */
async function writeAndCheck(deps: PrepareDeps, before: DocumentRead, edits: PrepareEdit[]): Promise<string[]> {
  const read = async () => {
    const after = await deps.readLibrary();
    if (!sameDocument(before, after)) throw new Error("Another document is open now.");
    return after;
  };
  const unsure = (e: unknown) => [`Some numbers may have been written, and they couldn't be checked: ${message(e)}`];

  let refused: boolean;
  try {
    refused = (await deps.apply(before, edits)).done.some((d) => !d.updated);
  } catch (e) {
    // Usually nothing was written. Make sure before saying so.
    let now: DocumentRead;
    try {
      now = await read();
    } catch (e2) {
      return unsure(e2);
    }
    if (verifyPrepared(before, now, []).length === 0) throw e;
    return [`Fusion stopped partway: ${message(e)}`, ...verifyPrepared(before, now, edits)];
  }
  try {
    const issues = verifyPrepared(before, await read(), edits);
    return refused ? ["Fusion didn't accept every change.", ...issues] : issues;
  } catch (e) {
    return unsure(e);
  }
}

/** Write the numbers the person saw, read the document again, and check only they changed. */
export async function writePrepare(deps: PrepareDeps, shown: PreparePreview): Promise<WriteResult> {
  const { doc: before, preview } = await look(deps);
  // Everything the person saw counts, the warnings too.
  if (preview.problems.length > 0 || JSON.stringify(preview) !== JSON.stringify(shown)) return { state: "changed", preview };
  const written = preview.edits.length;
  if (written > 0) {
    await deps.clearPrepared();
    const issues = await writeAndCheck(deps, before, preview.edits);
    if (issues.length > 0) return { state: "failed", issues };
  }
  try {
    await deps.markPrepared();
  } catch (e) {
    return { state: "unrecorded", written, error: message(e) };
  }
  return { state: "done", written };
}
