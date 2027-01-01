import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth";
import { loadMachine, loadMachineView } from "@/lib/machine/load";
import { machineSummary } from "@/lib/machine/summary";

/** What's in the machine now, short enough for the Fusion panel (and later the tablet). */
export const GET = withAuth(async () => {
  const machine = await loadMachine();
  if (!machine) return NextResponse.json({ error: "No machine set up yet." }, { status: 409 });
  const view = await loadMachineView(machine.id, machine.pocketCount, machine.lengthMatchTolMm.toNumber());
  return NextResponse.json(machineSummary(machine, view));
});
