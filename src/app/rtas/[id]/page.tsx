import { MACHINE } from "@/lib/config";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackToList } from "@/components/back-to-list";
import { BuildControls } from "@/components/build-controls";
import { DetailList } from "@/components/detail-list";
import { FeedsCard } from "@/components/feeds-card";
import { SendFeeds } from "@/components/send-feeds";
import { RtaHeaderControls } from "@/components/rta-header-controls";
import { Badge } from "@/components/ui/badge";
import { ChangerSizeBadge, ExtensionBadge, LengthTrustBadge, ManualTouchOffBadge, StockingBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WithdrawRta } from "@/components/made-here-controls";
import { isAppCutter, isAppHolderKey, isWaiting } from "@/lib/app-made";
import { requireStaff } from "@/lib/auth";
import { CHANGER_SIZE_LABEL } from "@/lib/changer-size";
import { sameLength } from "@/lib/changeover/length";
import { cutterSizes } from "@/lib/cutter-size";
import { db } from "@/lib/db";
import { colletsFor, shankSize } from "@/lib/collets";
import { listDrawers, listHolders, listPickable } from "@/lib/components";
import { extensionStickout } from "@/lib/extensions";
import { IMPORT_CONFIG } from "@/lib/import/sources";
import { feedsFor } from "@/lib/feeds/view";
import { parseCutterGeometry, parseHolderGeometry } from "@/lib/geometry";
import { ownSizes } from "@/lib/labels/own-sizes";
import { toolTag } from "@/lib/labels/tag";
import { cutsNothing, materialsOf } from "@/lib/materials";
import { isProbeRta } from "@/lib/probe";
import { diameterLabel } from "@/lib/naming";
import { colletInput, listStockedCollets } from "@/lib/parts";
import { binsOf, partsList } from "@/lib/parts-list";
import { fusionSays } from "@/lib/rta-edit";
import { getRta } from "@/lib/rtas";
import { formatMm, formatNative } from "@/lib/units";

const mono = (text: string) => <span className="font-mono">{text}</span>;

export default async function RtaDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;
  const [rta, drawers, stocked, holders, extensionChoices, racks] = await Promise.all([
    getRta(id),
    listDrawers(),
    listStockedCollets(),
    listHolders(),
    listPickable(["EXTENSION"]),
    db.toolRack.findMany({ select: { name: true }, orderBy: { name: "asc" } }),
  ]);
  if (!rta) notFound();

  const cutter = parseCutterGeometry(rta.cutter.geometry);
  const holder = parseHolderGeometry(rta.holder.geometry);
  const unit = rta.cutter.nativeUnit;
  const nominal = rta.nominalGaugeLengthMm?.toNumber() ?? null;
  const probe = isProbeRta(rta);
  const feeds = probe ? null : await feedsFor(rta);
  const tag = toolTag(rta, ownSizes(rta));
  const active = rta.builds.find((b) => b.status === "BUILT");
  const activeLength = active?.measuredLengthMm?.toNumber() ?? null;
  const parts = partsList(rta, stocked);
  const bins = binsOf(rta, drawers);
  const materials = materialsOf(rta);
  const stickout = rta.stickoutMm.toNumber();
  const extensions = rta.extensions.map((e) => ({ stickoutMm: e.stickoutMm.toNumber() }));
  const extOut = extensionStickout(extensions);
  const cutterCollet = probe ? undefined : colletsFor(colletInput(rta)).find((c) => c.holds === "cutter");
  const shank = shankSize(cutter, unit);
  const isBody = rta.cutter.kind === "BODY";
  const seats = isBody ? rta.cutter.seats.map((s) => s.seat) : [];
  const stockedInserts = isBody ? await listPickable(["INSERT"]) : [];
  const editable = !probe && rta.stockingStatus !== "RETIRED";
  const job = rta.stockingStatus === "JOB_TEMP";
  const waiting = isWaiting(rta);
  const fusion = editable && !job ? await fusionSays(rta) : null;
  // The library keeps the T# it was imported with; Edit and Fusion may both have moved on since.
  const fusionT = rta.fusionToolNumber === null ? null : (fusion?.toolNumber ?? rta.residentToolNumber ?? rta.fusionToolNumber);
  // What it has now stays in each list, stocked or not.
  const withOwn = <T extends { id: string }>(list: T[], own: T[]) => [...list, ...own.filter((o) => !list.some((x) => x.id === o.id))];
  const choices = {
    holders: withOwn<{ id: string; description: string; geometry: unknown }>(holders, [rta.holder]).map((h) => ({
      id: h.id,
      name: h.description,
      gaugeLengthMm: parseHolderGeometry(h.geometry)?.gaugeLengthMm ?? null,
    })),
    extensions: withOwn<{ id: string; description: string }>(extensionChoices, rta.extensions.map((e) => e.extension)).map((e) => ({ id: e.id, name: e.description })),
    inserts: withOwn<{ id: string; cuttingToolNumber: number | null; description: string }>(stockedInserts, rta.inserts.map((i) => i.insert)).map((i) => ({
      id: i.id,
      ct: i.cuttingToolNumber,
      name: i.description,
    })),
    racks: racks.map((r) => r.name),
  };
  const limitMm = IMPORT_CONFIG.programMeasuresUpToMm;
  const edit = {
    id: rta.id,
    version: rta.updatedAt.toISOString(),
    name: rta.name,
    materials,
    holderId: rta.holderId,
    stickoutMm: stickout,
    lbsMm: rta.lbsMm?.toNumber() ?? null,
    unit,
    collet: cutterCollet
      ? {
          type: rta.colletType,
          size: rta.colletSizeMm ? diameterLabel(rta.colletSizeMm.toNumber(), cutterCollet.size?.unit ?? unit) : "",
          worksOut: shank ? diameterLabel(shank.mm, shank.unit) : null,
        }
      : null,
    extensions: rta.extensions.map((e) => ({ extensionId: e.extensionId, stickoutMm: e.stickoutMm.toNumber() })),
    seats: seats.map((seat) => ({ seat, insertId: rta.inserts.find((i) => i.seat === seat)?.insertId ?? "" })),
    touchOff: rta.touchOff,
    changerSize: rta.changerSize,
    cutterDiameterMm: cutter.diameterMm ?? null,
    overLimit: (cutter.diameterMm ?? 0) > limitMm ? { size: `Ø ${formatMm(cutter.diameterMm)}`, limit: `${limitMm} mm` } : null,
    kept: job ? ("job" as const) : rta.stockingStatus === "BUILD_ON_DEMAND" ? ("on-demand" as const) : rta.residentToolNumber === null ? ("shelf" as const) : ("slot" as const),
    toolNumber: rta.residentToolNumber,
    home: rta.rack && rta.rackPosition !== null ? { rack: rta.rack.name, position: rta.rackPosition } : null,
    built: !!active,
    waiting,
  };
  const sharedBody = isBody ? rta.cutter.cutterOf : [];
  // A build waiting for a touch-off can be confirmed when the control has a length in its slot.
  const slot = active?.needsTouchOff ? active.slots[0] : undefined;
  const unbuiltIn = rta.stockingStatus === "PREBUILT" && !active && !probe ? rta.residentToolNumber : null;
  const reading = slot
    ? await db.machineReading.findFirst({ where: { machineId: slot.machineId, toolNumber: slot.toolNumber } })
    : unbuiltIn !== null
      ? await db.machineReading.findFirst({ where: { toolNumber: unbuiltIn } })
      : null;
  // A touch-off doesn't clear the last tool's wear, and the poller would store it as this build's.
  const wear = { length: reading?.lengthWearMm?.toNumber() ?? 0, diameter: reading?.diameterWearMm?.toNumber() ?? 0 };
  const leftoverWear = reading && (!sameLength(wear.length, 0) || !sameLength(wear.diameter, 0));
  const controlMm = reading?.lengthMm?.toNumber() ?? 0;
  const touchedOff = slot && controlMm > 0 ? { toolNumber: slot.toolNumber, lengthMm: controlMm } : null;

  return (
    <div className="mx-auto max-w-4xl">
      <BackToList />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-ink">
          {rta.rtaNumber !== null ? `RTA #${rta.rtaNumber}` : "Job tool (no RTA # yet)"}
        </h1>
        <StockingBadge status={rta.stockingStatus} />
        {rta.stockingStatus === "PREBUILT" && !active && !probe && <Badge tone="warning">Not built</Badge>}
        {waiting && <Badge>Not in Fusion yet</Badge>}
        {rta.touchOff === "MANUAL" && <ManualTouchOffBadge />}
        <ChangerSizeBadge size={rta.changerSize} />
        <ExtensionBadge extensions={extensions} />
        {isBody && rta.inserts.length === 0 && rta.stockingStatus !== "RETIRED" && <Badge tone="warning">Choose its inserts</Badge>}
      </div>
      <p className="mt-1 text-ink-soft">{rta.name}</p>
      {editable && (
        <RtaHeaderControls edit={edit} choices={choices} hasTag={rta.rtaNumber !== null} tagProblem={"error" in tag ? tag.error : null} tagNote={"error" in tag ? null : tag.note} tagVersion={JSON.stringify(tag)} />
      )}
      {fusion && (
        <p className="mt-2 max-w-2xl text-sm text-warning">
          When the app last read Fusion&apos;s Standard Tools, it had{" "}
          {[
            fusion.stickoutMm !== null && `a stickout of ${formatMm(fusion.stickoutMm)}`,
            fusion.holder && `the holder ${fusion.holder.name}`,
            fusion.toolNumber !== null && `the number T${fusion.toolNumber}`,
          ]
            .filter(Boolean)
            .join(" and ")}{" "}
          for this tool. Change it there and read Fusion again, or press Edit if Fusion is right.
        </p>
      )}
      {rta.supersededBy && (
        <p className="mt-2 text-sm">
          Replaced by{" "}
          <Link href={`/rtas/${rta.supersededBy.id}`} className="font-medium text-accent hover:underline">
            RTA #{rta.supersededBy.rtaNumber} {rta.supersededBy.name}
          </Link>
        </p>
      )}

      {rta.supersedes.map((old) => (
        <p key={old.id} className="mt-2 text-sm">
          Replaces{" "}
          <Link href={`/rtas/${old.id}`} className="font-medium text-accent hover:underline">
            RTA #{old.rtaNumber} {old.name}
          </Link>
        </p>
      ))}
      {active?.needsTouchOff && !probe && (
        <p className="mt-2 text-sm text-warning">
          {active.slots[0] ? `Touch it off in T${active.slots[0].toolNumber} before you use it.` : "It needs a touch-off before it's used."} The app doesn&apos;t use its length until then.
        </p>
      )}
      {unbuiltIn !== null && (
        <p className="mt-2 text-sm text-ink-soft">
          It lives in T{unbuiltIn}. Put it together, press Mark built, then touch it off in T{unbuiltIn}. Any length on the control now is from before.
        </p>
      )}
      {leftoverWear && (
        <p className="mt-2 text-sm text-warning">
          T{reading.toolNumber} still has wear on the control from before: length {formatMm(wear.length)}, diameter {formatMm(wear.diameter)}. Zero it when you
          touch off.
        </p>
      )}

      <div className="mt-6 flex items-start justify-between gap-6 rounded-[var(--radius-card)] border border-accent/40 bg-accent/10 px-5 py-4">
        <dl className="flex min-w-0 flex-wrap items-baseline gap-x-8 gap-y-3">
        <div>
          <dt className="text-sm font-medium text-ink">Stickout</dt>
          <dd className="font-mono text-3xl font-semibold text-ink">{formatMm(stickout, 2)}</dd>
        </div>
        <div>
          <dt className="text-sm text-ink-soft">T number</dt>
          <dd className="font-mono text-lg text-ink">{rta.residentToolNumber === null ? "None of its own" : `T${rta.residentToolNumber}`}</dd>
        </div>
        {!probe && (
          <div>
            <dt className="text-sm text-ink-soft">Materials</dt>
            <dd className="text-lg text-ink">{materials.join(", ") || (cutsNothing(rta.name) ? "None, it doesn't cut" : "Not set")}</dd>
          </div>
        )}
        </dl>
        {bins.length > 0 && (
          <dl className="flex shrink-0 gap-x-8 text-right">
            {bins.map((b) => (
              <div key={b.what}>
                <dt className="text-sm font-medium text-ink">{b.what ? `${b.what} bin` : "Bin"}</dt>
                <dd>
                  <span className="font-mono text-3xl font-semibold text-ink">{b.bin ?? "None"}</span>
                  {b.note && <span className="block text-sm text-ink-soft">{b.note}</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div className="mt-6 grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>What it&apos;s built from</CardTitle>
          </CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead className="sr-only">
                <tr>
                  <th scope="col">Part</th>
                  <th scope="col">Name</th>
                  <th scope="col">Where it&apos;s kept</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {parts.map((p, i) => (
                  <tr key={i} className="align-top">
                    <th scope="row" className="w-32 py-2 pr-4 text-left font-normal text-ink-soft">
                      {p.what}
                    </th>
                    <td className="py-2 pr-4">
                      {p.qty > 1 && `${p.qty} × `}
                      {p.href ? (
                        <Link href={p.href} className="font-medium hover:text-accent">
                          {p.name}
                        </Link>
                      ) : (
                        <span className="font-medium">{p.name}</span>
                      )}
                      {p.detail && <span className="block text-xs text-ink-soft">{p.detail}</span>}
                    </td>
                    <td className="py-2 text-right text-ink-soft">{p.where ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sharedBody.length > 0 && rta.stockingStatus !== "RETIRED" && (
              <p className="mt-4 text-sm text-ink-soft">
                The same body is also in{" "}
                {sharedBody.map((r, i) => (
                  <span key={r.id}>
                    {i > 0 && ", "}
                    <Link href={`/rtas/${r.id}`} className="text-accent hover:underline">
                      RTA #{r.rtaNumber} {r.name}
                    </Link>
                  </span>
                ))}
                . If you only have one, take one tool apart before you build the other.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="grid items-start gap-6 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{isBody ? "Body" : "Cutter"}</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList rows={cutterSizes(cutter, unit, rta.cutter.lbsMm?.toNumber() ?? null).map(([label, value]) => [label, mono(value)])} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Assembly</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                rows={[
                  ["Stickout", mono(formatMm(stickout))],
                  ...(extOut > 0
                    ? ([
                        ["Extension sticks out", mono(formatMm(extOut))],
                        ["Cutter sticks out", mono(formatMm(stickout - extOut))],
                      ] as [string, React.ReactNode][])
                    : []),
                  ["Holder gauge length", mono(formatMm(holder?.gaugeLengthMm))],
                  ["Nominal gauge length", mono(formatMm(nominal))],
                  ...(rta.lbsMm
                    ? ([["LBS (below the CAT40 flange)", mono(`${formatNative(rta.lbsMm.toNumber(), unit)} · ${formatMm(rta.lbsMm.toNumber())}`)]] as [string, React.ReactNode][])
                    : []),
                  ["Touch-off", probe ? "None (probe calibration)" : rta.touchOff === "MANUAL" ? "Manual" : "Automatic (OTS)"],
                  ...(probe ? [] : ([["In the tool changer", rta.changerSize ? CHANGER_SIZE_LABEL[rta.changerSize] : "Normal"]] as [string, React.ReactNode][])),
                  ["Home position", rta.rack && rta.rackPosition !== null ? `${rta.rack.name} · ${rta.rackPosition}` : "Not set"],
                ]}
              />
            </CardContent>
          </Card>
        </div>

        {feeds && (
          <Card>
            <CardHeader>
              <CardTitle>Feeds and speeds</CardTitle>
            </CardHeader>
            <CardContent>
              <FeedsCard key={feeds.version} rtaId={rta.id} rows={feeds.rows} blank={feeds.blank} suggestFor={feeds.suggestFor} has={feeds.has} missing={feeds.missing} cutsNothing={feeds.cutsNothing} readOnly={feeds.readOnly} />
              {!feeds.readOnly && <SendFeeds rtaId={rta.id} changesKey={feeds.changesKey} count={feeds.changes} />}
              {feeds.notes.map((n) => (
                <p key={n} className="mt-3 text-sm text-ink-soft">
                  {n}
                </p>
              ))}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Builds</CardTitle>
            {rta.stockingStatus !== "RETIRED" && !probe && (
              <BuildControls
                rtaId={rta.id}
                built={!!active}
                rtaLabel={rta.rtaNumber !== null ? `RTA #${rta.rtaNumber}` : "this job tool"}
                touchedOff={touchedOff}
                hasInserts={isBody && rta.inserts.length > 0}
                sameBodyBuiltIn={sharedBody.filter((r) => r.builds.length > 0).map((r) => `RTA #${r.rtaNumber} ${r.name}`)}
              />
            )}
          </CardHeader>
          <CardContent>
            {probe ? (
              <p className="text-sm text-ink-soft">
                The probe has its own calibration routine, so the app doesn&apos;t measure, load or track it.
              </p>
            ) : rta.builds.length === 0 ? (
              <p className="text-sm text-ink-soft">
                Not built. {rta.stockingStatus === "BUILD_ON_DEMAND" ? "It's built and touched off when a job needs it." : "Build it, then touch it off."}
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-ink-soft">
                  <tr>
                    <th scope="col" className="py-2 pr-4">Build</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4 text-right">Length</th>
                    <th scope="col" className="py-2 pr-4">Length source</th>
                    <th scope="col" className="py-2 pr-4 text-right">Length wear</th>
                    <th scope="col" className="py-2 pr-4 text-right">Ø wear</th>
                    <th scope="col" className="py-2">Slot</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rta.builds.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 pr-4 font-mono">#{b.buildSeq}</td>
                      <td className="py-2 pr-4">{b.status === "BUILT" ? "Built" : "Torn down"}</td>
                      <td className="py-2 pr-4 text-right font-mono">{formatMm(b.measuredLengthMm?.toNumber())}</td>
                      <td className="py-2 pr-4">
                        <LengthTrustBadge source={b.measureSource} trusted={b.lengthTrusted} />
                      </td>
                      <td className="py-2 pr-4 text-right font-mono">{formatMm(b.lengthWearMm.toNumber())}</td>
                      <td className="py-2 pr-4 text-right font-mono">{formatMm(b.diameterWearMm.toNumber())}</td>
                      <td className="py-2">
                        {b.slots.map((s) => `${s.machine.name} T${s.toolNumber}`).join(", ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!probe && activeLength !== null && nominal !== null && Math.abs(activeLength - nominal) > 0.01 && (
              <p className="mt-3 text-sm text-warning">
                Build length {formatMm(activeLength)} differs from the nominal {formatMm(nominal)} by{" "}
                {formatMm(activeLength - nominal)}. Longer is normal: holder, collet and nut stacks vary, and the
                touched-off length is the real one. If it&apos;s shorter, check the stickout.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Fusion</CardTitle>
          </CardHeader>
          <CardContent>
            {waiting ? (
              <>
                <p className="text-sm">
                  It isn&apos;t in Standard Tools yet. Add it there with these, then press Read Fusion again and Import on the{" "}
                  <Link href="/import" className="text-accent hover:underline">
                    Fusion import page
                  </Link>
                  . The app sees it&apos;s the same tool and keeps this RTA #.
                </p>
                <div className="mt-3">
                  <DetailList
                    rows={[
                      ["Tool number", mono(`T${rta.residentToolNumber ?? rta.rtaNumber}`)],
                      ["Vendor", rta.cutter.manufacturer || "—"],
                      ["Product ID", mono(rta.cutter.partNumber ?? "—")],
                      ["Holder", `${rta.holder.description}${isAppHolderKey(rta.holder.importKey) ? " (add it to the Holders library first, with the same name)" : ""}`],
                      ["Body length (the stickout)", mono(formatMm(stickout))],
                    ]}
                  />
                </div>
                {isAppCutter(rta.cutter) && <p className="mt-3 text-sm text-ink-soft">The cutter is new to Fusion too. Its sizes are under {isBody ? "Body" : "Cutter"} above.</p>}
                {rta.builds.length === 0 && <WithdrawRta id={rta.id} rtaNumber={rta.rtaNumber!} />}
              </>
            ) : (
            <DetailList
              rows={[
                ["Name in Fusion", rta.fusionName ?? "—"],
                ["Tool guid", <span key="g" className="font-mono text-xs">{rta.fusionGuid ?? "—"}</span>],
                [
                  "T# in Standard Tools",
                  fusionT === null ? "—" : fusionT === rta.rtaNumber || fusionT === rta.residentToolNumber ? `T${fusionT}` : `T${fusionT} (RTA #${rta.rtaNumber} here)`,
                ],
                [`Lives in on the ${MACHINE.name}`, rta.residentToolNumber === null ? "—" : `T${rta.residentToolNumber}`],
              ]}
            />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
