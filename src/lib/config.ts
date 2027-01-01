import { z } from "zod";
import raw from "../../quicktool.config.json";

// This shop's settings, from quicktool.config.json (docs/configuration.md). The file is
// yours: git ignores it, and `npm install` makes it from quicktool.config.example.json.
// Pages in the browser read it too, so nothing secret goes in it. Addresses are in .env.

const startingPoint = z.strictObject({
  surfaceMPerMin: z.number().positive(),
  /** Feed per tooth as a share of the cutter's diameter: 0.005 is 0.05 mm on a 10 mm cutter. */
  feedShareOfDiameter: z.number().positive().max(0.1),
  /** Width of cut as a share of the diameter. Null: not said. */
  stepover: z.number().positive().max(1).nullable(),
});
const startingPoints = z.strictObject({ rough: startingPoint.optional(), slot: startingPoint.optional(), finish: startingPoint.optional() });

const schema = z.strictObject({
  /** Such as "America/Chicago". Null: the computer's own. */
  timeZone: z.string().nullable(),
  machine: z
    .strictObject({
      name: z.string().min(1),
      connection: z.enum(["none", "haas-mtconnect", "csv"]),
      port: z.number().int().positive().nullable(),
      pocketCount: z.number().int().positive(),
      highestTool: z.number().int().positive().max(999),
      /** Numbers that are used again for every job. Above them, a number belongs to one tool for good. */
      jobTools: z.strictObject({ first: z.number().int().positive(), last: z.number().int().positive() }),
      probeTool: z.number().int().positive().nullable(),
      /** The fastest you let it turn. The machine page can change it later. */
      maxSpindleRpm: z.number().int().positive(),
      lengthToleranceMm: z.number().positive(),
      largeOverMm: z.number().positive(),
      /** 0: every tool is touched off by hand. Above 0 only if your programs really do measure new tools. */
      programMeasuresUpToMm: z.number().nonnegative(),
    })
    .refine((m) => m.jobTools.first <= m.jobTools.last && m.jobTools.last < m.highestTool, "jobTools has to be a range below highestTool")
    .refine((m) => m.probeTool === null || m.probeTool < m.jobTools.first, "probeTool has to be below the job tools"),
  fusion: z.strictObject({
    /** A maker's name as it's misspelled in Fusion → how it should read. */
    vendorAliases: z.record(z.string(), z.string()),
    /** A tool number two tools share → the Fusion guid of the one that keeps it. */
    numberKeepers: z.record(z.string(), z.string()),
    /** A tool's new guid → the one it had, when it was deleted and added back. */
    guidAliases: z.record(z.string(), z.string()),
    /** A tool's guid → why the import leaves it out. */
    leaveOut: z.record(z.string(), z.string()),
  }),
  /** Your own numbers. None come with QuickTool. */
  feeds: z.strictObject({
    plungeMmPerMin: z.number().positive().nullable(),
    smallPockets: z.strictObject({ underTimesDiameter: z.number().gt(1), shareOfFinishingFeed: z.number().positive().max(1) }).nullable(),
    startingPoints: z.strictObject({ "Non-Ferrous": startingPoints.optional(), Ferrous: startingPoints.optional(), Stainless: startingPoints.optional() }).nullable(),
  }),
});
export type Config = z.infer<typeof schema>;

function load(): Config {
  const read = schema.safeParse(raw);
  if (read.success) return read.data;
  throw new Error(`quicktool.config.json: ${read.error.issues.map((i) => `${i.path.join(".") || "the file"}: ${i.message}`).join("; ")}`);
}

export const CONFIG: Config = load();
export const MACHINE = CONFIG.machine;
/** The first number that belongs to one tool for good. */
export const FIRST_PERMANENT = MACHINE.jobTools.last + 1;
/** For toLocaleString: the shop's time zone, or the computer's. */
export const LOCAL_TIME: { timeZone?: string } = CONFIG.timeZone === null ? {} : { timeZone: CONFIG.timeZone };
