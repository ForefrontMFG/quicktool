// Whether a job's tools go deeper than they can: the add-in reads
// the toolpaths (addin/QuickTool/qt/doc_depths.py), these are the
// rules.
//
// On a drill, the flute length is the deepest it goes without pecking and the
// shoulder length the deepest it goes at all: above it the drill gets thicker.
// On a spot drill the flute length is the height of its point. Past it the
// shank rubs, and Fusion sees nothing wrong because the shank is the same size.
//
// On an end mill, what counts is the wall beside it: the add-in looks for the
// finished part above the flutes (doc_walls.py). It does the same for chamfer
// mills, thread mills and undercutting tools, where nothing above the cutting
// edges may touch the part.
//
// A tap is thinner above its threads, so it may go deeper than those, up to
// where it's thicker than the hole it's in.

import { z } from "zod";

// A number that came out wrong in Fusion arrives as null or not at all.
const drillSchema = z.object({
  setup: z.string(),
  operation: z.string(),
  toolNumber: z.number().int(),
  kind: z.enum(["drill", "spot"]),
  diameterMm: z.number().positive(),
  shaftMm: z.number().nonnegative().nullish(),
  fluteMm: z.number().nonnegative(),
  shoulderMm: z.number().nonnegative(),
  /** Radians, the whole angle: 142° is 2.478. */
  tipAngle: z.number().nullish(),
  cycle: z.string(),
  /** From the operation's top height to the tip, at the deepest hole. */
  depthMm: z.number().nonnegative(),
  peckMm: z.number().nullish(),
})
  // Only what its own rule needs: a hole past the shoulder is red whatever else is missing.
  .refine((d) => d.kind !== "spot" || (d.tipAngle ?? 0) > 0)
  .refine((d) => d.cycle !== "deep-drilling" || (d.peckMm ?? 0) > 0);
export type DrillDepth = z.infer<typeof drillSchema>;

const millSchema = z
  .object({
    setup: z.string(),
    operation: z.string(),
    toolNumber: z.number().int(),
    kind: z.literal("mill"),
    strategy: z.string(),
    diameterMm: z.number().positive(),
    fluteMm: z.number().nonnegative(),
    /** The operation's top height, often the top of the stock. A trace has none. */
    topMm: z.number().nullish(),
    lowestMm: z.number(),
    stepdownMm: z.number().nullish(),
    /** How far above the tip the part's wall goes, where it passes the flutes; 0 when none does. */
    wallMm: z.number().nonnegative(),
    /** The most of that wall it cuts at once. */
    passMm: z.number().nonnegative(),
    /** Where a wall meets the tool above its flutes, at a part that isn't ground back; 0 when none does. */
    shankMm: z.number().nonnegative(),
    shankDiameterMm: z.number().nonnegative(),
  })
  // Without these a roughing pass deeper than the flutes would look fine.
  .refine((m) => !/^(adaptive|pocket)/.test(m.strategy) || (m.topMm != null && m.topMm > m.lowestMm && m.stepdownMm != null));
export type MillDepth = z.infer<typeof millSchema>;

const tapSchema = z.object({
  setup: z.string(),
  operation: z.string(),
  toolNumber: z.number().int(),
  kind: z.literal("tap"),
  /** The hole it needs, from its size and pitch. A form tap's is bigger than a cut tap's. */
  holeMm: z.number().positive(),
  depthMm: z.number().nonnegative(),
  /** How thick it is above its threads, going up: height from the tip, diameter. */
  above: z.array(z.tuple([z.number().positive(), z.number().positive()])).min(1),
});
export type TapDepth = z.infer<typeof tapSchema>;

/** A chamfer mill, thread mill, back chamfer, lollipop, dovetail or saw. */
const neckedSchema = z.object({
  setup: z.string(),
  operation: z.string(),
  toolNumber: z.number().int(),
  kind: z.literal("necked"),
  diameterMm: z.number().positive(),
  /** How high its cutting edges go. */
  edgeMm: z.number().nonnegative(),
  /** Where the piece above them that meets the part starts; 0 when none does. */
  hitMm: z.number().nonnegative(),
  hitDiameterMm: z.number().nonnegative(),
  /** How high the part goes there. All from the tip. */
  partMm: z.number().nonnegative(),
  /** The part's chamfer goes on above the angled edge. */
  pastEdge: z.boolean(),
});
export type NeckedDepth = z.infer<typeof neckedSchema>;

const SCHEMAS = { drill: drillSchema, spot: drillSchema, mill: millSchema, tap: tapSchema, necked: neckedSchema };
export type OperationDepth = DrillDepth | MillDepth | TapDepth | NeckedDepth;

const namedSchema = z.object({
  setup: z.string().catch("?"),
  operation: z.string().catch("?"),
  holes: z.number().nullish().catch(null),
  why: z.string().nullish().catch(null),
});

const replySchema = z.object({
  documentName: z.string(),
  documentId: z.string().nullable(),
  /** The kinds of tools the add-in knows. Missing from one that only knew drills. */
  reads: z.array(z.string()).default([]),
  operations: z.array(z.unknown()),
  unread: z.array(z.object({ setup: z.string(), operation: z.string(), why: z.string() })),
});

export type DepthRead = {
  documentName: string;
  documentId: string | null;
  reads: string[];
  operations: OperationDepth[];
  unread: { setup: string; operation: string; why: string }[];
};

/** The add-in's reply. An operation with a value missing counts as not read, never as fine. */
export function parseDepths(reply: unknown): DepthRead {
  const { operations: rows, unread, ...document } = replySchema.parse(reply);
  const read: DepthRead = { ...document, operations: [], unread: [...unread] };
  for (const row of rows) {
    const { holes, why, ...named } = namedSchema.parse(row);
    const kind = String((row as { kind?: unknown }).kind);
    const drilled = !(kind === "mill" || kind === "necked");
    const good = why ? null : (kind in SCHEMAS ? SCHEMAS[kind as keyof typeof SCHEMAS] : drillSchema).safeParse(row);
    if (good?.success) read.operations.push(good.data);
    else read.unread.push({ ...named, why: why ?? (drilled && holes === 0 ? "no cycle" : "failed") });
  }
  return read;
}

export type Finding = { tone: "danger" | "warning"; toolNumber: number | null; where: string; text: string };

/** Fusion rounds a toolpath; a spot drilled to its full width comes out even. */
const SAME_MM = 0.05;

/** A wall just past the flutes is no deeper a pass: the add-in finds a wall's top to 0.2 mm. */
const PAST_FLUTES = 0.3;

const LONG_FLUTES = 1.5;

const mm = (n: number) => `${n.toFixed(1)} mm`;

type Problem = Pick<Finding, "tone" | "text"> | null;

function millProblem(m: MillDepth): Problem {
  if (!(m.fluteMm > 0)) return { tone: "warning", text: "Not checked: the tool has no flute length in Fusion." };
  if (m.shankMm > 0 && m.shankDiameterMm > m.diameterMm + SAME_MM) {
    return { tone: "danger", text: `It gets thicker (${mm(m.shankDiameterMm)}) ${mm(m.shankMm)} up from the tip, and would hit the wall there.` };
  }
  // Roughing cuts stock, which the finished part doesn't show.
  const depth = (m.topMm ?? Infinity) - m.lowestMm;
  // Without multiple depths the stepdown is 0, and an adaptive takes it all at once.
  const step = m.stepdownMm ? Math.min(m.stepdownMm, depth) : /^adaptive/.test(m.strategy) ? depth : 0;
  if (step > m.fluteMm + SAME_MM) return { tone: "danger", text: `Takes up to ${mm(step)} in one pass, and its flutes are only ${mm(m.fluteMm)}.` };
  if (!(m.wallMm > 0)) {
    // A pocket may only be finishing a floor that was roughed before.
    const pocket = !m.stepdownMm && /^pocket/.test(m.strategy) && depth > m.fluteMm + SAME_MM;
    return pocket ? { tone: "warning", text: `Goes ${mm(depth)} down from its top height without multiple depths, and its flutes are only ${mm(m.fluteMm)}. Fine if it was roughed before.` } : null;
  }
  const wall = `The wall beside it is ${mm(m.wallMm)} high, and its flutes are only ${mm(m.fluteMm)}`;
  if (m.passMm > m.fluteMm + PAST_FLUTES) return { tone: "warning", text: `${wall}. It cuts that in one pass.` };
  // Ground back above the flutes, it clears a wall that was cut in steps.
  return m.shankMm > 0 ? { tone: "warning", text: `${wall}, so the shank would rub.` } : null;
}

function drillProblem(d: DrillDepth): Problem {
  const past = (limit: number) => d.depthMm > limit + SAME_MM;
  if (!(d.fluteMm > 0)) return { tone: "warning", text: "Not checked: the tool has no flute length in Fusion." };
  if (d.kind === "spot") {
    if (past(d.fluteMm)) return { tone: "danger", text: `Goes ${mm(d.depthMm)} deep. Its flutes are only ${mm(d.fluteMm)}, so the shank would rub.` };
    const point = d.diameterMm / 2 / Math.tan(d.tipAngle! / 2);
    // A flute length much longer than the point is usually typed in wrong (T152: 15.9 mm, with a 0.5 mm point).
    return d.fluteMm > point * LONG_FLUTES && past(point)
      ? { tone: "warning", text: `Goes ${mm(d.depthMm)} deep. Its point is only ${mm(point)} high, though Fusion has ${mm(d.fluteMm)} of flutes: check the tool.` }
      : null;
  }
  if (past(Math.max(d.shoulderMm, d.fluteMm))) {
    const deepest = mm(Math.max(d.shoulderMm, d.fluteMm));
    return {
      tone: "danger",
      text:
        (d.shaftMm ?? 0) > d.diameterMm + SAME_MM
          ? `Goes ${mm(d.depthMm)} deep. The drill gets thicker at ${deepest} and would hit the hole.`
          : `Goes ${mm(d.depthMm)} deep, past the end of its flutes at ${deepest}.`,
    };
  }
  if (!past(d.fluteMm)) return null;
  const tooDeep = `Goes ${mm(d.depthMm)} deep, and it's good for ${mm(d.fluteMm)} without pecking.`;
  // Only a full retract brings the chips out of the hole.
  if (d.cycle === "chip-breaking") return { tone: "warning", text: `${tooDeep} Chip breaking doesn't clear the hole: use deep drilling.` };
  if (d.cycle !== "deep-drilling") return { tone: "warning", text: `${tooDeep} Use a deep drilling cycle.` };
  const peck = d.peckMm!;
  return peck > d.fluteMm + SAME_MM ? { tone: "warning", text: `${tooDeep} Its first peck is ${mm(peck)}.` } : null;
}

function tapProblem(t: TapDepth): Problem {
  const hole = t.holeMm;
  const at = (least: number) => t.above.find(([up, d]) => t.depthMm > up + SAME_MM && d > least);
  const thicker = at(hole + SAME_MM);
  if (thicker) return { tone: "danger", text: `Goes ${mm(t.depthMm)} deep. The tap is ${mm(thicker[1])} thick from ${mm(thicker[0])} up, and its hole is only about ${mm(hole)}.` };
  const close = at(hole - SAME_MM * 2);
  return close ? { tone: "warning", text: `Goes ${mm(t.depthMm)} deep. The tap is ${mm(close[1])} thick from ${mm(close[0])} up, about the size of its hole, so it could rub.` } : null;
}

function neckedProblem(n: NeckedDepth): Problem {
  if (!(n.edgeMm > 0)) return { tone: "warning", text: "Not checked: the tool has no flute length in Fusion." };
  if (n.hitMm > 0) return { tone: "danger", text: `It's ${mm(n.hitDiameterMm)} thick from ${mm(n.hitMm)} up from the tip, and would hit the part there. The part goes ${mm(n.partMm)} up.` };
  return n.pastEdge ? { tone: "danger", text: `The chamfer goes higher than its angled edge, which is only ${mm(n.edgeMm)}.` } : null;
}

const problem = (d: OperationDepth): Problem =>
  d.kind === "mill" ? millProblem(d) : d.kind === "tap" ? tapProblem(d) : d.kind === "necked" ? neckedProblem(d) : drillProblem(d);

const UNREAD: Record<string, string> = {
  toolpath: "Not checked: generate its toolpath first.",
  "no cycle": "Not checked: it doesn't use a drilling cycle.",
  tilts: "Not checked: it tilts the tool while cutting.",
  control: "Not checked: its compensation is in the control, so Fusion doesn't have the tool's path.",
  cycle: "Not checked: it runs as a cycle, and Fusion doesn't give the tool's path.",
  "no cuts": "Not checked: its toolpath has no cutting moves.",
  slow: "Not checked: the part takes too long to look at.",
  part: "Not checked: the part isn't where the operation has it.",
};

/** What to show, the worst first. Empty when every depth was read and fits. */
export function depthFindings(read: DepthRead): Finding[] {
  const found = read.operations.flatMap((d): Finding[] => {
    const p = problem(d);
    return p ? [{ ...p, toolNumber: d.toolNumber, where: `${d.setup} · ${d.operation}` }] : [];
  });
  const unread = read.unread.map(
    (u): Finding => ({
      tone: "warning",
      toolNumber: null,
      where: `${u.setup} · ${u.operation}`,
      text: UNREAD[u.why] ?? "Not checked: Fusion couldn't read its depth.",
    }),
  );
  // A pattern can post one operation many times.
  const seen = new Set<string>();
  return [...found.filter((f) => f.tone === "danger"), ...found.filter((f) => f.tone === "warning"), ...unread].filter((f) => {
    const id = JSON.stringify(f);
    return !seen.has(id) && seen.add(id);
  });
}

/** How many operations were read: one can post several times. */
export const operationsRead = (read: DepthRead) => new Set(read.operations.map((d) => JSON.stringify([d.setup, d.operation, d.toolNumber]))).size;

/**
 * The number as the plan shows it. Until Prepare writes, the document has its
 * old numbers, and the plan can give one of those to another tool.
 */
export function numberShown(documentNumber: number, tools: { documentToolNumber: number | null; toolNumber: number | null }[], written: boolean): string {
  if (written) return `T${documentNumber}`;
  const lines = tools.filter((t) => t.documentToolNumber === documentNumber);
  if (lines.length !== 1 || lines[0].toolNumber === null) return `T${documentNumber} in Fusion`;
  return lines[0].toolNumber === documentNumber ? `T${documentNumber}` : `T${documentNumber} → T${lines[0].toolNumber}`;
}
