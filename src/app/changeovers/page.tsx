import Link from "next/link";
import { ArrowLeftRight } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/changeover/store";
import { loadMachine } from "@/lib/machine/load";
import { LOCAL_TIME } from "@/lib/config";

const STATUS: Record<string, { label: string; tone: "neutral" | "accent" | "success" }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  LOADING: { label: "Loading", tone: "accent" },
  VERIFIED: { label: "Verified", tone: "success" },
  DONE: { label: "Done", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export default async function ChangeoversPage() {
  await requireStaff();
  const machine = await loadMachine();
  const plans = machine ? await listPlans(machine.id) : [];
  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="text-2xl font-semibold text-ink">Changeovers</h1>
      <p className="mt-1 text-sm text-ink-soft">
        Plans made by Tool Swap&apos;s Check from a Fusion document&apos;s setups: what to load, push, build and touch off.
      </p>
      {plans.length === 0 ? (
        <div className="mt-6">
          <EmptyState icon={ArrowLeftRight} title="No changeovers yet. Run Check in Tool Swap on a job's setups." />
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
          {plans.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div>
                <Link href={`/changeovers/${p.id}`} className="font-medium text-ink hover:text-accent">
                  {p.title}
                </Link>
                <p className="text-xs text-ink-soft">
                  {p.createdAt.toLocaleString("en-US", { ...LOCAL_TIME, dateStyle: "short", timeStyle: "short" })} ·{" "}
                  {p.lines.filter((l) => l.status === "DONE").length} of {p._count.lines} done
                  {p.errors.length > 0 && " · has problems"}
                </p>
              </div>
              <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
