import Link from "next/link";
import { CommitImportButton } from "@/components/commit-import-button";
import { ReadFusionButton } from "@/components/read-fusion-button";
import { ReplaceCutterCard } from "@/components/replace-cutter-card";
import { ReviewItemCard } from "@/components/review-item-card";
import { Card, CardContent } from "@/components/ui/card";
import { requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadPlan } from "@/lib/import/load";
import { isSample } from "@/lib/import/sources";
import { count } from "@/lib/format";
import { listMadeInApp } from "@/lib/new-items";
import { listReplacements } from "@/lib/replace";
import { LOCAL_TIME } from "@/lib/config";

function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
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

export default async function ImportPage() {
  await requireStaff();
  const [{ plan, summary }, runs, rtaRows, made] = await Promise.all([
    loadPlan(),
    db.importRun.findMany({ orderBy: { createdAt: "desc" }, take: 5 }),
    db.rtaDefinition.findMany({ where: { fusionGuid: { not: null } }, select: { id: true, fusionGuid: true } }),
    listMadeInApp(),
  ]);
  const replacements = await listReplacements(plan);
  const rtaIdByGuid = Object.fromEntries(rtaRows.map((r) => [r.fusionGuid!, r.id]));
  const open = plan.review.filter((i) => i.resolution === null);
  const decided = plan.review.filter((i) => i.resolution !== null);
  const nothingToDo = summary.toLink === 0 && summary.rtas.ready === 0 && summary.holdersToCreate === 0 && summary.cuttersToCreate === 0;
  // Not the ones that are found in Fusion: those are listed at the button.
  const toMake = [
    ...made.rtas.filter((r) => !plan.links.rtas.some((l) => l.id === r.id)).map((r) => ({ href: `/rtas/${r.id}`, label: `RTA #${r.rtaNumber} ${r.name}` })),
    ...made.holders.filter((h) => !plan.links.holders.some((l) => l.from === h.importKey)).map((h) => ({ href: `/components/${h.id}`, label: `Holder ${h.description}` })),
  ];
  const leftOut = plan.rtas.filter((r) => r.status === "skipped");

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-semibold text-ink">Fusion import: Standard Tools</h1>
      <p className="mt-1 text-sm text-ink-soft">
        Snapshot of Fusion&apos;s &quot;Standard Tools&quot; folder
        {plan.capturedAt && ` captured ${new Date(plan.capturedAt).toLocaleString("en-US", LOCAL_TIME)}`}.
        Read-only toward Fusion: nothing on this page writes to a Fusion library or sends anything to the machine.
      </p>
      {isSample() && (
        <p className="mt-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 text-sm text-ink">
          These are the sample tools that come with QuickTool, to try it with. Press Read Fusion again to see yours. If you import the samples first, start over
          with an empty database before you import your own.
        </p>
      )}
      <ReadFusionButton />

      {replacements.length > 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold text-ink">
            Changed cutters <span className="text-sm font-normal text-ink-soft">({replacements.length})</span>
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            Fusion has another cutter in these tools. Replace each one when the old cutter comes out of its holder. Until then, new programs with the new
            cutter treat it as a job tool. Programs you&apos;ve already posted call the same T#, so after the swap they&apos;d run the new cutter: check and
            repost them before you use them again.
          </p>
          <ul className="mt-3 space-y-3">
            {replacements.map((r) => (
              <ReplaceCutterCard key={`${r.oldRtaId}:${r.seen.cutterKey}:${r.seen.holderKey}:${r.seen.stickoutMm}`} item={r} />
            ))}
          </ul>
        </section>
      )}

      {toMake.length > 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold text-ink">
            To add in Fusion <span className="text-sm font-normal text-ink-soft">({toMake.length})</span>
          </h2>
          <p className="mt-1 text-sm text-ink-soft">Made in the app and not in Fusion as it was last read. Each page says what to type there.</p>
          <ul className="mt-2 text-sm">
            {toMake.map((m) => (
              <li key={m.href}>
                <Link href={m.href} className="text-accent hover:underline">
                  {m.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="Ready to import" value={summary.rtas.ready} hint="RTAs" />
        <Tile label="Already in library" value={summary.rtas.exists} hint="RTAs" />
        <Tile label="Waiting on review" value={summary.rtas.blocked} hint={`${summary.openBlocking} blocking items`} />
        <Tile label="Left out" value={summary.rtas.skipped} hint="by a decision below" />
      </div>

      <div className="mt-6 flex flex-wrap items-start justify-between gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <div className="text-sm">
          <p className="font-medium text-ink">
            {nothingToDo
              ? "Everything that's ready is already in the library."
              : `A commit creates ${count(summary.rtas.ready, "RTA")}, ${count(summary.cuttersToCreate, "cutter")} and ${count(summary.holdersToCreate, "holder")}.`}
          </p>
          {summary.toLink > 0 && (
            <p className="mt-1">
              Made in the app and in Fusion now:{" "}
              {[...plan.links.rtas.map((r) => `RTA #${r.rtaNumber}`), ...plan.links.cutters.map((c) => c.description), ...plan.links.holders.map((h) => h.holder.description)].join(", ")}. They&apos;re linked, not added
              again, and keep their numbers.
            </p>
          )}
          <p className="mt-1 text-ink-soft">
            Tools held by a blocking item stay out until it&apos;s decided; commit again after deciding. Lengths come in as
            NOMINAL (untrusted) until the first OTS capture.
          </p>
        </div>
        <CommitImportButton readyCount={summary.rtas.ready} disabled={nothingToDo} />
      </div>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">
          Review queue <span className="text-sm font-normal text-ink-soft">({open.length} open)</span>
        </h2>
        {open.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">Nothing waiting on you.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {open.map((i) => (
              <ReviewItemCard key={i.key} item={i} rtaIdByGuid={rtaIdByGuid} />
            ))}
          </ul>
        )}
      </section>

      {decided.length > 0 && (
        <section className="mt-8">
          <details>
            <summary className="cursor-pointer text-lg font-semibold text-ink">
              Decided <span className="text-sm font-normal text-ink-soft">({decided.length})</span>
            </summary>
            <ul className="mt-3 space-y-3">
              {decided.map((i) => (
                <ReviewItemCard key={i.key} item={i} rtaIdByGuid={rtaIdByGuid} />
              ))}
            </ul>
          </details>
        </section>
      )}

      {leftOut.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold text-ink">Left out by a decision</h2>
          <ul className="mt-2 text-sm">
            {leftOut.map((r) => (
              <li key={r.fusionGuid}>
                <span className="font-mono">T{r.fusionToolNumber}</span> {r.description}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-ink">Import history</h2>
        {runs.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">Not imported yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface text-sm">
            {runs.map((run) => {
              const s = run.summary as { rtasCreated?: number; cuttersCreated?: number; holdersCreated?: number };
              return (
                <li key={run.id} className="flex justify-between px-5 py-3">
                  <span>{run.createdAt.toLocaleString("en-US", LOCAL_TIME)}</span>
                  <span className="text-ink-soft">
                    {count(s.rtasCreated ?? 0, "RTA")} · {count(s.cuttersCreated ?? 0, "cutter")} · {count(s.holdersCreated ?? 0, "holder")}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-sm text-ink-soft">
          Browse the result under <Link href="/rtas" className="text-accent hover:underline">RTAs</Link> and{" "}
          <Link href="/components" className="text-accent hover:underline">Components</Link>.
        </p>
      </section>
    </div>
  );
}
