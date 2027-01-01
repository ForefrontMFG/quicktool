import "server-only";
import { db } from "@/lib/db";
import type { ComponentKind, Prisma } from "@/generated/prisma/client";

// Component item queries for the list and detail pages. Inserts are on the
// Cutters tab: they're the cutter of an insert tool, with a CT # and a bin.

export const COMPONENT_KINDS: ComponentKind[] = ["CUTTER", "BODY", "HOLDER", "COLLET", "EXTENSION", "NUT", "PULL_STUD", "SCREW", "WRENCH", "OTHER"];

export function parseComponentKind(s: string | undefined): ComponentKind | undefined {
  return COMPONENT_KINDS.find((x) => x === s);
}

/** Every kind but cutters (listCutters). */
export async function listComponents(filter: { q?: string; kind?: ComponentKind }) {
  const q = filter.q?.trim();
  const asNumber = q && /^\d+$/.test(q) ? Number(q) : undefined;
  const where: Prisma.ComponentItemWhereInput = {
    ...(filter.kind && { kind: filter.kind }),
    ...(q && {
      OR: [
        { description: { contains: q, mode: "insensitive" } },
        // Old Fusion names still find the item.
        { fusionName: { contains: q, mode: "insensitive" } },
        { manufacturer: { contains: q, mode: "insensitive" } },
        { partNumber: { contains: q, mode: "insensitive" } },
        { storageLocation: { contains: q, mode: "insensitive" } },
        ...(asNumber !== undefined
          ? [{ formerCuttingToolNumber: asNumber }]
          : []),
      ],
    }),
  };
  return db.componentItem.findMany({
    where,
    orderBy: [{ cuttingToolNumber: { sort: "asc", nulls: "last" } }, { description: "asc" }],
    include: {
      _count: { select: { holderOf: true, cutterOf: true, colletOf: true, extensionOf: true, insertOf: true, partOf: true } },
      // A body: the inserts its RTAs have.
      cutterOf: { where: { stockingStatus: { not: "RETIRED" }, inserts: { some: {} } }, select: { inserts: { select: { seat: true, insert: { select: { cuttingToolNumber: true, description: true } } }, orderBy: { seat: "asc" } } } },
    },
  });
}

/** Every cutter and insert, retired ones too, with what the Cutters tab filters on. */
export function listCutters() {
  const materials = { materials: true, cuttingData: { select: { material: true, removedAt: true } } } as const;
  const current = { stockingStatus: { not: "RETIRED" } } as const;
  return db.componentItem.findMany({
    where: { kind: { in: ["CUTTER", "INSERT"] } },
    orderBy: [{ cuttingToolNumber: { sort: "asc", nulls: "last" } }, { description: "asc" }],
    include: {
      binAssignments: { where: { status: "OPEN" }, select: { binNumber: true } },
      _count: { select: { cutterOf: true, insertOf: true } },
      cutterOf: { where: current, select: materials },
      insertOf: { where: { rtaDefinition: current }, select: { rtaDefinition: { select: materials } } },
    },
  });
}

const partSelect = { id: true, kind: true, description: true, manufacturer: true, partNumber: true, storageLocation: true } as const;

/** Parts of these kinds still in use, for a pick list. */
export async function listPickable(kinds: ComponentKind[]) {
  return db.componentItem.findMany({
    where: { kind: { in: kinds }, status: "ACTIVE" },
    select: { ...partSelect, cuttingToolNumber: true },
    orderBy: [{ kind: "asc" }, { cuttingToolNumber: "asc" }, { description: "asc" }],
  });
}

/** The holders in use, with their gauge lengths. */
export async function listHolders() {
  return db.componentItem.findMany({ where: { kind: "HOLDER", status: "ACTIVE" }, select: { id: true, description: true, geometry: true }, orderBy: { description: "asc" } });
}

export async function getComponent(id: string) {
  const rtaSelect = {
    select: {
      id: true,
      rtaNumber: true,
      name: true,
      signature: true,
      stockingStatus: true,
      stickoutMm: true,
      inserts: { select: { seat: true, insert: { select: { cuttingToolNumber: true, description: true } } }, orderBy: { seat: "asc" } },
    },
    orderBy: { rtaNumber: { sort: "asc", nulls: "last" } },
  } as const;
  return db.componentItem.findUnique({
    where: { id },
    include: {
      binAssignments: { orderBy: { createdAt: "desc" } },
      holderOf: rtaSelect,
      cutterOf: rtaSelect,
      colletOf: rtaSelect,
      extensionOf: { select: { rtaDefinition: { select: rtaSelect.select } } },
      insertOf: { select: { rtaDefinition: { select: rtaSelect.select } } },
      seats: { select: { seat: true, qty: true }, orderBy: { seat: "asc" } },
      parts: { select: { qty: true, part: { select: partSelect } }, orderBy: { part: { description: "asc" } } },
      partOf: { select: { qty: true, owner: { select: { id: true, kind: true, description: true } } } },
      supersededBy: { select: { id: true, description: true, cuttingToolNumber: true } },
      supersedes: {
        select: {
          id: true,
          description: true,
          cuttingToolNumber: true,
          status: true,
          binAssignments: { where: { status: "OPEN" }, select: { binNumber: true } },
        },
        orderBy: { cuttingToolNumber: "asc" },
      },
    },
  });
}

export async function listDrawers() {
  return db.storageDrawer.findMany({ select: { number: true, firstBin: true, lastBin: true } });
}
