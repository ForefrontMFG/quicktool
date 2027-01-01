import { colletLabel, colletsFor, matchCollet } from "@/lib/collets";
import { parsePartGeometry } from "@/lib/geometry";
import { colletInput, type StockedCollet } from "@/lib/parts";
import type { getRta } from "@/lib/rtas";
import { binName } from "@/lib/small-bins";
import { drawerName, type DrawerRange } from "@/lib/storage";
import { formatMm } from "@/lib/units";

// Everything an RTA is built from, spindle → tip, with where each part is. Pure.

export type PartLine = { what: string; name: string; detail: string | null; href: string | null; where: string | null; qty: number };
type Rta = NonNullable<Awaited<ReturnType<typeof getRta>>>;

const maker = (i: { manufacturer: string; partNumber: string | null }) => [i.manufacturer, i.partNumber].filter(Boolean).join(" ") || null;

export function partsList(rta: Rta, stocked: StockedCollet[]): PartLine[] {
  const lines: PartLine[] = [];
  const companions = (parts: Rta["holder"]["parts"]) => {
    for (const { part, qty } of parts) {
      const size = parsePartGeometry(part.geometry).size;
      lines.push({ what: PART[part.kind] ?? "Part", name: part.description, detail: [size, maker(part)].filter(Boolean).join(" · ") || null, href: `/components/${part.id}`, where: part.storageLocation, qty });
    }
  };
  const collets = colletsFor(colletInput(rta));
  const collet = (use: (typeof collets)[number] | undefined) => {
    if (!use) return;
    const part = matchCollet(use, stocked);
    const size = use.size;
    const detail = [
      use.holds === "cutter" && !use.type ? "type not set" : null,
      !size && use.holds === "cutter" ? "size not known: Fusion only has the neck" : null,
      part && part.description !== colletLabel(use) ? part.description : null,
      part && maker(part),
    ].filter(Boolean);
    lines.push({ what: "Collet", name: colletLabel(use), detail: detail.join(" · ") || null, href: part ? `/components/${part.id}` : null, where: part?.storageLocation ?? null, qty: 1 });
  };

  lines.push({ what: "Holder", name: rta.holder.description, detail: maker(rta.holder), href: `/components/${rta.holder.id}`, where: rta.holder.storageLocation, qty: 1 });
  companions(rta.holder.parts);
  rta.extensions.forEach(({ extension, stickoutMm }, i) => {
    // The collet before an extension is the one that grips it.
    collet(collets.find((c) => c.extension === i));
    lines.push({
      what: "Extension",
      name: extension.description,
      detail: [`sticks out ${formatMm(stickoutMm.toNumber())}`, maker(extension)].filter(Boolean).join(" · "),
      href: `/components/${extension.id}`,
      where: extension.storageLocation,
      qty: 1,
    });
    companions(extension.parts);
  });
  collet(collets.find((c) => c.holds === "cutter"));

  const c = rta.cutter;
  if (c.kind === "BODY") {
    lines.push({ what: "Body", name: c.description, detail: maker(c), href: `/components/${c.id}`, where: c.storageLocation, qty: 1 });
    for (const { insert, seat, insertId } of rta.inserts) {
      const g = parsePartGeometry(insert.geometry);
      lines.push({
        what: seat ? `${seat} inserts` : "Inserts",
        name: insert.description,
        detail: [maker(insert), g.grade, g.workMaterial && `for ${g.workMaterial.toLowerCase()}`].filter(Boolean).join(" · ") || null,
        href: `/components/${insertId}`,
        where: ctLabel(insert.cuttingToolNumber),
        qty: c.seats.find((s) => s.seat === seat)?.qty ?? 1,
      });
    }
    if (rta.inserts.length === 0) lines.push({ what: "Inserts", name: "Not chosen yet", detail: null, href: null, where: null, qty: 1 });
    companions(c.parts);
  } else {
    lines.push({ what: "Cutter", name: c.description, detail: maker(c), href: `/components/${c.id}`, where: ctLabel(c.cuttingToolNumber), qty: 1 });
  }
  return lines;
}

const ctLabel = (ct: number | null) => (ct === null ? null : `CT #${ct}`);

/** `what`: whose bin it is, when a body takes two kinds of inserts. `note`: the drawer, or where a tool that doesn't fit its bin is. */
export type BinLine = { what: string | null; bin: string | null; note: string | null };

/** The bins to get the cutter or inserts from, for the top of the page. Nothing for a tool without a CT #. */
export function binsOf(rta: Rta, drawers: DrawerRange[]): BinLine[] {
  const c = rta.cutter;
  const line = (what: string | null, item: { cuttingToolNumber: number | null; binAssignments: { binNumber: number }[] }, oversize: string | null): BinLine[] => {
    if (item.cuttingToolNumber === null) return [];
    const bin = item.binAssignments[0]?.binNumber ?? null;
    const drawer = bin === null ? null : drawerName(bin, drawers);
    return [{ what, bin: bin === null ? null : binName(bin), note: [drawer, oversize && `Tool in ${oversize}`].filter(Boolean).join(" · ") || null }];
  };
  return c.kind === "BODY" ? rta.inserts.flatMap((i) => line(i.seat || null, i.insert, null)) : line(null, c, c.storageLocation);
}

const PART: Record<string, string> = { NUT: "Nut", PULL_STUD: "Pull stud", SCREW: "Screws", WRENCH: "Wrench" };
