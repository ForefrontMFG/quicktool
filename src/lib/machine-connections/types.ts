// What QuickTool needs from a machine, whatever control it has (docs/connections.md).

/** Where a tool is: in the spindle, a pocket, or not in the changer. */
export type PocketPosition = "SPINDLE" | number | null;

export type ToolTableRow = {
  toolNumber: number;
  pocket: PocketPosition;
  toolType: string;
  /** 0: never measured, or cleared. */
  lengthMm: number;
  lengthWearMm: number;
  diameterGeometryMm: number;
  diameterWearMm: number;
  /** Measured diameter (0 when never measured). */
  actualDiameterMm: number;
};

export type MachineStatus = {
  availability: string | null;
  controllerMode: string | null;
  runStatus: string | null;
  program: string | null;
};

export type CurrentReading = MachineStatus & { tools: ToolTableRow[] };

/** Where the machine is, from .env and quicktool.config.json. */
export type Address = { host: string; port: number };

/** Reads a machine's tool table. Only reads: nothing in QuickTool writes to a control. */
export type MachineConnection = {
  label: string;
  defaultPort: number;
  /**
   * One reading of the whole table. Throw when it can't be read or isn't whole: a length
   * that's missing isn't 0. Reading it as 0 would look like every tool was cleared, and
   * touched off again when the numbers came back. Every tool number has to be in every reading.
   */
  read(at: Address): Promise<CurrentReading>;
};

/** How a pocket is stored: "SPINDLE", "12", or null. */
export function parsePocket(stored: string | null): PocketPosition {
  if (stored === "SPINDLE") return "SPINDLE";
  const n = Number(stored ?? "");
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function pocketLabel(p: PocketPosition): string {
  if (p === "SPINDLE") return "Spindle";
  if (p === null) return "Not in changer";
  return `Pocket ${p}`;
}
