import Link from "next/link";
import { SmallBinPicker, type BinCandidate } from "@/components/small-bin-picker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireStaff } from "@/lib/auth";
import { listSmallBins, type SmallBinRow } from "@/lib/bins";
import { binName, SMALL_LIMIT } from "@/lib/small-bins";

function BinList({ title, note, bins, groups }: { title: string; note?: string; bins: SmallBinRow[]; groups: { label: string; cutters: BinCandidate[] }[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {note && <p className="mb-2 text-sm text-ink-soft">{note}</p>}
        <ul className="divide-y divide-line">
          {bins.map((b) => (
            <li key={b.bin} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 text-sm">
              <span className="w-10 font-mono text-lg font-semibold text-ink">{binName(b.bin)}</span>
              {b.holder ? (
                <span>
                  <Link href={`/components/${b.holder.id}`} className="font-medium text-ink hover:text-accent">
                    CT #{b.holder.ct} · {b.holder.name}
                  </Link>
                  {b.holder.tooBig && <span className="block text-warning">Probably too big for it</span>}
                </span>
              ) : (
                <SmallBinPicker bin={b.bin} groups={groups} />
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** The front-row 1x3 bins and the oversize drawer's, and moving cutters into them. */
export default async function SmallBinsPage() {
  await requireStaff();
  const { drawers, candidates, oversize, big, freed } = await listSmallBins();
  const small = candidates.map(({ tubeMm, ...c }) => ({ ...c, note: `tube about ${tubeMm} mm` }));
  const large = big.map(({ keptIn, ...c }) => ({ ...c, marked: keptIn !== null, note: null }));
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/components?kind=CUTTER" className="text-sm text-ink-soft hover:text-accent">
        ← Cutters
      </Link>
      <h1 className="mt-2 text-2xl font-semibold text-ink">Small and oversize bins</h1>
      <p className="mt-1 max-w-2xl text-sm text-ink-soft">
        S bins are the 1x3s in the front row of each drawer. They take cutters up to {SMALL_LIMIT}, counting on a tube 20 mm longer than the cutter; {small.length} cutters in the
        standard bins are that small. O bins are in the oversize drawer. Moving a cutter into either one frees its standard bin.
      </p>
      <div className="mt-6 grid gap-6">
        <BinList
          title="Oversize drawer"
          note="Five more show up when these are full."
          bins={oversize}
          groups={[
            { label: "Marked as oversize", cutters: large.filter((c) => c.marked) },
            { label: "Others, biggest first", cutters: large.filter((c) => !c.marked) },
          ]}
        />
        {drawers.map((d) => {
          const near = (c: { bin: number }) => c.bin >= d.firstBin && c.bin <= d.lastBin;
          return (
            <BinList
              key={d.drawer}
              title={`Drawer ${d.drawer}`}
              bins={d.bins}
              groups={[
                { label: `From this drawer (bins ${d.firstBin} to ${d.lastBin})`, cutters: small.filter(near) },
                { label: "From the other drawers", cutters: small.filter((c) => !near(c)) },
              ]}
            />
          );
        })}
      </div>
      {freed.length > 0 && <p className="mt-6 text-sm text-ink">Standard bins that are free again: {freed.join(", ")}. You can pick one when you add a cutter.</p>}
    </div>
  );
}
