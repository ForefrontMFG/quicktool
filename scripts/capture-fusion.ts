/**
 * Capture a snapshot of Fusion's "Standard Tools" cloud folder into
 * data/standard-tools.json. Read-only toward Fusion (src/lib/fusion/capture.ts).
 *
 *   npm run fusion:capture            # → data/standard-tools.json
 *   npm run fusion:capture -- out.json
 */
import "dotenv/config";
import path from "node:path";
import { captureStandardTools } from "@/lib/fusion/capture";

async function main(): Promise<void> {
  const outPath = path.resolve(process.argv[2] ?? "data/standard-tools.json");
  const { libraries, tools } = await captureStandardTools(outPath);
  console.log(`Captured ${libraries} libraries, ${tools} entries → ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
