// Prepare: write each plan line's tool number
// into the Fusion document's tools before posting, with H = D = T. Pure:
// the script reads the document, this works out the edits and checks the
// result; only the edits themselves touch Fusion.
//
// A document tool is identified by its guid *and* its current number: copies
// of one library tool share a guid (Phase 0), so a guid alone isn't enough.
// When several plan tools share a guid the numbers aren't enough either (one
// copy's new number can be another's old one), so their geometry and holder
// have to match too.
// Changing `tool_number` moves H and D too when their expressions are
// `tool_number` (Fusion's default; Phase 0 post test), so Prepare sets those
// expressions where they've been typed over with a number.
//
// The probe is never edited (src/lib/probe.ts); Prepare only refuses when its
// number isn't T1, because the machine would pick up another tool to probe with.

import { MACHINE } from "@/lib/config";
import { isProbeType, PROBE_TOOL_NUMBER } from "@/lib/probe";

/** One tool in the document's tool library, as the read script reports it. */
export type DocLibraryTool = {
  /** Position in the document tool library at read time. */
  index: number;
  guid: string;
  description: string;
  toolNumber: number;
  lengthOffsetExpr: string;
  diameterOffsetExpr: string;
  compensationOffsetExpr: string;
  /** Setups with an operation that uses it. */
  setups: string[];
  /** tool.toJson(), for checking that nothing but the numbers changed. */
  json: string;
};

export type DocumentRead = { documentName: string; documentId?: string | null; setups: string[]; tools: DocLibraryTool[] };

export type PlanForPrepare = {
  status: string;
  errors: string[];
  documentName: string | null;
  documentId?: string | null;
  setups: string[];
  tools: {
    fusionGuid: string;
    documentToolNumber: number | null;
    toolNumber: number | null;
    description: string;
    /** toolShape() of the tool Check saw; null on plans from before it was kept. */
    shape?: ToolShape | null;
    outOfDate?: string | null;
  }[];
};

export type PrepareEdit = {
  index: number;
  guid: string;
  description: string;
  from: number;
  to: number;
  /** H / D / compensation typed over with a number: set back to `tool_number`. */
  fixOffsets: boolean;
};

export type PrepareResult = { edits: PrepareEdit[]; unchanged: number; problems: string[]; warnings: string[] };

const OFFSET_EXPR = "tool_number";
const MAX_TOOL_NUMBER = MACHINE.highestTool;

const label = (n: number, description: string) => `T${n}${description ? ` ${description}` : ""}`;

const isProbe = (t: DocLibraryTool) => isProbeType((JSON.parse(t.json) as { type?: unknown }).type);

/** H, D or compensation is a typed number instead of following T. */
const offsetsTypedOver = (t: DocLibraryTool) =>
  [t.lengthOffsetExpr, t.diameterOffsetExpr, t.compensationOffsetExpr].some((e) => e.trim() !== OFFSET_EXPR);

const SHAPE_FIELDS = ["type", "unit", "description", "geometry", "shaft", "holder", "vendor", "product-id", "BMC", "GRADE"];

// Fusion works these two out again once a tool's parameters have been read,
// so they can differ for one and the same tool (shaft diameter, and the tip
// diameter of some tools).
const UNSTABLE_GEOMETRY = ["SFDM", "tip-diameter"];

/** In the tool's own unit. The same length can come back as 1.75 or 1.7499999999999998. */
const SAME_NUMBER = 1e-4;

export type ToolShape = Record<string, unknown>;

/**
 * What makes two copies of a library tool different tools at the machine:
 * cutter, stickout, holder, and the description ("rougher", "finisher").
 */
export function toolShape(tool: unknown): ToolShape {
  const j = tool as Record<string, unknown>;
  const shape: ToolShape = Object.fromEntries(SHAPE_FIELDS.map((k) => [k, j[k] ?? null]));
  const geometry = { ...((j.geometry as Record<string, unknown> | undefined) ?? {}) };
  // On a chamfer mill the tip is typed in and stays the same.
  for (const k of UNSTABLE_GEOMETRY) if (k !== "tip-diameter" || j.type !== "chamfer mill") delete geometry[k];
  return { ...shape, geometry };
}

export function sameShape(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= SAME_NUMBER;
  if (a && b && typeof a === "object" && typeof b === "object") {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameShape(x[k], y[k]));
  }
  return (a ?? null) === (b ?? null);
}

type PlanTool = PlanForPrepare["tools"][number];

/**
 * Which plan tool each document tool is (an index into `lines`), for tools
 * sharing one guid. A pair fits when the number is the one Check saw or the
 * one Prepare writes, and, when the plan has several with this guid, the
 * tool itself is the same. Of the ways to pair them all up, the one with the
 * most tools already on their number wins, so an already prepared document
 * stays as it is. The same tool can be in the document twice (Check has it once):
 * then each copy goes with the one line it fits. Null when they can't all be paired.
 */
function pairUp(docTools: DocLibraryTool[], lines: PlanTool[]): number[] | null {
  const shapes = docTools.map((t) => toolShape(JSON.parse(t.json)));
  const fits = docTools.map((t, d) =>
    lines.flatMap((l, i) =>
      (l.documentToolNumber === t.toolNumber || l.toolNumber === t.toolNumber) && (lines.length === 1 || (!!l.shape && sameShape(l.shape, shapes[d]))) ? [i] : [],
    ),
  );
  let best: { pairs: number[]; settled: number } | null = null;
  const pairs: number[] = [];
  const tryFrom = (d: number, settled: number) => {
    if (d === docTools.length) {
      if (!best || settled > best.settled) best = { pairs: [...pairs], settled };
      return;
    }
    for (const i of fits[d]) {
      if (pairs.includes(i)) continue;
      pairs.push(i);
      tryFrom(d + 1, settled + Number(lines[i].toolNumber === docTools[d].toolNumber));
      pairs.pop();
    }
  };
  tryFrom(0, 0);
  if (best) return (best as { pairs: number[] }).pairs;
  const only = fits.map((f, d) => (f.length === 1 && lines[f[0]].shape && sameShape(lines[f[0]].shape, shapes[d]) ? f[0] : null));
  return docTools.length > lines.length && only.every((i) => i !== null) && new Set(only).size === lines.length ? only : null;
}

/** What Prepare would change. Any problem means nothing is written. */
export function preparePlan(doc: DocumentRead, plan: PlanForPrepare): PrepareResult {
  const problems: string[] = [];
  const warnings: string[] = [];
  if (plan.status === "DONE" || plan.status === "CANCELLED") problems.push("The plan is closed. Run Check again.");
  for (const e of plan.errors) problems.push(`The plan has a problem: ${e}`);
  if (plan.documentId && doc.documentId) {
    // The id settles it: the document may have been renamed since.
    if (plan.documentId !== doc.documentId) problems.push(`The plan is for "${plan.documentName}", but another document ("${doc.documentName}") is open.`);
  } else if (plan.documentName && plan.documentName !== doc.documentName) {
    problems.push(`The plan is for "${plan.documentName}", but "${doc.documentName}" is the open document.`);
  }
  for (const s of plan.setups) if (!doc.setups.includes(s)) problems.push(`The document has no setup "${s}" any more. Run Check again.`);

  const planSetups = new Set(plan.setups);
  const inSetups = doc.tools.filter((t) => t.setups.some((s) => planSetups.has(s)));
  const used = inSetups.filter((t) => !isProbe(t));
  for (const t of inSetups) {
    if (!isProbe(t)) continue;
    if (t.toolNumber !== PROBE_TOOL_NUMBER) {
      problems.push(`The probe is T${t.toolNumber} in the document, but it's T${PROBE_TOOL_NUMBER} in the machine. Change it back in Fusion.`);
    } else if (offsetsTypedOver(t)) {
      warnings.push(`The probe's H or D doesn't follow its tool number. Prepare leaves the probe alone: check it in Fusion.`);
    }
  }
  const edits: PrepareEdit[] = [];
  const matched = new Set<number>();
  let unchanged = 0;

  const pairOf = new Map<DocLibraryTool, number>();
  for (const guid of new Set(used.map((t) => t.guid))) {
    const copies = used.filter((t) => t.guid === guid);
    const lineIndexes = plan.tools.flatMap((l, k) => (l.fusionGuid === guid ? [k] : []));
    const pairs = pairUp(copies, lineIndexes.map((k) => plan.tools[k]));
    if (pairs) {
      copies.forEach((t, d) => pairOf.set(t, lineIndexes[pairs[d]]));
    } else if (lineIndexes.length > 1) {
      problems.push(
        `${copies.map((t) => label(t.toolNumber, t.description)).join(" and ")} ${copies.length === 1 ? "is" : "are"} from one library tool that this job has in ${lineIndexes.length} versions, and can't be matched to the plan any more. Run Check again.`,
      );
      lineIndexes.forEach((k) => matched.add(k));
    } else {
      for (const t of copies) problems.push(`${label(t.toolNumber, t.description)} (${t.setups.join(", ")}) isn't in the plan. Run Check again.`);
    }
  }

  for (const t of used) {
    const i = pairOf.get(t);
    if (i === undefined) continue;
    matched.add(i);
    const line = plan.tools[i];
    if (line.shape && !sameShape(line.shape, toolShape(JSON.parse(t.json)))) {
      const changed = `${label(t.toolNumber, t.description)} isn't the same tool Check saw: its cutter, stickout, holder or description changed.`;
      // A draft can be checked again; once loading has started the person decides.
      if (plan.status === "DRAFT") problems.push(`${changed} Run Check again.`);
      else warnings.push(`${changed} Make sure the tool in the machine matches it.`);
    }
    if (line.outOfDate) warnings.push(`${label(t.toolNumber, t.description)} is out of date with the library: update it before posting.`);
    if (line.toolNumber === null) {
      problems.push(`${label(t.toolNumber, t.description)} has no tool number in the plan.`);
      continue;
    }
    if (line.toolNumber < 1 || line.toolNumber > MAX_TOOL_NUMBER) {
      problems.push(`${label(t.toolNumber, t.description)} would become T${line.toolNumber}, which the control has no offset for.`);
      continue;
    }
    const fixOffsets = offsetsTypedOver(t);
    if (t.toolNumber === line.toolNumber && !fixOffsets) {
      unchanged++;
      continue;
    }
    edits.push({ index: t.index, guid: t.guid, description: t.description, from: t.toolNumber, to: line.toolNumber, fixOffsets });
  }

  plan.tools.forEach((l, k) => {
    if (!matched.has(k)) problems.push(`The plan's ${label(l.documentToolNumber ?? 0, l.description)} isn't used by these setups any more. Run Check again.`);
  });

  // Two different tools on one number inside the plan's setups.
  const finalNumber = new Map<number, string>();
  // The probe keeps T1, so a cutter there (in these setups or another one) is a clash.
  const probe = inSetups.find((t) => isProbe(t) && t.toolNumber === PROBE_TOOL_NUMBER);
  if (probe) finalNumber.set(PROBE_TOOL_NUMBER, probe.guid);
  for (const t of used) {
    const n = edits.find((e) => e.index === t.index)?.to ?? t.toolNumber;
    const other = finalNumber.get(n);
    if (other !== undefined && other !== t.guid) problems.push(`Two different tools would both be T${n}.`);
    finalNumber.set(n, t.guid);
  }
  // Tools only other setups use keep their numbers; say when one would clash.
  for (const t of doc.tools) {
    if (inSetups.includes(t) || t.setups.length === 0) continue;
    if (isProbe(t) && t.toolNumber === PROBE_TOOL_NUMBER) continue;
    const owner = finalNumber.get(t.toolNumber);
    if (owner !== undefined && owner !== t.guid) {
      warnings.push(`${t.setups.join(", ")} also uses ${label(t.toolNumber, t.description)}, a different tool on the same number. Don't post it with this job.`);
    }
  }

  return { edits: problems.length ? [] : edits, unchanged, problems, warnings };
}

/** toJson() with the numbers Prepare changes taken out, keys sorted. */
export function withoutNumbers(json: string): string {
  const j = JSON.parse(json) as Record<string, unknown>;
  const post = { ...((j["post-process"] as Record<string, unknown>) ?? {}) };
  for (const k of ["number", "length-offset", "diameter-offset", "compensation-offset"]) delete post[k];
  const expressions = { ...((j.expressions as Record<string, unknown>) ?? {}) };
  for (const k of ["tool_number", "tool_lengthOffset", "tool_diameterOffset", "tool_compensationOffset"]) delete expressions[k];
  return stable({ ...j, "post-process": post, expressions });
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** Read the document again after the edits: every edit landed, nothing else changed. */
export function verifyPrepared(before: DocumentRead, after: DocumentRead, edits: PrepareEdit[]): string[] {
  const issues: string[] = [];
  if (after.tools.length !== before.tools.length) {
    return [`The document had ${before.tools.length} tools and now has ${after.tools.length}.`];
  }
  for (const b of before.tools) {
    const a = after.tools[b.index];
    const edit = edits.find((e) => e.index === b.index);
    const name = label(b.toolNumber, b.description);
    if (!a || a.guid !== b.guid) {
      issues.push(`${name} isn't where it was in the document's tool list.`);
      continue;
    }
    const want = edit?.to ?? b.toolNumber;
    if (a.toolNumber !== want) issues.push(`${name} is T${a.toolNumber}, expected T${want}.`);
    if (edit && [a.lengthOffsetExpr, a.diameterOffsetExpr, a.compensationOffsetExpr].some((e) => e.trim() !== OFFSET_EXPR)) {
      issues.push(`${name}: H / D don't follow the tool number.`);
    }
    if (withoutNumbers(a.json) !== withoutNumbers(b.json)) issues.push(`${name}: something other than its numbers changed.`);
  }
  return issues;
}
