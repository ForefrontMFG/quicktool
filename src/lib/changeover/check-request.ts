import { sameShape, toolShape } from "@/lib/changeover/prepare";
import type { PlanRequest } from "@/lib/validation";

/** What the add-in reads from the document for Check (addin/QuickTool/qt/doc_read.py). */
export type CheckRead = {
  documentName: string;
  /** Null until the document is saved. */
  documentId: string | null;
  setups: string[];
  tools: { tool: unknown; setups: string[]; operations: number }[];
};

type ReadTool = CheckRead["tools"][number];
type ToolJson = { guid?: unknown; expressions?: unknown; "post-process"?: { number?: unknown } };

/**
 * Each tool once. Fusion can describe one tool in two ways within a single read
 * (1 and 0.9999999999999999), and
 * the plan would then wait for a second tool the document doesn't have.
 */
export function distinctTools(tools: ReadTool[]): ReadTool[] {
  const out: ReadTool[] = [];
  for (const t of tools) {
    const a = t.tool as ToolJson;
    const i = out.findIndex(({ tool }) => {
      const b = tool as ToolJson;
      return !!a.guid && a.guid === b.guid && a["post-process"]?.number === b["post-process"]?.number && sameShape(toolShape(a), toolShape(b));
    });
    if (i < 0) {
      out.push(t);
      continue;
    }
    const same = out[i];
    out[i] = {
      // The one with its expressions is the tool as it was typed in.
      tool: !(same.tool as ToolJson).expressions && a.expressions ? t.tool : same.tool,
      setups: [...new Set([...same.setups, ...t.setups])],
      operations: same.operations + t.operations,
    };
  }
  return out;
}

/** The body for POST /api/v1/plans. */
export function checkRequest(doc: CheckRead, title?: string): PlanRequest {
  if (doc.tools.length === 0) throw new Error("The selected setups use no tools.");
  return {
    // The app allows 200 characters.
    title: (title ?? `${doc.documentName} · ${doc.setups.join(", ")}`).slice(0, 200),
    documentName: doc.documentName,
    documentId: doc.documentId,
    setups: doc.setups,
    tools: distinctTools(doc.tools),
  };
}
