import Link from "next/link";
import { Factory } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { MachineControls } from "@/components/machine-controls";
import { SpindleCapControl } from "@/components/spindle-cap";
import { PocketCard, SlotTable } from "@/components/machine-parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireStaff } from "@/lib/auth";
import { loadMachine, loadMachineView, loadSlotEvents } from "@/lib/machine/load";
import { formatMm } from "@/lib/units";
import { FIRST_PERMANENT, LOCAL_TIME, MACHINE } from "@/lib/config";
import { CONNECTIONS } from "@/lib/machine-connections";

// The machine view: what's in the machine right now,
// from the MTConnect poller, next to what the library holds.

const time = (d: Date) => d.toLocaleString("en-US", { ...LOCAL_TIME, dateStyle: "short", timeStyle: "medium" });

const EVENT: Record<string, string> = {
  POCKET_IN: "Into the changer",
  POCKET_OUT: "Out of the changer",
  MEASURED: "New length",
  OFFSET_CLEARED: "Offset cleared (touch off next use)",
  WEAR_CAPTURED: "Wear changed",
  ASSIGN: "Assigned",
  RELEASE: "Released",
  VERIFIED: "Verified",
};

function Tile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card>
      <CardContent className="pt-5">
        <p className="text-sm text-ink-soft">{label}</p>
        <p className="mt-1 text-2xl font-semibold text-ink">{value}</p>
        {hint && <p className="mt-1 text-xs text-ink-soft">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export default async function MachinePage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireStaff();
  const { q } = await searchParams;
  const machine = await loadMachine();
  if (!machine) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold text-ink">Machine</h1>
        <div className="mt-6">
          <EmptyState icon={Factory} title="No machine yet. Run the Fusion import; it sets up the machine in quicktool.config.json and its tool numbers." />
        </div>
      </div>
    );
  }
  const tol = machine.lengthMatchTolMm.toNumber();
  const [view, events] = await Promise.all([
    loadMachineView(machine.id, machine.pocketCount, tol),
    loadSlotEvents(machine.id),
  ]);
  const inChanger = view.pockets.filter(Boolean).length + (view.spindle ? 1 : 0);
  const nominal = view.rows.filter((r) => r.flags.includes("NOMINAL_ONLY")).length;
  const term = q?.trim().toLowerCase();
  const resident = view.rows
    .filter((r) => r.kind === "RESIDENT")
    .filter((r) => !term || `t${r.toolNumber} ${r.rta?.rtaNumber ?? ""} ${r.rta?.name ?? ""}`.toLowerCase().includes(term));
  const flex = view.rows.filter((r) => r.kind !== "RESIDENT");

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink">{machine.name}</h1>
          <p className="mt-1 text-sm text-ink-soft">
            {[machine.availability, machine.controllerMode, machine.runStatus, machine.program].filter(Boolean).join(" · ") ||
              "No reading yet"}
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            {CONNECTIONS[machine.connection]?.label ?? "Not connected"} {machine.host || "(no address)"} · last read{" "}
            {machine.lastGoodPollAt ? time(machine.lastGoodPollAt) : "never"}
            {machine.stale && (
              <Badge tone="warning" className="ml-2">
                Not current: is the poller running?
              </Badge>
            )}
          </p>
          <SpindleCapControl machineId={machine.id} maxRpm={machine.maxSpindleRpm} />
          {machine.lastPollError && (
            <p role="alert" className="mt-1 text-sm text-danger">
              Last poll failed: {machine.lastPollError}
            </p>
          )}
        </div>
        <MachineControls machineId={machine.id} nominalCount={nominal} />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="In the changer" value={`${inChanger} / ${machine.pocketCount + 1}`} hint="pockets + spindle" />
        <Tile label="Needs a look" value={view.attention.length} hint="short, length mismatch, crowded, Ø geometry" />
        <Tile label="On Fusion's nominal" value={nominal} hint="the control has a real length" />
        <Tile label="Resident RTAs with no offset" value={view.noOffset.length} hint="touch off when first loaded" />
      </div>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">Carousel</h2>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <PocketCard label="Spindle" row={view.spindle} wide />
          {view.pockets.map((row, i) => (
            <PocketCard key={i} label={`Pocket ${i + 1}`} row={row} />
          ))}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">Needs a look</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Shorter than holder + stickout is the one to act on before running: the holder may sit closer to the part than
          Fusion simulated. Longer is fine.
        </p>
        <div className="mt-3">
          <SlotTable rows={view.attention} empty="Nothing flagged." />
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">Probe and flex slots (T1–T20)</h2>
        <div className="mt-3">
          <SlotTable rows={flex} empty="No slots." />
        </div>
      </section>

      <section className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-semibold text-ink">Permanent tool numbers (T{FIRST_PERMANENT}–T{MACHINE.highestTool})</h2>
          <form method="GET" className="w-72">
            <Input type="search" name="q" defaultValue={q} placeholder="Search T#, RTA # or name…" aria-label="Search resident slots" />
          </form>
        </div>
        <div className="mt-3">
          <SlotTable rows={resident} empty="No resident slots match." />
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">Prebuilt, out of the machine</h2>
        {view.outOfMachine.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">Every built resident RTA is in the changer.</p>
        ) : (
          <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {view.outOfMachine.map((r) => (
              <li key={r.toolNumber}>
                <span className="font-mono">T{r.toolNumber}</span>{" "}
                <Link href={`/rtas/${r.rta!.id}`} className="hover:text-accent">
                  {r.rta!.name}
                </Link>{" "}
                <span className="text-ink-soft">· {r.rta!.rackLabel ?? "no rack position yet"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">History</h2>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">Nothing yet. Changes on the control show here as the poller sees them.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
                <span>
                  <span className="font-mono">T{e.slot.toolNumber}</span> {EVENT[e.type] ?? e.type}
                  {e.lengthMm && <span className="font-mono"> {formatMm(e.lengthMm.toNumber())}</span>}
                  {e.pocket && <span className="text-ink-soft"> · {e.pocket === "SPINDLE" ? "spindle" : `pocket ${e.pocket}`}</span>}
                  {e.rtaBuild && (
                    <span className="text-ink-soft">
                      {" "}
                      · RTA #{e.rtaBuild.rtaDefinition.rtaNumber} build {e.rtaBuild.buildSeq}
                    </span>
                  )}
                </span>
                <span className="text-xs text-ink-soft">
                  {time(e.createdAt)} · {e.source}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
