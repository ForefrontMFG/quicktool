"use client";

import Link from "next/link";
import { Finder } from "@/components/finder";
import { kindLabel } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import type { Filterable } from "@/lib/tool-filter";

export type CutterRow = Filterable & {
  id: string;
  ct: number | null;
  bin: string | null;
  name: string;
  insert: boolean;
  /** Under the name: an insert's grade, Fusion's name, whether it's still in use. */
  notes: string[];
  /** Where it is when it doesn't fit its bin. */
  oversize: string | null;
  maker: string;
  partNumber: string | null;
  diameter: string;
  flutes: number | null;
  rtas: number;
};

/** The Cutters tab: the RTA list's filters, for cutters. */
export function CutterFinder({ rows }: { rows: CutterRow[] }) {
  return (
    <Finder
      rows={rows}
      path="/components"
      base="kind=CUTTER"
      list="cutter-list"
      noun="cutter"
      about="Sizes in the cutter's own unit."
      titles={{ kept: "Status" }}
      ranges={["flute"]}
      searchFor="Search description, vendor, part #, CT # or bin…"
      empty={() => ({ title: rows.length === 0 ? "No cutters yet." : "No cutters match." })}
    >
      {(found) => <Results rows={found} />}
    </Finder>
  );
}

function Results({ rows }: { rows: CutterRow[] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="whitespace-nowrap border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
          <tr>
            <th scope="col" className="px-3 py-3 text-right">CT #</th>
            <th scope="col" className="px-3 py-3 text-right">Bin</th>
            <th scope="col" className="px-3 py-3">Description</th>
            <th scope="col" className="px-3 py-3">Vendor</th>
            <th scope="col" className="px-3 py-3">Part #</th>
            <th scope="col" className="px-3 py-3 text-right">Ø</th>
            <th scope="col" className="px-3 py-3 text-right">Flutes</th>
            <th scope="col" className="px-3 py-3 text-right">RTAs</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-surface-sunk">
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-medium">{r.ct ?? "—"}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.bin ?? "—"}</td>
              <td className="px-3 py-2.5">
                <Link href={`/components/${r.id}`} className="whitespace-nowrap font-medium text-ink hover:text-accent">
                  {r.name}
                </Link>
                {r.insert && <Badge className="ml-2">{kindLabel("INSERT")}</Badge>}
                {r.notes.map((n) => (
                  <span key={n} className="block text-xs text-ink-soft">
                    {n}
                  </span>
                ))}
                {r.oversize && <span className="block text-xs font-medium text-warning">Oversize: tool in {r.oversize}</span>}
              </td>
              <td className="px-3 py-2.5">{r.maker || "—"}</td>
              <td className="px-3 py-2.5 font-mono">{r.partNumber ?? <span className="text-warning">none</span>}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.diameter}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.flutes ?? "—"}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{r.rtas}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
