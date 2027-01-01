import Link from "next/link";
import { ChangerSizeBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import type { SlotFlag, SlotRow } from "@/lib/machine/view";
import { pocketLabel } from "@/lib/machine-connections/types";
import { formatMm } from "@/lib/units";

// Pieces of the machine screen. Status is never colour alone: every badge
// carries words.

const FLAG: Record<SlotFlag, { label: string; tone: "danger" | "warning" | "neutral" }> = {
  CROWDED: { label: "Large: empty the pockets beside it", tone: "danger" },
  SHORT: { label: "Shorter than holder + stickout", tone: "danger" },
  MISMATCH: { label: "Differs from stored length", tone: "danger" },
  TOUCH_OFF: { label: "Needs a touch-off", tone: "danger" },
  NO_OFFSET: { label: "No offset on control", tone: "warning" },
  DIAM_GEO: { label: "Ø geometry set", tone: "warning" },
  NOMINAL_ONLY: { label: "Stored length is Fusion's nominal", tone: "neutral" },
  NOT_IN_LIBRARY: { label: "Not in library", tone: "neutral" },
};

export function SlotFlags({ flags }: { flags: SlotFlag[] }) {
  if (flags.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <Badge key={f} tone={FLAG[f].tone}>
          {FLAG[f].label}
        </Badge>
      ))}
    </span>
  );
}

function RtaLink({ row }: { row: SlotRow }) {
  if (!row.rta) {
    return <span className="text-ink-soft">{row.kind === "FLEX" ? "Job / guest tool" : row.kind === "PROBE" ? "Probe" : "—"}</span>;
  }
  return (
    <Link href={`/rtas/${row.rta.id}`} className="font-medium text-ink hover:text-accent">
      <span className="font-mono">#{row.rta.rtaNumber ?? "—"}</span> {row.rta.name}
      {row.rta.extension && (
        <Badge tone="accent" className="ml-1.5">
          {row.rta.extension}
        </Badge>
      )}
      <ChangerSizeBadge size={row.rta.changerSize} className="ml-1.5" />
    </Link>
  );
}

/** One pocket (or the spindle) of the carousel. */
export function PocketCard({ label, row, wide }: { label: string; row: SlotRow | null; wide?: boolean }) {
  const serious = row?.flags.some((f) => f === "CROWDED" || f === "SHORT" || f === "MISMATCH" || f === "TOUCH_OFF");
  return (
    <div
      className={cn(
        "flex min-h-24 flex-col gap-1 rounded-[var(--radius-control)] border bg-surface p-3 text-sm",
        serious ? "border-danger" : "border-line",
        wide && "sm:col-span-2",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs uppercase tracking-wide text-ink-soft">{label}</span>
        {row && <span className="font-mono font-semibold">T{row.toolNumber}</span>}
      </div>
      {row ? (
        <>
          <span className="leading-snug">
            <RtaLink row={row} />
          </span>
          <span className="font-mono text-xs text-ink-soft">{formatMm(row.reading?.lengthMm)}</span>
          <SlotFlags flags={row.flags.filter((f) => f !== "NOMINAL_ONLY")} />
        </>
      ) : (
        <span className="text-ink-soft">Empty</span>
      )}
    </div>
  );
}

/** Offset slots as a table: control vs stored. */
export function SlotTable({ rows, empty }: { rows: SlotRow[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-ink-soft">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
      <table className="w-full text-sm">
        <thead className="whitespace-nowrap border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
          <tr>
            <th scope="col" className="px-3 py-2 text-right">T</th>
            <th scope="col" className="px-3 py-2">RTA</th>
            <th scope="col" className="px-3 py-2">Where</th>
            <th scope="col" className="px-3 py-2 text-right">Control length</th>
            <th scope="col" className="px-3 py-2 text-right">Stored length</th>
            <th scope="col" className="px-3 py-2 text-right">Nominal</th>
            <th scope="col" className="px-3 py-2 text-right">L wear</th>
            <th scope="col" className="px-3 py-2 text-right">Ø wear</th>
            <th scope="col" className="px-3 py-2">Check</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.toolNumber}>
              <td className="px-3 py-2 text-right font-mono font-medium">T{r.toolNumber}</td>
              <td className="px-3 py-2">
                <RtaLink row={r} />
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-ink-soft">{r.reading ? pocketLabel(r.pocket) : "—"}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                {r.reading && r.reading.lengthMm > 0 ? formatMm(r.reading.lengthMm) : "—"}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                {r.build?.measuredMm != null ? formatMm(r.build.measuredMm) : "—"}
                {r.build && <span className="block text-xs text-ink-soft">{r.build.trusted ? "measured" : "nominal"}</span>}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{formatMm(r.rta?.nominalMm)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{r.reading ? r.reading.lengthWearMm.toFixed(3) : "—"}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{r.reading ? r.reading.diameterWearMm.toFixed(3) : "—"}</td>
              <td className="px-3 py-2">
                <SlotFlags flags={r.flags} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
