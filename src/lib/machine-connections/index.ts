import "server-only";
import { csvFile } from "./csv";
import { haasMtconnect } from "./haas-mtconnect";
import type { MachineConnection } from "./types";

// Every machine QuickTool can read. To add one: write a MachineConnection next to these, put
// it here, and add its name to `connection` in src/lib/config.ts (docs/connections.md).

/** "none" isn't here: a shop can use the library and plan changeovers without reading a machine. */
export const CONNECTIONS: Record<string, MachineConnection> = {
  "haas-mtconnect": haasMtconnect,
  csv: csvFile,
};
