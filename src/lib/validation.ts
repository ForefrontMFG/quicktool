import { FIRST_PERMANENT, MACHINE } from "@/lib/config";
import { CHANGER_SIZES } from "@/lib/changer-size";
import { z } from "zod";
import { COLLET_TYPES } from "@/lib/collets";
import { COOLANTS } from "@/lib/feeds/form";
import { HAND_KINDS } from "@/lib/kinds";
import { CUTTER_TYPE_IDS, cutterProblem, LENGTH_STYLES } from "@/lib/cutter-form";
import { LINE_MATERIALS, MATERIALS } from "@/lib/materials";
import { parseSize } from "@/lib/sizes";

// Zod at every boundary: one shape for the client form and the route handler.

export const importResolutionSchema = z.object({
  reviewKey: z.string().min(1).max(500),
  /** null clears the decision (back to open). */
  choice: z.string().min(1).max(200).nullable(),
  note: z.string().trim().max(1000).optional(),
});
export type ImportResolutionInput = z.infer<typeof importResolutionSchema>;

export const buildActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["build", "teardown", "new-inserts"]) }),
  // The length the person saw on the control; the server checks it against the control.
  z.object({ action: z.literal("touched-off"), lengthMm: z.number().positive() }),
]);

/**
 * The Tool Swap add-in's request: one entry per distinct
 * tool the selected setups use, as Fusion's tool.toJson(), with the setups
 * and how many operations use it.
 */
export const planRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  documentName: z.string().trim().max(300).nullable().optional(),
  documentId: z.string().trim().max(300).nullable().optional(),
  setups: z.array(z.string().max(200)).max(100),
  tools: z
    .array(z.object({ tool: z.unknown(), setups: z.array(z.string().max(200)).max(100), operations: z.number().int().min(0) }))
    .min(1)
    .max(200),
  // "Already in the machine?": the draft's line, and the length the person saw. The server checks both.
  alreadyIn: z
    .array(z.object({ lineId: z.string().min(1).max(100), toolNumber: z.number().int().min(MACHINE.jobTools.first).max(MACHINE.highestTool), lengthMm: z.number().positive() }))
    .max(50)
    .optional(),
  notIn: z
    .array(z.object({ fusionGuid: z.string().min(1).max(200), toolNumber: z.number().int().min(MACHINE.jobTools.first).max(MACHINE.highestTool) }))
    .max(50)
    .optional(),
});
export type PlanRequest = z.infer<typeof planRequestSchema>;

export const planActionSchema = z.object({ action: z.enum(["start", "close", "cancel", "cancelDraft"]) });

/** A job tool after the job: keep it assembled, keep the recipe, or discard it. */
export const jobToolSchema = z.object({ choice: z.enum(["built", "recipe", "discard"]) });

/** Moving bins between cutters. `holder` is the CT # seen in the bin, null when it was free. */
export const binActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("take"),
    bin: z.number().int().positive(),
    holder: z.number().int().positive().nullable(),
    useUpFirst: z.boolean(),
  }),
  z.object({ action: z.enum(["used-up", "keep", "stop"]) }),
]);

/** "Replace cutter": what the person saw (checked against Fusion's copy again) and what happens to the old cutter. */
export const replaceCutterSchema = z.object({
  seen: z.object({ cutterKey: z.string().min(1).max(500), holderKey: z.string().max(500).nullable(), stickoutMm: z.number() }),
  oldCutter: z.enum(["hand-over", "use-up", "retire", "keep"]),
});


// ─── Parts, bodies and inserts ────────────────────────

const words = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((s) => s || null);

/** A size as typed (`1/4"`, `6mm`); blank is none. */
const size = z
  .string()
  .trim()
  .max(20)
  .nullish()
  .transform((s, ctx) => {
    if (!s) return null;
    const r = parseSize(s);
    if (!r) ctx.addIssue({ code: "custom", message: `"${s}" isn't a size. Write it like 1/4" or 6mm.` });
    return r;
  });

const cost = z
  .string()
  .trim()
  .max(12)
  .nullish()
  .transform((s, ctx) => {
    if (!s) return null;
    const n = /^\$?\d+(\.\d{1,2})?$/.test(s) ? Number(s.replace("$", "")) : NaN;
    if (!(n < 1e6)) ctx.addIssue({ code: "custom", message: `"${s}" isn't a price. Write it like 12.50.` });
    return n;
  });

/** The add and edit form for a part, as typed; `partInput` is what the library stores. */
const partFields = z.object({
  manufacturer: words(60),
  partNumber: words(60),
  description: words(120),
  /** COLLET: the shank it holds. EXTENSION: its own shank. */
  size,
  series: words(10).transform((s) => s?.toUpperCase().replace(/[\s-]/g, "") ?? null),
  colletType: z.enum(COLLET_TYPES).nullish(),
  length: size,
  grade: words(40),
  workMaterial: words(40),
  /** NUT, SCREW, WRENCH: a size in words. */
  sizeText: words(40),
  location: words(60),
  supplierName: words(80),
  supplierPartNumber: words(60),
  unitCost: cost,
  notes: words(500),
});

const toPartInput = (f: z.output<typeof partFields>, kind: string | null) => ({
  manufacturer: f.manufacturer ?? "",
  partNumber: f.partNumber,
  description: f.description,
  nativeUnit: f.size?.unit ?? f.length?.unit ?? ("INCH" as const),
  geometry:
    kind === "COLLET"
      ? { series: f.series, sizeMm: f.size?.mm ?? null, colletType: f.colletType ?? null }
      : kind === "EXTENSION"
        ? { series: f.series, shankMm: f.size?.mm ?? null, lengthMm: f.length?.mm ?? null }
        : kind === "INSERT"
          ? { grade: f.grade, workMaterial: f.workMaterial }
          : { size: f.sizeText },
  location: f.location,
  supplierName: f.supplierName,
  supplierPartNumber: f.supplierPartNumber,
  unitCost: f.unitCost,
  notes: f.notes,
});

export const addPartSchema = partFields.extend({ kind: z.enum(HAND_KINDS) }).transform((f) => ({ kind: f.kind, part: toPartInput(f, f.kind) }));
export const editPartSchema = partFields.extend({ kind: z.string().max(20) }).transform((f) => ({ kind: f.kind, part: toPartInput(f, f.kind) }));

const seat = z.enum(["", "Center", "Outer"]);
const qty = z.number().int().min(1).max(50);
const newInsert = z
  .object({ manufacturer: words(60), partNumber: words(60), description: words(120), grade: words(40), workMaterial: words(40) })
  .transform((i, ctx) => {
    const description = i.description ?? ([i.partNumber, i.grade].filter(Boolean).join(" ") || null);
    if (!description) ctx.addIssue({ code: "custom", message: "Give the inserts a name or a part number." });
    return { ...i, manufacturer: i.manufacturer ?? "", description: description ?? "" };
  });
const insertPick = z.union([z.object({ seat, existingId: z.string().min(1) }), z.object({ seat, insert: newInsert })]);
/** One kind has no seat name; two kinds are the center and the outer one, and not the same inserts. */
const everySeat = <T extends z.infer<typeof insertPick>>(a: T[]) => (a.length === 1 ? a[0].seat === "" : new Set(a.map((i) => i.seat)).size === 2 && a.every((i) => i.seat !== ""));
const differentInserts = <T extends z.infer<typeof insertPick>>(a: T[]) => new Set(a.map((i) => ("existingId" in i ? i.existingId : Symbol()))).size === a.length;
const SEATS = "Say which inserts go in the center and which go outside.";
const DIFFERENT = "The two kinds have to be different inserts.";

/** Splitting a cutter into a body and its inserts, and taking that back. */
export const bodyActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("split"),
    location: words(60),
    inserts: z
      .array(insertPick.and(z.object({ qty })))
      .min(1)
      .max(2)
      .refine(everySeat, SEATS)
      .refine(differentInserts, DIFFERENT),
  }),
  z.object({ action: z.literal("join") }),
]);

export const companionSchema = z.object({ partId: z.string().min(1), qty: z.number().int().min(0).max(50) });

// ─── Made in the app before it's in Fusion ────────

const typed = (max: number) => z.string().trim().max(max);
export const newCutterSchema = z
  .object({
    type: z.enum(CUTTER_TYPE_IDS),
    manufacturer: typed(60),
    partNumber: typed(60),
    diameter: typed(20),
    flutes: typed(3),
    cornerRadius: typed(20),
    tipAngle: typed(6),
    includedAngle: typed(6),
    lengthStyle: z.enum(LENGTH_STYLES),
    lbs: typed(20),
    depth: typed(3),
    tsc: z.boolean(),
    back: z.boolean(),
    thread: typed(20),
    fluteLength: typed(20),
    shank: typed(20),
    overall: typed(20),
    name: typed(60),
    supplierName: typed(80),
    supplierPartNumber: typed(60),
    unitCost: typed(12),
    notes: typed(500),
    bin: z.number().int().positive().nullable().default(null),
  })
  .superRefine((d, ctx) => {
    const problem = cutterProblem(d);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  })
  .transform(({ bin, ...d }, ctx) => {
    const price = cost.safeParse(d.unitCost);
    if (!price.success) ctx.addIssue({ code: "custom", message: price.error.issues[0].message });
    return { draft: d, unitCost: price.data ?? null, bin };
  });

export const newHolderSchema = z.object({
  name: typed(60).refine((s) => s !== "", "Give it a name."),
  manufacturer: typed(60),
  partNumber: typed(60).transform((s) => s || null),
  gaugeLength: size.refine((s) => s !== null && s.mm >= 10 && s.mm <= 400, "Give the gauge length, like 100mm or 4\"."),
  location: words(60),
  supplierName: words(80),
  supplierPartNumber: words(60),
  unitCost: cost,
  notes: words(500),
});

const toolNumber = z.number().refine((n) => Number.isInteger(n) && n >= FIRST_PERMANENT && n <= MACHINE.highestTool, `Its own number has to be from T${FIRST_PERMANENT} to T${MACHINE.highestTool}.`);
export const newRtaSchema = z.object({
  name: typed(60).refine((s) => s !== "", "Give it a description."),
  materials: z.array(z.enum(MATERIALS)),
  cutterId: z.string().min(1, "Choose the cutter."),
  holderId: z.string().min(1, "Choose the holder."),
  stickoutMm: z.number().refine((n) => n >= 1 && n <= 500, "Check the stickout. It's in mm."),
  touchOff: z.enum(["AUTO", "MANUAL"]),
  changerSize: z.enum(CHANGER_SIZES).nullable().optional(),
  kept: z.discriminatedUnion("how", [z.object({ how: z.literal("slot"), toolNumber }), z.object({ how: z.literal("shelf") }), z.object({ how: z.literal("on-demand") })]),
});

/** "Edit" on an RTA's page: the whole form (src/lib/rta-edit.ts). Lengths in mm. */
export const rtaEditSchema = z.object({
  seen: z.string().min(1).max(40),
  name: z.string().trim().min(1, "Give it a description.").max(60),
  materials: z.array(z.enum(MATERIALS)),
  holderId: z.string().min(1),
  stickoutMm: z.number().refine((n) => n >= 1 && n <= 500, "Check the stickout. It's in mm."),
  lbsMm: z.number().positive().max(500).optional(),
  extensions: z.array(z.object({ extensionId: z.string().min(1), stickoutMm: z.number().positive().max(500) })).max(3),
  inserts: z.array(insertPick).min(1).max(2).refine(everySeat, SEATS).refine(differentInserts, DIFFERENT).optional(),
  toolChanged: z.boolean().optional(),
  collet: z.object({ type: z.enum(COLLET_TYPES).nullable(), size }).optional(),
  touchOff: z.enum(["AUTO", "MANUAL"]),
  changerSize: z.enum(CHANGER_SIZES).nullable().optional(),
  kept: z.discriminatedUnion("how", [
    z.object({ how: z.literal("slot"), toolNumber: z.number().refine((n) => Number.isInteger(n) && n >= FIRST_PERMANENT && n <= MACHINE.highestTool, `Its own number has to be from T${FIRST_PERMANENT} to T${MACHINE.highestTool}.`) }),
    z.object({ how: z.literal("shelf") }),
    z.object({ how: z.literal("on-demand") }),
  ]).optional(),
  home: z.object({ rack: z.string().trim().min(1).max(40), position: z.number().refine((n) => Number.isInteger(n) && n >= 1 && n <= 100, "The position has to be from 1 to 100.") }).nullable(),
});

export const colletTypeSchema = z.object({ rtaIds: z.array(z.string().min(1)).min(1).max(500), type: z.enum(COLLET_TYPES).nullable() });

const atMost = (max: number) => z.number().positive().max(max);
const rate = atMost(50_000);
/** One line of feeds and speeds, in m/min, mm/min and mm. */
export const feedLineSchema = z.object({
  unit: z.string().refine((u) => u === "MM", "Feeds and speeds are in metric now. Reload the page first."),
  material: z.enum(LINE_MATERIALS, { error: "Choose the material." }),
  operation: words(40),
  speed: z.discriminatedUnion("by", [
    z.object({ by: z.literal("rpm"), value: atMost(60_000) }),
    z.object({ by: z.literal("surface"), value: atMost(10_000) }),
  ]),
  feed: z.object({ by: z.enum(["tooth", "min"]), value: rate }).nullable(),
  plunge: z.object({ by: z.enum(["rev", "min"]), value: rate }).nullable(),
  ramp: rate.nullable(),
  retract: rate.nullable(),
  depth: atMost(1_000).nullable(),
  width: atMost(1_000).nullable(),
  coolant: z.string().refine((c) => Object.hasOwn(COOLANTS, c), "Choose a coolant."),
  notes: words(500),
});
export const feedLineActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), line: feedLineSchema }),
  z.object({ action: z.literal("material"), material: z.enum(LINE_MATERIALS) }),
  z.object({ action: z.literal("undo") }),
  z.object({ action: z.literal("reviewed") }),
  z.object({ action: z.literal("followed"), keep: z.enum(["fusion", "before"]) }),
]);
/** The fastest a machine may turn. */
export const spindleCapSchema = z.object({ maxSpindleRpm: z.number().refine((n) => Number.isInteger(n) && n >= 1_000 && n <= 60_000, "The fastest speed has to be from 1,000 to 60,000 rpm.") });
export const sendFeedsSchema = z.object({ key: z.string().length(64) });
/** Everything that waits in these libraries of Standard Tools. */
export const sendLibrariesSchema = sendFeedsSchema.extend({ libraries: z.array(z.string().min(1)).min(1).max(100) });

/** The first problem in words, for a form. */
export const firstIssue = (e: z.ZodError): string => e.issues.find((i) => i.code === "custom")?.message ?? "Something in the form isn't right. Check it and try again.";
