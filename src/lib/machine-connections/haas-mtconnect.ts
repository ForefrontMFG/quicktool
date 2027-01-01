import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CurrentReading, MachineConnection, PocketPosition } from "./types";

// A Haas with the Next Generation Control, over its built-in MTConnect agent (docs/haas.md).
// One HTTP GET of /current. MTConnect only reads: nothing here can change the control.
//
// The tool table comes as comma-separated lists, one value per tool number, in data items
// such as `lengthgeo` and `pocket`. Those items are Haas's own, so another maker's MTConnect
// agent needs its own connection. Checked against the tool table page on the control.

// What the Pocket item says for a tool that isn't in a numbered pocket.
const SPINDLE = "0";
const NOT_IN_CHANGER = "-101";

function item(xml: string, id: string): string | null {
  const m = new RegExp(`<(\\w+)\\s[^>]*\\bdataItemId="${id}"[^>]*>([^<]*)</\\1>`).exec(xml);
  return m ? m[2].trim() : null;
}

function array(xml: string, id: string, name: string): string[] {
  const v = item(xml, id);
  if (v === null) throw new Error(`MTConnect response has no ${name} (${id})`);
  return v.split(",").map((s) => s.trim());
}

function num(s: string | undefined): number {
  const v = Number(s);
  return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : 0;
}

/**
 * The three lists a length decision rests on must each carry a real number for
 * every tool id. A value the agent reports as UNAVAILABLE (or blank) is not
 * zero: reading it as 0 would look like every offset was cleared, and every
 * tool touched off when the numbers came back.
 */
function requireNumbers(values: string[], count: number): void {
  const ok = values.length >= count && values.slice(0, count).every((s) => s !== "" && Number.isFinite(Number(s)));
  if (!ok) throw new Error("The control didn't report every tool's length.");
}

export function haasPocket(raw: string): PocketPosition {
  if (raw === SPINDLE) return "SPINDLE";
  if (raw === NOT_IN_CHANGER || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Status words the agent reports as UNAVAILABLE count as unknown. */
function status(xml: string, id: string): string | null {
  const v = item(xml, id);
  return v && v !== "UNAVAILABLE" ? v : null;
}

/** All tool numbers the control reports present or not. */
export function parseCurrent(xml: string): CurrentReading {
  const ids = array(xml, "toolid", "TOOL_ASSET_ID");
  const pockets = array(xml, "pocket", "Pocket");
  const types = array(xml, "tooltype", "ToolType");
  const lengths = array(xml, "lengthgeo", "LengthGeometry");
  const lengthWear = array(xml, "lengthwear", "LengthWear");
  const diamGeo = array(xml, "diamgeo", "DiameterGeometry");
  const diamWear = array(xml, "diamwear", "DiameterWear");
  const actualDiam = array(xml, "actualdiam", "ActualDiameter");

  if (ids.length === 0 || ids.some((id) => id === "" || !Number.isFinite(Number(id)))) {
    throw new Error("The control didn't report its tool list.");
  }
  for (const list of [lengths, lengthWear, diamWear]) requireNumbers(list, ids.length);

  const tools = ids.map((id, i) => ({
    toolNumber: Number(id),
    pocket: haasPocket(pockets[i] ?? NOT_IN_CHANGER),
    toolType: types[i] ?? "",
    lengthMm: num(lengths[i]),
    lengthWearMm: num(lengthWear[i]),
    diameterGeometryMm: num(diamGeo[i]),
    diameterWearMm: num(diamWear[i]),
    actualDiameterMm: num(actualDiam[i]),
  }));
  return {
    availability: item(xml, "avail"),
    controllerMode: status(xml, "mode"),
    runStatus: status(xml, "rstat"),
    program: status(xml, "ncprog"),
    tools,
  };
}


// macOS's Local Network privacy keeps some runtimes off the shop network while curl gets
// through, so a network failure tries curl once.
const run = promisify(execFile);

export async function fetchCurrentXml(host: string, port: number, timeoutMs = 8000): Promise<string> {
  const url = `http://${host}:${port}/current`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`MTConnect agent answered ${res.status}`);
    return await res.text();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("MTConnect agent answered")) throw err;
    try {
      const { stdout } = await run("curl", ["-s", "-f", "-m", String(Math.ceil(timeoutMs / 1000)), url], {
        maxBuffer: 10 * 1024 * 1024,
      });
      if (!stdout) throw new Error("empty response");
      return stdout;
    } catch {
      throw new Error(`Can't reach the MTConnect agent at ${host}:${port}`);
    }
  }
}

export const haasMtconnect: MachineConnection = {
  label: "Haas (MTConnect)",
  defaultPort: 8082,
  read: async ({ host, port }) => parseCurrent(await fetchCurrentXml(host, port)),
};
