import Link from "next/link";
import { CircleDot } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ColletTypes, type ColletGroup } from "@/components/collet-types";
import { CutterFinder, type CutterRow } from "@/components/cutter-finder";
import { kindsLabel } from "@/components/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isAppCutter, isAppHolderKey } from "@/lib/app-made";
import { requireStaff } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { COMPONENT_KINDS, listComponents, listCutters, parseComponentKind } from "@/lib/components";
import { COLLET_TYPE_LABEL, colletLabel } from "@/lib/collets";
import { parseCutterGeometry, parseHolderGeometry, parsePartGeometry } from "@/lib/geometry";
import { insertLabel } from "@/lib/inserts";
import { materialsOf } from "@/lib/materials";
import { diameterLabel } from "@/lib/naming";
import { listColletUses, listStockedCollets } from "@/lib/parts";
import { binName, isOversizeBin } from "@/lib/small-bins";
import { cutterFacets } from "@/lib/tool-filter";
import { formatMm, formatNative, type LengthUnit } from "@/lib/units";

/** A part's size in words, for the kinds that have one. */
function partDetail(kind: string, geometry: unknown, unit: LengthUnit): string {
  if (kind === "HOLDER") return formatMm(parseHolderGeometry(geometry)?.gaugeLengthMm);
  const g = parsePartGeometry(geometry);
  if (kind === "COLLET") return [g.sizeMm && diameterLabel(g.sizeMm, unit), g.series, g.colletType && COLLET_TYPE_LABEL[g.colletType]].filter(Boolean).join(" ") || "—";
  if (kind === "EXTENSION") return [g.shankMm && `${diameterLabel(g.shankMm, unit)} shank`, g.series && `takes ${g.series}`].filter(Boolean).join(", ") || "—";
  return g.size || "—";
}

function cutterRow(i: Awaited<ReturnType<typeof listCutters>>[number]): CutterRow {
  const g = parseCutterGeometry(i.geometry);
  const part = parsePartGeometry(i.geometry);
  const insert = i.kind === "INSERT";
  const rtas = [...i.cutterOf, ...i.insertOf.map((x) => x.rtaDefinition)];
  const bin = i.binAssignments[0] ? binName(i.binAssignments[0].binNumber) : null;
  const uses = i._count.cutterOf + i._count.insertOf;
  const fusionName = i.fusionName !== i.description ? i.fusionName : null;
  const notes = [
    insert && [part.grade, part.workMaterial && `for ${part.workMaterial.toLowerCase()}`].filter(Boolean).join(", "),
    isAppCutter(i) && i.status === "ACTIVE" && "Not in Fusion yet",
    fusionName && `Fusion: ${fusionName}`,
    i.status !== "ACTIVE" && (i.status === "RETIRED" ? "Retired" : "Being used up"),
  ];
  return {
    id: i.id,
    ct: i.cuttingToolNumber,
    bin,
    name: i.description,
    insert,
    notes: notes.filter((n): n is string => !!n),
    oversize: i.storageLocation,
    maker: i.manufacturer,
    partNumber: i.partNumber,
    diameter: formatNative(g.diameterMm, i.nativeUnit),
    flutes: g.flutes ?? null,
    rtas: uses,
    facets: cutterFacets({ name: i.description, geometry: g, unit: i.nativeUnit, materials: materialsOf({ materials: rtas.flatMap((r) => r.materials), cuttingData: rtas.flatMap((r) => r.cuttingData) }), lbsMm: i.lbsMm?.toNumber(), insert, maker: i.manufacturer, lengthStyle: i.lengthStyle, onRta: uses > 0, status: i.status }),
    sizes: { dia: g.diameterMm || null, flute: g.fluteLengthMm || null, lbs: i.lbsMm?.toNumber() ?? null },
    numbers: [i.cuttingToolNumber, i.formerCuttingToolNumber, bin].filter((n) => n !== null).map((n) => String(n).toLowerCase()),
    search: [i.description, i.fusionName, i.manufacturer, i.partNumber, (i.storageLocation || i.binAssignments.some((b) => isOversizeBin(b.binNumber))) && `oversize ${i.storageLocation ?? ""}`].filter(Boolean).join(" ").toLowerCase(),
    retired: i.status === "RETIRED",
    needsLook: false,
  };
}

async function colletGroups(): Promise<ColletGroup[]> {
  const [uses, stocked] = await Promise.all([listColletUses(), listStockedCollets()]);
  const groups = new Map<string, { order: [string, number]; group: ColletGroup }>();
  for (const { use, ...rta } of uses) {
    const label = colletLabel({ ...use, type: null });
    const size = use.size;
    const at = groups.get(label) ?? { order: [use.series, size?.mm ?? 0] as [string, number], group: { label, uses: [],
      addHref: `/components/new?kind=COLLET&series=${use.series}${size && !size.odd ? `&size=${encodeURIComponent(diameterLabel(size.mm, size.unit))}` : ""}`,
      stocked: stocked
        .filter((c) => c.series?.toUpperCase() === use.series && !!size && !!c.sizeMm && Math.abs(c.sizeMm - size.mm) < 0.02)
        .map((c) => ({ id: c.id, name: c.description, where: c.storageLocation })),
    } };
    at.group.uses.push({ ...rta, type: use.type });
    groups.set(label, at);
  }
  return [...groups.values()].sort((a, b) => a.order[0].localeCompare(b.order[0], "en", { numeric: true }) || a.order[1] - b.order[1]).map((g) => g.group);
}

export default async function ComponentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; kind?: string }>;
}) {
  await requireStaff();
  const { q, kind: rawKind } = await searchParams;
  const kind = parseComponentKind(rawKind) ?? "CUTTER";
  const isCutter = kind === "CUTTER";
  // The cutters are filtered in the browser, like the RTAs.
  const cutters = isCutter ? (await listCutters()).map(cutterRow) : [];
  const items = isCutter ? [] : await listComponents({ q, kind });
  const collets = kind === "COLLET" && !q ? await colletGroups() : [];

  return (
    <div className={cn("mx-auto", isCutter ? "max-w-[96rem]" : "max-w-6xl")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Components</h1>
          <p className="mt-1 text-sm text-ink-soft">Everything a tool is built from.</p>
        </div>
        <div className="flex gap-2">
          {isCutter && (
            <Link href="/components/small-bins" className={buttonVariants({ size: "sm", variant: "secondary" })}>
              Small and oversize bins
            </Link>
          )}
          <Link href={`/components/new?kind=${kind === "BODY" ? "CUTTER" : kind}`} className={buttonVariants({ size: "sm" })}>
            Add a part
          </Link>
        </div>
      </div>

      <nav aria-label="Component kind" className="mt-6 flex flex-wrap gap-x-1 border-b border-line">
        {COMPONENT_KINDS.map((k) => (
          <Link
            key={k}
            href={`/components?kind=${k}${q && !isCutter ? `&q=${encodeURIComponent(q)}` : ""}`}
            aria-current={k === kind ? "page" : undefined}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium",
              k === kind ? "border-accent text-accent" : "border-transparent text-ink-soft hover:text-ink",
            )}
          >
            {kindsLabel(k)}
          </Link>
        ))}
      </nav>

      {isCutter ? (
        <div className="mt-4">
          <CutterFinder rows={cutters} />
        </div>
      ) : (
        <OtherParts kind={kind} q={q} items={items} collets={collets} />
      )}
    </div>
  );
}

/** The list for every other kind, searched on the server. */
function OtherParts({ kind, q, items, collets }: { kind: string; q?: string; items: Awaited<ReturnType<typeof listComponents>>; collets: ColletGroup[] }) {
  return (
    <>
      <form method="GET" className="mt-4 flex gap-3">
        <input type="hidden" name="kind" value={kind} />
        <Input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search description, vendor or part #…"
          aria-label="Search components"
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>

      {collets.length > 0 && <ColletTypes groups={collets} />}
      {kind === "COLLET" && !q && <h2 className="mt-8 text-lg font-semibold text-ink">Collets in the parts list</h2>}

      {items.length === 0 ? (
        <div className="mt-6">
          <EmptyState icon={CircleDot} title={q ? "Nothing matches that search." : kind === "BODY" ? "No bodies yet. Open a cutter and choose Body with inserts." : `No ${kind === "OTHER" ? "other parts" : kindsLabel(kind).toLowerCase()} yet.`} />
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
          <table className="w-full text-sm">
            <thead className="whitespace-nowrap border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
              <tr>
                <th scope="col" className="px-4 py-3">Description</th>
                <th scope="col" className="px-4 py-3">Vendor</th>
                <th scope="col" className="px-4 py-3">Part #</th>
                <th scope="col" className="px-4 py-3">{kind === "HOLDER" ? "Gauge length" : kind === "BODY" ? "Inserts" : "Size"}</th>
                <th scope="col" className="px-4 py-3">Kept in</th>
                <th scope="col" className="px-4 py-3 text-right">{["HOLDER", "EXTENSION", "BODY"].includes(kind) ? "RTAs" : "Used on"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((i) => {
                const uses = i._count.holderOf + i._count.cutterOf + i._count.colletOf + i._count.extensionOf + i._count.insertOf + i._count.partOf;
                return (
                  <tr key={i.id} className="hover:bg-surface-sunk">
                    <td className="px-4 py-2.5">
                      <Link href={`/components/${i.id}`} className="whitespace-nowrap font-medium text-ink hover:text-accent">
                        {i.description}
                      </Link>
                      {(isAppCutter(i) || isAppHolderKey(i.importKey)) && i.status === "ACTIVE" && <span className="block text-xs text-ink-soft">Not in Fusion yet</span>}
                      {i.fusionName && i.fusionName !== i.description && (
                        <span className="block text-xs text-ink-soft">Fusion: {i.fusionName}</span>
                      )}
                      {i.status !== "ACTIVE" && (
                        <span className="block text-xs text-ink-soft">{i.status === "RETIRED" ? "Retired" : "Being used up"}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">{i.manufacturer || "—"}</td>
                    <td className="px-4 py-2.5 font-mono">{i.partNumber ?? <span className="text-warning">none</span>}</td>
                    <td className="px-4 py-2.5">
                      {kind === "BODY"
                        ? [...new Set(i.cutterOf.flatMap((r) => r.inserts.map(insertLabel)))].map((label) => (
                            <span key={label} className="block whitespace-nowrap">
                              {label}
                            </span>
                          ))
                        : partDetail(kind, i.geometry, i.nativeUnit)}
                    </td>
                    <td className="px-4 py-2.5">{i.storageLocation ?? "—"}</td>
                    <td className="px-4 py-2.5 text-right font-mono whitespace-nowrap">{uses}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
