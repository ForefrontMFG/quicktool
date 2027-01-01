"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Wrench, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ListKey } from "@/components/back-to-list";
import { cn } from "@/lib/cn";
import { parseSize } from "@/lib/sizes";
import { choicesFor, FACETS, filterTools, fromQuery, hiddenRetired, NO_FILTER, RANGE_TITLES, RANGED, toggle, toQuery, type FacetKey, type Filter, type Filterable, type RangeKey } from "@/lib/tool-filter";

/** Longer lists fold up to this many. */
const SHORT = 8;
/** What this list calls a group, where that's not its usual name. */
type Titles = Partial<Record<FacetKey, string>>;

type Props<T> = {
  rows: T[];
  /** Where the list is, and what its address always has. */
  path: string;
  base?: string;
  /** Under which name this browser tab keeps the filters, for the way back from a tool's page. */
  list: ListKey;
  noun: string;
  /** After the count, above the filters. */
  about: string;
  titles?: Titles;
  /** The sizes between two that this list has, besides those in a group (RANGED). */
  ranges: RangeKey[];
  searchFor: string;
  /** Between the count and the list. */
  above?: (filter: Filter, change: (next: Filter) => void) => React.ReactNode;
  empty: (filter: Filter, chips: number) => { title: string; action?: React.ReactNode };
  children: (found: T[]) => React.ReactNode;
};

/** A list with a column of filters, the way tooling sites have them. */
export function Finder<T extends Filterable>({ rows, path, base = "", list, noun, about, titles = {}, ranges, searchFor, above, empty, children }: Props<T>) {
  const address = useSearchParams().toString();
  // The address follows the filters a moment later. `written` is what's on its way there, so
  // that any other change (Back, the menu, a link) is seen for what it is and sets the filters.
  const [now, setNow] = useState(() => ({ filter: fromQuery(new URLSearchParams(address)), address, written: [] as string[] }));
  if (address !== now.address) {
    const i = now.written.indexOf(address);
    setNow(i >= 0 ? { ...now, address, written: now.written.slice(i + 1) } : { filter: fromQuery(new URLSearchParams(address)), address, written: [] });
  }
  const { filter } = now;
  /** On a narrow screen the column is folded away until it's asked for. */
  const [open, setOpen] = useState(false);

  function change(next: Filter) {
    const q = [base, toQuery(next)].filter(Boolean).join("&");
    setNow({ ...now, filter: next, written: q === (now.written.at(-1) ?? now.address) ? now.written : [...now.written, q] });
    window.history.replaceState(null, "", q ? `${path}?${q}` : path);
  }

  useEffect(() => sessionStorage.setItem(list, address), [list, address]);

  const found = filterTools(rows, filter);
  const retired = hiddenRetired(rows, filter);
  const chips = chipsOf(rows, filter, titles);
  const nothing = found.length === 0 ? empty(filter, chips.length) : null;

  return (
    <>
      <p className="mt-1 text-sm text-ink-soft" role="status">
        {found.length} {noun}
        {found.length === 1 ? "" : "s"}. {about}
      </p>
      {above?.(filter, change)}

      <div className="mt-6 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div>
          <Button type="button" variant="secondary" className="mb-4 w-full lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide the filters" : `Filters${chips.length > 0 ? ` (${chips.length})` : ""}`}
          </Button>
          <aside aria-label="Filters" className={cn("mb-6 rounded-[var(--radius-card)] border border-line bg-surface lg:block", !open && "hidden")}>
            {FACETS.map(({ key, title }) => (
              <Facet key={key} facet={key} title={titles[key] ?? title} rows={rows} filter={filter} onChange={change} />
            ))}
            {ranges.map((key) => (
              <Group key={key} title={RANGE_TITLES[key]}>
                <Range range={key} filter={filter} onChange={change} title={RANGE_TITLES[key]} />
              </Group>
            ))}
          </aside>
        </div>

        <div className="min-w-0">
          <Input type="search" value={filter.q} onChange={(e) => change({ ...filter, q: e.target.value })} placeholder={searchFor} aria-label={`Search ${noun}s`} />
          {chips.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {chips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => change(c.without)}
                  aria-label={`Remove ${c.label}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/20"
                >
                  {c.label}
                  <X aria-hidden className="size-3" />
                </button>
              ))}
              <button type="button" onClick={() => change({ ...NO_FILTER, q: filter.q, look: filter.look })} className="text-sm text-ink-soft hover:text-accent hover:underline">
                Clear all
              </button>
            </div>
          )}
          {nothing ? (
            <div className="mt-4">
              <EmptyState icon={Wrench} title={nothing.title} action={nothing.action} />
            </div>
          ) : (
            children(found)
          )}
          {retired > 0 && (
            <p className="mt-3 text-sm text-ink-soft">
              {retired} retired {noun}
              {retired === 1 ? " matches" : "s match"} too.{" "}
              <button type="button" className="font-medium text-accent hover:underline" onClick={() => change({ ...filter, picked: { ...filter.picked, kept: ["RETIRED"] } })}>
                {retired === 1 ? "Show it" : "Show them"}
              </button>
            </p>
          )}
        </div>
      </div>
    </>
  );
}

type Chip = { key: string; label: string; without: Filter };

function chipsOf(rows: Filterable[], f: Filter, titles: Titles): Chip[] {
  const picked = FACETS.flatMap(({ key, title }) =>
    (f.picked[key] ?? []).map((v): Chip => {
      const label = rows.flatMap((r) => r.facets[key] ?? []).find((x) => x.key === v)?.label ?? v;
      return { key: `${key}:${v}`, label: /^(type|material|holder|kept|coolant|maker|length|rtas)$/.test(key) ? label : `${titles[key] ?? title}: ${label}`, without: toggle(f, key, v) };
    }),
  );
  const ranges = (Object.keys(f.ranges) as RangeKey[]).flatMap((key): Chip[] => {
    const r = f.ranges[key]!;
    const [from, to] = [r.from, r.to].map((t) => (parseSize(t) ? t.trim() : ""));
    if (!from && !to) return [];
    return [{ key, label: `${RANGE_TITLES[key]}: ${from && to ? `${from} to ${to}` : from ? `from ${from}` : `up to ${to}`}`, without: { ...f, ranges: { ...f.ranges, [key]: { from: "", to: "" } } } }];
  });
  return [...picked, ...ranges];
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-b border-line px-4 py-3 last:border-b-0">
      <legend className="float-left mb-2 w-full text-sm font-semibold text-ink">{title}</legend>
      <div className="clear-both">{children}</div>
    </fieldset>
  );
}

function Facet({ facet, title, rows, filter, onChange }: { facet: FacetKey; title: string; rows: Filterable[]; filter: Filter; onChange: (f: Filter) => void }) {
  const [open, setOpen] = useState(false);
  const choices = choicesFor(rows, filter, facet);
  const ranged = RANGED[facet];
  const hasRange = Boolean(ranged && (filter.ranges[ranged]?.from || filter.ranges[ranged]?.to));
  // The boxes stay while there's something in them, also when nothing matches it.
  if (!hasRange && (choices.length === 0 || (choices.length === 1 && !choices[0].picked && !ranged))) return null;
  const long = facet !== "type" && choices.length > SHORT + 2;
  // Folded: the most common ones, still in order of size, and any that's ticked.
  const common = new Set([...choices].sort((a, b) => b.count - a.count).slice(0, SHORT));
  // Once something's ticked only that stays, so the next group is right there without scrolling.
  const picked = choices.filter((c) => c.picked);
  const folded = picked.length > 0 && !open;
  const shown = folded ? picked : long && !open ? choices.filter((c) => common.has(c)) : choices;
  function tick(value: string) {
    // The first one folds the group; after "Show all" it stays open for more.
    if (picked.length === 0) setOpen(false);
    onChange(toggle(filter, facet, value));
  }
  return (
    <Group title={title}>
      {ranged && (!folded || hasRange) && <Range range={ranged} filter={filter} onChange={onChange} title={title} />}
      <ul className={cn(ranged && (!folded || hasRange) && "mt-2", long && open && "max-h-80 overflow-y-auto")}>
        {shown.map((c) => (
          <li key={c.key}>
            <label className={cn("flex cursor-pointer items-start gap-2 py-0.5 text-sm hover:text-accent", c.count === 0 && "text-ink-soft")}>
              <input type="checkbox" checked={c.picked} onChange={() => tick(c.key)} className="mt-0.5 shrink-0 accent-accent" />
              <span className="min-w-0 flex-1">{c.label}</span>
              <span className="font-mono text-xs leading-5 text-ink-soft">{c.count}</span>
            </label>
          </li>
        ))}
      </ul>
      {(folded ? picked.length < choices.length || (ranged && !hasRange) : long || picked.length > 0) && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-2 text-sm font-medium text-accent hover:underline">
          {open ? "Show fewer" : `Show all ${choices.length}`}
        </button>
      )}
    </Group>
  );
}

function Range({ range, title, filter, onChange }: { range: RangeKey; title: string; filter: Filter; onChange: (f: Filter) => void }) {
  const now = filter.ranges[range] ?? { from: "", to: "" };
  const wrong = [now.from, now.to].some((t) => t.trim() !== "" && !parseSize(t));
  // LBS is in inches in most names, so a bare 1.4 is easily meant as inches.
  const plain = range === "lbs" && !wrong && [now.from, now.to].some((t) => /^\s*\d+\.?\d*\s*$/.test(t));
  const field = (end: "from" | "to", label: string) => (
    <Input
      value={now[end]}
      onChange={(e) => onChange({ ...filter, ranges: { ...filter.ranges, [range]: { ...now, [end]: e.target.value } } })}
      placeholder={label}
      aria-label={`${title}, ${label.toLowerCase()}`}
      autoComplete="off"
      className="h-8 px-2"
    />
  );
  return (
    <>
      <div className="flex items-center gap-2">
        {field("from", "From")}
        {field("to", "To")}
      </div>
      {plain && <p className="mt-1 text-xs text-ink-soft">Read as mm. Add &quot; for inches.</p>}
      {wrong && <p className="mt-1 text-xs text-warning">Type a size like 1/4&quot;, .25 or 6mm.</p>}
    </>
  );
}
