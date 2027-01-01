/**
 * Reads the machine's tool table every MACHINE_POLL_SECONDS (default 15) and keeps the machine
 * view, the in/out log and the builds' lengths and wear in step. Only reads. Run exactly one,
 * beside the app.
 *
 *   npm run poller            # keep reading
 *   npm run poller -- --once  # one read, then exit
 */
import { MACHINE } from "@/lib/config";
import "dotenv/config";
import { db } from "@/lib/db";
import { pollMachine } from "@/lib/machine/poll";
import { ensureMachine } from "@/lib/machines";
import { LOCAL_TIME } from "@/lib/config";

const seconds = Math.max(5, Number(process.env.MACHINE_POLL_SECONDS ?? 15));
const once = process.argv.includes("--once");
let stopping = false;
// A machine that's off every night: log the drop and the return, not every miss.
let lastError: string | null = null;

async function pollOnce(machineId: string): Promise<void> {
  const r = await pollMachine(machineId);
  const at = new Date().toLocaleString("en-US", LOCAL_TIME);
  if (!r.ok) {
    if (r.error !== lastError) console.error(`${at} poll failed: ${r.error}`);
    lastError = r.error;
    return;
  }
  if (lastError !== null) console.log(`${at} reading again`);
  lastError = null;
  for (const c of r.changes) console.log(`${at} T${c.toolNumber} ${c.type}`, JSON.stringify(c));
  if (once) console.log(`${at} read ok, ${r.changes.length} change(s)`);
}

async function main(): Promise<void> {
  const machine = await db.$transaction((tx) => ensureMachine(tx));
  console.log(`Reading ${MACHINE.name} at ${machine.host || "(no address)"} every ${seconds}s`);
  process.on("SIGINT", () => (stopping = true));
  process.on("SIGTERM", () => (stopping = true));
  do {
    try {
      await pollOnce(machine.id);
    } catch (err) {
      // Never let one bad poll stop the loop; it's logged for a person to see.
      console.error("poll crashed:", err);
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, seconds * 1000));
  } while (!stopping);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
