import { BackToList } from "@/components/back-to-list";
import { NewRtaForm } from "@/components/new-rta-form";
import { Card, CardContent } from "@/components/ui/card";
import { requireStaff } from "@/lib/auth";
import { listHolders } from "@/lib/components";
import { startingChangerSize } from "@/lib/changer-size";
import { startingTouchOff } from "@/lib/cutter-form";
import { parseCutterGeometry, parseHolderGeometry } from "@/lib/geometry";
import { IMPORT_CONFIG } from "@/lib/import/sources";
import { startingMaterials } from "@/lib/materials";
import { freeToolNumbers, listCuttersForRta, nextRtaNumber } from "@/lib/new-items";

export const dynamic = "force-dynamic";

export default async function NewRtaPage({ searchParams }: { searchParams: Promise<{ cutter?: string }> }) {
  await requireStaff();
  const [{ cutter }, cutters, holders, freeT, next] = await Promise.all([searchParams, listCuttersForRta(), listHolders(), freeToolNumbers(), nextRtaNumber()]);
  const choices = {
    cutters: cutters.map((c) => {
      const g = parseCutterGeometry(c.geometry);
      return {
        id: c.id,
        name: c.description,
        label: [c.cuttingToolNumber === null ? "Body" : `CT #${c.cuttingToolNumber}`, c.description, [c.manufacturer, c.partNumber].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
        touchOff: startingTouchOff(g, IMPORT_CONFIG.programMeasuresUpToMm),
        changerSize: startingChangerSize(g.diameterMm),
        materials: startingMaterials(null, g.fusionType),
        isBody: c.kind === "BODY",
        milling: /end mill|face mill/.test(g.fusionType ?? ""),
      };
    }),
    holders: holders.map((h) => ({ id: h.id, name: h.description, gaugeLengthMm: parseHolderGeometry(h.geometry)?.gaugeLengthMm ?? null })),
    freeT,
  };
  return (
    <div className="mx-auto max-w-4xl">
      <BackToList />
      <h1 className="mt-2 text-2xl font-semibold text-ink">New RTA</h1>
      <p className="mt-1 text-sm text-ink-soft">It&apos;s only added here. Its page then says what to add in Fusion. An extension, the collet type and its place on a rack go in with Edit afterwards. For a new cutter in a tool you already have, don&apos;t make one here: change it in Fusion, then use Replace cutter on that RTA.</p>
      <Card className="mt-4">
        <CardContent className="pt-5">
          <NewRtaForm choices={choices} cutterId={cutter ?? ""} nextNumber={next} />
        </CardContent>
      </Card>
    </div>
  );
}
