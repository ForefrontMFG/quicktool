import Link from "next/link";
import { notFound } from "next/navigation";
import { JobToolControls } from "@/components/job-tool-controls";
import { PlanControls } from "@/components/plan-controls";
import { ChangerSizeBadge, ExtensionBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { insertLabel } from "@/lib/inserts";
import { requireStaff } from "@/lib/auth";
import { changerFor } from "@/lib/changeover/changer";
import { getPlan } from "@/lib/changeover/store";
import { shownAction } from "@/lib/panel/plan-groups";
import { formatMm } from "@/lib/units";
import { LOCAL_TIME } from "@/lib/config";

// One changeover plan: what to do per slot, printable.


const ACTION: Record<string, { label: string; order: number; how: string }> = {
  READY: { label: "Ready", order: 0, how: "In the carousel with its offset. Nothing to do." },
  LOAD_POCKET: { label: "Load to pocket", order: 1, how: "Put it in the carousel. The program checks its length." },
  MEASURED: { label: "In the machine", order: 3, how: "Nothing to load. The program measures it." },
  BUILD_TOUCH_OFF: { label: "Load + touch off", order: 4, how: "Put it in the carousel and touch it off: the program doesn't measure it." },
  TOUCH_OFF: { label: "Touch off", order: 4, how: "It's in the machine. Touch it off: the program doesn't measure it." },
  JOB_BUILD: { label: "Job build", order: 5, how: "Not in the library: build it for this job and put it in." },
};

const STATUS: Record<string, { label: string; tone: "neutral" | "accent" | "success" | "warning" | "danger" }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  LOADING: { label: "Loading", tone: "accent" },
  VERIFIED: { label: "Verified", tone: "success" },
  DONE: { label: "Done", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

const DISPOSITION: Record<string, string> = {
  KEPT_BUILT: "Kept as RTA, assembled",
  KEPT_RECIPE: "Kept as RTA, taken apart",
  DISCARDED: "Discarded",
};

const LINE: Record<string, { label: string; tone: "neutral" | "success" | "danger" }> = {
  OPEN: { label: "To do", tone: "neutral" },
  DONE: { label: "Done", tone: "success" },
};

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;
  const plan = await getPlan(id);
  if (!plan) notFound();
  const changer = await changerFor(plan);

  const lines = [...plan.lines].sort(
    (a, b) => ACTION[shownAction(a)].order - ACTION[shownAction(b)].order || (a.toolNumber ?? 999) - (b.toolNumber ?? 999),
  );
  const removals = (plan.removals as { toolNumber: number; reason: string }[]) ?? [];
  const done = plan.lines.filter((l) => l.status === "DONE").length;
  const s = STATUS[plan.status];

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/changeovers" className="text-sm text-ink-soft hover:text-accent print:hidden">
        ← Changeovers
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-ink">{plan.title}</h1>
            <Badge tone={s.tone}>{s.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-ink-soft">
            {plan.machine.name}
            {plan.documentName && ` · ${plan.documentName}`}
            {plan.setups.length > 0 && ` · ${plan.setups.join(", ")}`} · {done} of {plan.lines.length} done ·{" "}
            {plan.createdAt.toLocaleString("en-US", { ...LOCAL_TIME, dateStyle: "short", timeStyle: "short" })}
          </p>
          <p className="text-xs text-ink-soft">
            {plan.preparedAt
              ? `Prepared in Fusion ${plan.preparedAt.toLocaleString("en-US", { ...LOCAL_TIME, dateStyle: "short", timeStyle: "short" })}`
              : "Not prepared in Fusion yet"}
          </p>
        </div>
        <PlanControls
          planId={plan.id}
          status={plan.status}
          canStart={plan.errors.length === 0}
        />
      </div>

      {plan.errors.length > 0 && (
        <div role="alert" className="mt-4 rounded-[var(--radius-card)] border border-danger bg-danger/10 p-4 text-sm text-danger">
          {plan.errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}

      {changer.keepEmpty.length > 0 && (
        <div className="mt-4 rounded-[var(--radius-card)] border border-warning p-4 text-sm text-warning">
          {changer.keepEmpty.map((k) => (
            <p key={k}>{k}</p>
          ))}
        </div>
      )}

      <div className="mt-6 overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="whitespace-nowrap border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
            <tr>
              <th scope="col" className="px-3 py-2 text-right">T</th>
              <th scope="col" className="px-3 py-2">Tool</th>
              <th scope="col" className="px-3 py-2">Do</th>
              <th scope="col" className="px-3 py-2 text-right">Length</th>
              <th scope="col" className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => (
              <tr key={l.id} className="align-top">
                <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold">{l.toolNumber !== null ? `T${l.toolNumber}` : "—"}</td>
                <td className="px-3 py-2">
                  {l.rtaDefinition ? (
                    <Link href={`/rtas/${l.rtaDefinition.id}`} className="font-medium hover:text-accent">
                      <span className="font-mono">#{l.rtaDefinition.rtaNumber ?? "—"}</span> {l.rtaDefinition.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{l.description}</span>
                  )}
                  {l.rtaDefinition && l.rtaDefinition.extensions.length > 0 && (
                    <span className="ml-2">
                      <ExtensionBadge extensions={l.rtaDefinition.extensions.map((e) => ({ stickoutMm: e.stickoutMm.toNumber() }))} />
                    </span>
                  )}
                  <ChangerSizeBadge size={changer.sizes.get(l.id)} className="ml-2" />
                  {l.rtaDefinition && l.rtaDefinition.inserts.length > 0 && (
                    <span className="block text-xs text-ink">Inserts: {l.rtaDefinition.inserts.map(insertLabel).join(", ")}</span>
                  )}
                  <span className="block text-xs text-ink-soft">
                    In the document: T{l.documentToolNumber ?? "?"} {l.description}
                    {l.setups.length > 0 && ` · ${l.setups.join(", ")}`}
                  </span>
                  {l.outOfDate && (
                    <span className="mt-1 block text-xs text-warning">
                      <Badge tone="warning" className="mr-1">Out of date</Badge>
                      {l.outOfDate}
                    </span>
                  )}
                  {[...(changer.notes.get(l.id) ?? []), ...l.notes].map((note) => (
                    <span key={note} className="block text-xs text-warning">
                      {note}
                    </span>
                  ))}
                </td>
                <td className="px-3 py-2">
                  <span className="font-medium">{ACTION[shownAction(l)].label}</span>
                  {l.needsBuild && l.action !== "JOB_BUILD" && <Badge tone="warning" className="ml-2">Build first</Badge>}
                  {l.manualTouchOff && shownAction(l) === "JOB_BUILD" && (
                    <Badge tone="warning" className="ml-2">Then touch off</Badge>
                  )}
                  <span className="block text-xs text-ink-soft">{ACTION[shownAction(l)].how}</span>
                  {l.action === "JOB_BUILD" && l.disposition && (
                    <Badge tone={l.disposition === "DISCARDED" ? "neutral" : "success"} className="mt-1">
                      {DISPOSITION[l.disposition]}
                      {l.rtaDefinition?.rtaNumber ? ` #${l.rtaDefinition.rtaNumber}` : ""}
                    </Badge>
                  )}
                  {l.action === "JOB_BUILD" && !l.disposition && (plan.status === "LOADING" || plan.status === "VERIFIED") && (
                    <JobToolControls planId={plan.id} lineId={l.id} label={`T${l.toolNumber ?? "?"} ${l.description}`} />
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                  {l.controlLengthMm && <span className="block text-ink-soft">control {formatMm(l.controlLengthMm.toNumber())}</span>}
                </td>
                <td className="px-3 py-2">
                  <Badge tone={LINE[l.status].tone}>{LINE[l.status].label}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {removals.length > 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold text-ink">Take out of the carousel</h2>
          <ul className="mt-2 text-sm">
            {removals.map((r) => (
              <li key={r.toolNumber}>
                <span className="font-mono font-semibold">T{r.toolNumber}</span> <span className="text-ink-soft">· {r.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6 print:hidden">
        <h2 className="text-lg font-semibold text-ink">Prepare (Fusion)</h2>
        <p className="mt-1 text-sm text-ink-soft">
          The numbers Prepare writes into the document (T, H and D together) before posting. Press Prepare in the QuickTool
          panel in Fusion.
        </p>
        <ul className="mt-2 grid gap-x-6 text-sm sm:grid-cols-2">
          {plan.lines.map((l) => (
            <li key={l.id} className="font-mono">
              T{l.documentToolNumber ?? "?"} → {l.toolNumber !== null ? `T${l.toolNumber}` : "no slot"}{" "}
              <span className="font-sans text-ink-soft">{l.description}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
