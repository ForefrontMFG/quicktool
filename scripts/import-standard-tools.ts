/**
 * Standard Tools import from the command line (the review screen at
 * /import does the same).
 *
 *   npm run import:plan     # print the plan and the review queue
 *   npm run import:commit   # create everything that's ready
 *
 * Reads data/standard-tools.json and data/old-tools.json. Never writes to
 * Fusion; never talks to the machine. Safe to re-run.
 */
import "dotenv/config";
import { commitPlan } from "@/lib/import/apply";
import { loadPlan } from "@/lib/import/load";
import { db } from "@/lib/db";
import { syncFeeds } from "@/lib/feeds/store";

async function main(): Promise<void> {
  const { plan, summary } = await loadPlan();
  console.log(`Snapshot: ${plan.source}, captured ${plan.capturedAt ?? "?"}`);
  console.log(
    `RTAs: ${summary.rtas.ready} ready, ${summary.rtas.exists} already in library, ` +
      `${summary.rtas.blocked} waiting on review, ${summary.rtas.skipped} left out`,
  );
  console.log(`New items: ${summary.holdersToCreate} holders, ${summary.cuttersToCreate} cutters`);
  console.log(`Review: ${summary.openBlocking} blocking, ${summary.openWarnings} warnings open`);
  for (const item of plan.review.filter((i) => i.resolution === null)) {
    console.log(`  ${item.blocking ? "BLOCKING" : "warning "}  ${item.title}`);
  }

  if (process.argv.includes("--commit")) {
    const result = await commitPlan(plan);
    console.log("\nCommitted:", result);
    console.log("Feeds and speeds:", await syncFeeds());
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
