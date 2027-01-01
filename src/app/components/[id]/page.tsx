import Link from "next/link";
import { notFound } from "next/navigation";
import { BinControls } from "@/components/bin-controls";
import { CompanionControl, JoinBodyControl, SplitBodyControl } from "@/components/body-controls";
import { DetailList } from "@/components/detail-list";
import { MadeHereControls } from "@/components/made-here-controls";
import { PartControls } from "@/components/part-form";
import { ItemStatusBadge, kindLabel, kindsLabel, StockingBadge } from "@/components/status-badge";
import { BackToList } from "@/components/back-to-list";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppCutter, isAppHolderKey, isWithdrawn } from "@/lib/app-made";
import { requireStaff } from "@/lib/auth";
import { listBinChoices } from "@/lib/bins";
import { cn } from "@/lib/cn";
import { COLLET_TYPE_LABEL } from "@/lib/collets";
import { getComponent, listDrawers, listPickable } from "@/lib/components";
import { draftOf, typedSize } from "@/lib/cutter-form";
import { cutterSizes } from "@/lib/cutter-size";
import { insertLabel } from "@/lib/inserts";
import { parseCutterGeometry, parseHolderGeometry, parsePartGeometry } from "@/lib/geometry";
import { COMPANION_KINDS, hasCt, isCompanionOwner, isHandKind } from "@/lib/kinds";
import { diameterLabel } from "@/lib/naming";
import { listMakers } from "@/lib/new-items";
import { binName, smallFit } from "@/lib/small-bins";
import { cutterLocationLabel } from "@/lib/storage";
import { formatMm, formatNative, type LengthUnit } from "@/lib/units";

/** Taps, probes and the like never take inserts. */
const cutterCanHaveInserts = (geometry: unknown) => !/^(tap|probe)/.test(parseCutterGeometry(geometry).fusionType ?? "");

const sizeText = (mm: number | null | undefined, unit: LengthUnit) => (mm ? diameterLabel(mm, unit) : "");

function partRows(kind: string, g: ReturnType<typeof parsePartGeometry>, unit: LengthUnit): [string, React.ReactNode][] {
  if (kind === "COLLET") return [["Size", sizeText(g.sizeMm, unit) || "—"], ["Series", g.series ?? "—"], ["Type", g.colletType ? COLLET_TYPE_LABEL[g.colletType] : "Not set"]];
  if (kind === "EXTENSION") return [["Its shank", sizeText(g.shankMm, unit) || "—"], ["Collet it takes", g.series ?? "None"], ["Overall length", sizeText(g.lengthMm, unit) || "—"]];
  if (kind === "INSERT") return [["Grade", g.grade ?? "—"], ["For", g.workMaterial ?? "—"]];
  return [["Size", g.size ?? "—"]];
}

export default async function ComponentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;
  const [item, drawers] = await Promise.all([getComponent(id), listDrawers()]);
  if (!item) notFound();

  const ct = hasCt(item.kind) ? item.cuttingToolNumber : null;
  const binChoices = ct !== null ? await listBinChoices() : [];
  const waitingFor = item.supersedes.find((s) => s.status === "PHASING_OUT");
  const unit = item.nativeUnit;
  const holder = item.kind === "HOLDER" ? parseHolderGeometry(item.geometry) : null;
  const cutter = parseCutterGeometry(item.geometry);
  const openBin = item.binAssignments.find((b) => b.status === "OPEN")?.binNumber ?? null;
  const rtas = [...item.holderOf, ...item.cutterOf, ...item.colletOf, ...item.extensionOf.map((e) => e.rtaDefinition), ...item.insertOf.map((i) => i.rtaDefinition)];
  const part = parsePartGeometry(item.geometry);
  const isBody = item.kind === "BODY";
  const fromFusion = item.kind === "CUTTER" || isBody || item.importKey !== null;
  // A solid cutter can still turn out to be a body: its page offers the inserts already in the library.
  const canSplit = item.kind === "CUTTER" && item.cuttingToolNumber !== null && item.status === "ACTIVE" && cutterCanHaveInserts(item.geometry);
  const inserts = canSplit ? (await listPickable(["INSERT"])).map((i) => ({ id: i.id, ct: i.cuttingToolNumber, name: i.description })) : [];
  const companions = isCompanionOwner(item.kind) ? await listPickable([...COMPANION_KINDS]) : [];
  const native = (mm: number | null | undefined) => formatNative(mm, unit);
  // Made in the app: everything about it can still be put right here.
  const appCutter = item.kind === "CUTTER" && isAppCutter(item);
  const appHolder = isAppHolderKey(item.importKey) && item.status !== "RETIRED";
  const makers = appCutter || appHolder ? await listMakers() : [];
  const isHandPart = isHandKind(item.kind) && item.importKey === null;

  return (
    <div className="mx-auto max-w-4xl">
      {item.kind === "CUTTER" || item.kind === "INSERT" ? (
        <BackToList list="cutter-list" />
      ) : (
        <Link href={`/components?kind=${item.kind}`} className="text-sm text-ink-soft hover:text-accent">
          ← {kindsLabel(item.kind)}
        </Link>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-ink">{item.description}</h1>
        <ItemStatusBadge status={item.status} />
        {(isAppCutter(item) || appHolder) && item.status === "ACTIVE" && <Badge>Not in Fusion yet</Badge>}
      </div>
      <p className="mt-1 text-ink-soft">
        {kindLabel(item.kind)} · {item.manufacturer || "no vendor"} · {item.partNumber ?? "no part #"}
        {item.cuttingToolNumber !== null && ` · CT #${item.cuttingToolNumber}`}
        {isBody && item.formerCuttingToolNumber !== null && ` · was CT #${item.formerCuttingToolNumber}`}
      </p>

      {(item.kind === "CUTTER" || isBody) && item.status === "ACTIVE" && (
        <Link href={`/rtas/new?cutter=${item.id}`} className={cn(buttonVariants({ size: "sm", variant: "secondary" }), "mt-3")}>
          New RTA with this {isBody ? "body" : "cutter"}
        </Link>
      )}

      <div className="mt-6 grid gap-6">
        {canSplit && (
          <Card>
            <CardHeader>
              <CardTitle>Solid, or a body with inserts?</CardTitle>
            </CardHeader>
            <CardContent>
              <SplitBodyControl
                itemId={item.id}
                ct={item.cuttingToolNumber!}
                bin={openBin}
                name={item.description}
                qty={cutter.flutes && cutter.fusionType !== "drill" ? cutter.flutes : 1}
                location={item.storageLocation}
                choices={inserts}
              />
            </CardContent>
          </Card>
        )}

        {isBody && (
          <Card>
            <CardHeader>
              <CardTitle>Inserts</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm">
                Takes{" "}
                {item.seats.map((s) => (s.seat ? `${s.qty} in the ${s.seat.toLowerCase()}` : `${s.qty}`)).join(" and ") || "inserts"}
                .<span className="text-ink-soft"> Each RTA below has its own. To use the body with other inserts, add another RTA.</span>
              </p>
              {item.formerCuttingToolNumber !== null && <JoinBodyControl bodyId={item.id} formerCt={item.formerCuttingToolNumber} />}
            </CardContent>
          </Card>
        )}

        {isCompanionOwner(item.kind) && (
          <Card>
            <CardHeader>
              <CardTitle>Parts that go with it</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-ink-soft">
                {companions.length === 0 && item.parts.length === 0
                  ? "Add nuts, pull studs, screws or wrenches to Components first. Then you can list them here, and they show on every tool that has this."
                  : "They show on the parts list of every tool that has this."}
              </p>
              {item.parts.length > 0 && (
                <ul className="mt-2 divide-y divide-line text-sm">
                  {item.parts.map((p) => (
                    <li key={p.part.id} className="flex justify-between gap-3 py-2">
                      <Link href={`/components/${p.part.id}`} className="hover:text-accent">
                        {p.qty > 1 && `${p.qty} × `}
                        {p.part.description}
                      </Link>
                      <span className="text-ink-soft">{p.part.storageLocation ?? kindLabel(p.part.kind)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(companions.length > 0 || item.parts.length > 0) && (
                <CompanionControl
                  ownerId={item.id}
                  parts={item.parts.map((p) => ({ id: p.part.id, name: p.part.description, qty: p.qty }))}
                  choices={companions.map((c) => ({ id: c.id, label: `${kindLabel(c.kind)}: ${c.description}` }))}
                />
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{holder ? "Holder" : isHandPart ? kindLabel(item.kind) : "Geometry"}</CardTitle>
            {!isHandPart && <span className="text-xs text-ink-soft">Shown in {unit === "INCH" ? "inches" : "mm"}</span>}
          </CardHeader>
          <CardContent>
            {holder ? (
              <>
                <DetailList
                  rows={[
                    ["Gauge length", <span key="gl" className="font-mono">{formatMm(holder.gaugeLengthMm)}</span>],
                    ["Fusion guid", <span key="g" className="font-mono text-xs">{holder.fusionGuid ?? "—"}</span>],
                  ]}
                />
                {holder.profile.length > 0 && (
                  <table className="mt-4 w-full text-sm">
                    <caption className="mb-2 text-left text-xs uppercase tracking-wide text-ink-soft">
                      Profile, nose → spindle
                    </caption>
                    <thead className="text-left text-xs text-ink-soft">
                      <tr>
                        <th scope="col" className="py-1 pr-4">Segment</th>
                        <th scope="col" className="py-1 pr-4 text-right">Height</th>
                        <th scope="col" className="py-1 pr-4 text-right">Lower Ø</th>
                        <th scope="col" className="py-1 text-right">Upper Ø</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono">
                      {holder.profile.map((s, i) => (
                        <tr key={i}>
                          <td className="py-1 pr-4">{i + 1}</td>
                          <td className="py-1 pr-4 text-right">{native(s.heightMm)}</td>
                          <td className="py-1 pr-4 text-right">{native(s.lowerDiameterMm)}</td>
                          <td className="py-1 text-right">{native(s.upperDiameterMm)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : isHandPart ? (
              <DetailList rows={partRows(item.kind, part, unit)} />
            ) : (
              <DetailList
                rows={[
                  ["Name in Fusion", item.fusionName ?? "—"],
                  ["Length style", item.lengthStyle ? item.lengthStyle.charAt(0) + item.lengthStyle.slice(1).toLowerCase() : "—"],
                  ...cutterSizes(cutter, unit, item.lbsMm?.toNumber() ?? null).map(([label, value]): [string, React.ReactNode] => [label, <span key={label} className="font-mono">{value}</span>]),
                  ["Material", [cutter.toolMaterial, cutter.grade].filter(Boolean).join(" · ") || "—"],
                ]}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Stock and storage</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              rows={[
                [
                  "Location",
                  hasCt(item.kind)
                    ? cutterLocationLabel(item.cuttingToolNumber, openBin, drawers, item.storageLocation)
                    : (item.storageLocation ?? "Not set"),
                ],
                ["On shelf", item.qtyOnShelf],
                ["In builds", item.qtyInBuilds],
                ["Supplier", [item.supplierName, item.supplierPartNumber].filter(Boolean).join(" · ") || "—"],
                ["Unit cost", item.unitCost !== null ? `$${item.unitCost.toFixed(2)}` : "—"],
                [
                  "Replaced by",
                  item.supersededBy ? (
                    <Link key="r" href={`/components/${item.supersededBy.id}`} className="hover:text-accent">
                      {item.supersededBy.cuttingToolNumber !== null && `CT #${item.supersededBy.cuttingToolNumber} · `}
                      {item.supersededBy.description}
                    </Link>
                  ) : (
                    "—"
                  ),
                ],
                ...(item.supersedes.length > 0
                  ? ([
                      [
                        "Replaces",
                        <span key="s" className="flex flex-col">
                          {item.supersedes.map((s) => (
                            <Link key={s.id} href={`/components/${s.id}`} className="hover:text-accent">
                              {s.cuttingToolNumber !== null && `CT #${s.cuttingToolNumber} · `}
                              {s.description}
                            </Link>
                          ))}
                        </span>,
                      ],
                    ] as [string, React.ReactNode][])
                  : []),
              ]}
            />
            {ct !== null && (
              <BinControls
                itemId={item.id}
                ct={ct}
                status={item.status}
                bin={openBin}
                replacedBy={item.supersededBy?.cuttingToolNumber ?? null}
                waitingFor={
                  waitingFor ? { ct: waitingFor.cuttingToolNumber ?? 0, bin: waitingFor.binAssignments[0]?.binNumber ?? null } : null
                }
                rtas={rtas.filter((r) => r.stockingStatus !== "RETIRED").length}
                choices={binChoices}
                fit={item.kind === "CUTTER" ? smallFit(cutter) : "unknown"}
                canBeOversize={item.kind === "CUTTER" && smallFit(cutter) !== "fits"}
              />
            )}
            {item.binAssignments.length > 0 && (
              <p className="mt-3 text-xs text-ink-soft">
                Bin history:{" "}
                {item.binAssignments
                  .map((b) => `Bin ${binName(b.binNumber)} (${b.status.toLowerCase()}${b.endReason ? `, ${b.endReason}` : ""})`)
                  .join(" · ")}
              </p>
            )}
            {item.notes && <p className="mt-3 whitespace-pre-line text-sm text-ink">{item.notes}</p>}
            <div className="mt-4 border-t border-line pt-4">
              {appCutter ? (
                <MadeHereControls
                  id={item.id}
                  makers={makers}
                  cutter={draftOf({ ...item, lbsMm: item.lbsMm?.toNumber() ?? null, geometry: cutter as Parameters<typeof draftOf>[0]["geometry"], unitCost: item.unitCost?.toFixed(2) ?? null })}
                />
              ) : appHolder ? (
                <MadeHereControls
                  id={item.id}
                  makers={makers}
                  canDelete={item.status === "ACTIVE" && rtas.every((r) => isWithdrawn(r.signature)) && item.parts.length === 0}
                  holder={{
                    name: item.description,
                    manufacturer: item.manufacturer,
                    partNumber: item.partNumber ?? "",
                    gaugeLength: typedSize(holder?.gaugeLengthMm, unit),
                    location: item.storageLocation ?? "",
                    supplierName: item.supplierName ?? "",
                    supplierPartNumber: item.supplierPartNumber ?? "",
                    unitCost: item.unitCost?.toFixed(2) ?? "",
                    notes: item.notes ?? "",
                  }}
                />
              ) : (
              <PartControls
                id={item.id}
                kind={item.kind}
                fromFusion={fromFusion}
                canNamePart={item.partNumber === null && (isBody || item.kind === "HOLDER")}
                canDelete={!fromFusion && item.kind !== "INSERT"}
                values={{
                  manufacturer: item.manufacturer,
                  partNumber: item.partNumber ?? "",
                  description: item.description,
                  size: sizeText(part.sizeMm ?? part.shankMm, unit),
                  series: part.series ?? "",
                  colletType: part.colletType ?? "",
                  length: sizeText(part.lengthMm, unit),
                  grade: part.grade ?? "",
                  workMaterial: part.workMaterial ?? "",
                  sizeText: part.size ?? "",
                  location: item.storageLocation ?? "",
                  supplierName: item.supplierName ?? "",
                  supplierPartNumber: item.supplierPartNumber ?? "",
                  unitCost: item.unitCost?.toFixed(2) ?? "",
                  notes: item.notes ?? "",
                }}
              />
              )}
            </div>
          </CardContent>
        </Card>

        {item.partOf.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Goes with</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-line text-sm">
                {item.partOf.map((p) => (
                  <li key={p.owner.id} className="py-2">
                    <Link href={`/components/${p.owner.id}`} className="hover:text-accent">
                      {p.owner.description}
                    </Link>
                    <span className="text-ink-soft"> · {kindLabel(p.owner.kind)}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Used in {rtas.length} RTA{rtas.length === 1 ? "" : "s"}</CardTitle>
          </CardHeader>
          <CardContent>
            {rtas.length === 0 ? (
              <p className="text-sm text-ink-soft">Not in any RTA.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {rtas.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                    <Link href={`/rtas/${r.id}`} className="hover:text-accent">
                      <span className="font-mono font-medium">{r.rtaNumber ?? "—"}</span> {r.name}
                      {isBody && r.inserts.map((i) => (
                        <span key={i.seat} className="block text-xs text-ink-soft">
                          {insertLabel(i)}
                        </span>
                      ))}
                    </Link>
                    <StockingBadge status={r.stockingStatus} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
