import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ToolFinder, type ToolRow } from "@/components/tool-finder";
import { CHANGER_SIZE_LABEL } from "@/lib/changer-size";
import { requireStaff } from "@/lib/auth";
import { feedFlags, type FeedFlags } from "@/lib/feeds/store";
import { parseCutterGeometry } from "@/lib/geometry";
import { insertLabel } from "@/lib/inserts";
import { materialsOf } from "@/lib/materials";
import { listRtas } from "@/lib/rtas";
import { facetsOf } from "@/lib/tool-filter";
import { formatMm, formatNative } from "@/lib/units";

type Rta = Awaited<ReturnType<typeof listRtas>>[number];

/** What's still to do on a tool, for its row. */
function warningsFor(r: Rta, feed: FeedFlags | undefined): string[] {
  return [
    r.stockingStatus === "PREBUILT" && r.builds.length === 0 && "Not built",
    r.cutter.kind === "BODY" && r.inserts.length === 0 && r.stockingStatus !== "RETIRED" && "Choose its inserts",
    feed?.send && "Feeds not in Fusion yet",
    feed?.followed && "Feeds changed in Fusion",
    !!feed?.missing.length && `No ${feed.missing.join(" or ")} feeds`,
    feed?.review && "Review feeds",
    feed?.noMaterial && "Feeds: which material?",
  ].filter((w): w is string => !!w);
}

function rowOf(r: Rta, feed: FeedFlags | undefined): ToolRow {
  const g = parseCutterGeometry(r.cutter.geometry);
  const unit = r.cutter.nativeUnit;
  const stickoutMm = r.stickoutMm.toNumber();
  // A face mill on an arbor has its own, below the flange.
  const lbsMm = (r.lbsMm ?? r.cutter.lbsMm)?.toNumber() ?? null;
  const ct = (r.cutter.kind === "BODY" ? r.inserts.map((i) => i.insert.cuttingToolNumber).join(", ") : String(r.cutter.cuttingToolNumber ?? "")) || "—";
  const inserts = r.inserts.map(insertLabel).join(", ");
  const slot = r.builds.flatMap((b) => b.slots)[0];
  const fusionName = r.fusionName !== r.name ? r.fusionName : null;
  const toolNumbers = [slot?.toolNumber, r.residentToolNumber].filter((t) => t != null).map((t) => `t${t}`);
  return {
    id: r.id,
    number: r.rtaNumber,
    name: r.name,
    fusionName,
    diameter: formatNative(g.diameterMm, unit),
    ct,
    stickout: formatMm(stickoutMm, 2),
    gaugeLength: formatMm(r.nominalGaugeLengthMm?.toNumber(), 2),
    status: r.stockingStatus,
    slot: slot ? `T${slot.toolNumber}` : "—",
    manual: r.touchOff === "MANUAL",
    changerSize: r.changerSize,
    inserts,
    extensions: r.extensions.map((e) => ({ stickoutMm: e.stickoutMm.toNumber() })),
    warnings: warningsFor(r, feed),
    facets: facetsOf({ name: r.cutter.description, geometry: g, unit, materials: materialsOf(r), lbsMm, holder: r.holder.description, status: r.stockingStatus }),
    sizes: { dia: g.diameterMm || null, out: stickoutMm, flute: g.fluteLengthMm || null, lbs: lbsMm },
    numbers: [r.rtaNumber, r.cutter.cuttingToolNumber, ...r.inserts.map((i) => i.insert.cuttingToolNumber)].filter((n) => n != null).map(String),
    search: [r.name, r.fusionName, r.cutter.description, r.cutter.manufacturer, r.cutter.partNumber, r.holder.description, inserts, r.changerSize && CHANGER_SIZE_LABEL[r.changerSize], ...r.inserts.map((i) => i.insert.partNumber), ...toolNumbers].filter(Boolean).join(" ").toLowerCase(),
    retired: r.stockingStatus === "RETIRED",
    needsLook: feed !== undefined,
  };
}

// Read on every visit: there's nothing in the request to say so any more.
export const dynamic = "force-dynamic";

export default async function RtasPage() {
  await requireStaff();
  const [rtas, flags] = await Promise.all([listRtas(), feedFlags()]);
  return (
    <div className="mx-auto max-w-[96rem]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-semibold text-ink">Rotating tool assemblies</h1>
        <Link href="/rtas/new" className={buttonVariants({ size: "sm" })}>
          New RTA
        </Link>
      </div>
      <ToolFinder rows={rtas.map((r) => rowOf(r, flags.get(r.id)))} toSend={[...flags.values()].filter((f) => f.send).length} />
    </div>
  );
}
