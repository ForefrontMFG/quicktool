"use client";

import Link from "next/link";
import { Finder } from "@/components/finder";
import { ChangerSizeBadge, ExtensionBadge, ManualTouchOffBadge, StockingBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import type { ChangerSize } from "@/lib/changer-size";
import type { Filterable } from "@/lib/tool-filter";

export type ToolRow = Filterable & {
  id: string;
  number: number | null;
  name: string;
  fusionName: string | null;
  diameter: string;
  ct: string;
  stickout: string;
  gaugeLength: string;
  status: string;
  slot: string;
  manual: boolean;
  changerSize: ChangerSize | null;
  inserts: string;
  extensions: { stickoutMm: number }[];
  warnings: string[];
};

/** The RTA list with its filters. */
export function ToolFinder({ rows, toSend }: { rows: ToolRow[]; toSend: number }) {
  const looks = rows.filter((r) => r.needsLook).length;
  return (
    <Finder
      rows={rows}
      path="/rtas"
      list="rta-list"
      noun="tool"
      about="Lengths in mm; cutter Ø in the cutter's own unit."
      ranges={["out", "flute"]}
      searchFor="Search RTA #, CT #, name, part # or holder…"
      above={(filter, change) =>
        (looks > 0 || filter.look) && (
          <p className="mt-2 text-sm text-ink-soft">
            {filter.look ? "Only tools whose feeds and speeds need a look." : `${looks} tool${looks === 1 ? " has" : "s have"} feeds and speeds that need a look.`}{" "}
            <button type="button" className="font-medium text-accent hover:underline" onClick={() => change({ ...filter, look: !filter.look })}>
              {filter.look ? "Show all" : looks === 1 ? "Show it" : "Show them"}
            </button>
            {toSend > 0 && (
              <>
                {" · "}
                <Link href="/rtas/to-fusion" className="font-medium text-accent hover:underline">
                  Send to Fusion
                </Link>
              </>
            )}
          </p>
        )
      }
      empty={(filter, chips) =>
        rows.length === 0
          ? {
              title: "No RTAs yet. Run the Fusion import to bring in Standard Tools.",
              action: (
                <Link href="/import" className="text-sm font-medium text-accent hover:underline">
                  Go to Fusion import
                </Link>
              ),
            }
          : { title: filter.look && chips === 0 && !filter.q ? "All feeds and speeds are in order." : "No tools match." }
      }
    >
      {(found) => <Results rows={found} />}
    </Finder>
  );
}

function Results({ rows }: { rows: ToolRow[] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="whitespace-nowrap border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
          <tr>
            <th scope="col" className="px-3 py-3 text-right">RTA #</th>
            <th scope="col" className="px-3 py-3">Name</th>
            <th scope="col" className="px-3 py-3 text-right">Cutter Ø</th>
            <th scope="col" className="px-3 py-3 text-right">Stickout</th>
            <th scope="col" className="px-3 py-3 text-right">CT #</th>
            <th scope="col" className="px-3 py-3 text-right">Nominal GL</th>
            <th scope="col" className="px-3 py-3">Status</th>
            <th scope="col" className="px-3 py-3 text-right">Slot</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-surface-sunk">
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-medium">{r.number ?? "—"}</td>
              <td className="px-3 py-2.5">
                <Link href={`/rtas/${r.id}`} className="whitespace-nowrap font-medium text-ink hover:text-accent">
                  {r.name}
                </Link>
                {r.fusionName && <span className="block text-xs text-ink-soft">Fusion: {r.fusionName}</span>}
                {r.manual && (
                  <span className="ml-2">
                    <ManualTouchOffBadge />
                  </span>
                )}
                <ChangerSizeBadge size={r.changerSize} className="ml-2" />
                {r.inserts && <span className="block text-xs text-ink-soft">Inserts: {r.inserts}</span>}
                {r.extensions.length > 0 && (
                  <span className="ml-2">
                    <ExtensionBadge extensions={r.extensions} />
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.diameter}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold">{r.stickout}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.ct}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.gaugeLength}</td>
              <td className="px-3 py-2.5">
                <StockingBadge status={r.status} />
                {r.warnings.map((w) => (
                  <Badge key={w} tone="warning" className="ml-1">
                    {w}
                  </Badge>
                ))}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.slot}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
