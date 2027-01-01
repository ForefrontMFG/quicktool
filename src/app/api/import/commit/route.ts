import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { syncFeedsQuietly } from "@/lib/feeds/store";
import { commitPlan } from "@/lib/import/apply";
import { loadPlan } from "@/lib/import/load";

/**
 * Commit the Standard Tools import: creates every ready holder, cutter and
 * RTA that isn't in the library yet. Safe to repeat. Never writes to Fusion.
 */
export const POST = withAuth(async () => {
  const { plan } = await loadPlan();
  try {
    const result = await commitPlan(plan);
    await syncFeedsQuietly();
    return NextResponse.json(result);
  } catch (err) {
    console.error("import commit failed", err);
    return NextResponse.json({ error: "The import failed and nothing was saved. Details are in the server log." }, { status: 500 });
  }
});
