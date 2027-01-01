import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

// RTA queries for the list and detail pages.

/** Every RTA, for the list; its filters run in the browser (src/lib/tool-filter.ts). */
export async function listRtas() {
  return db.rtaDefinition.findMany({
    orderBy: [{ rtaNumber: { sort: "asc", nulls: "last" } }, { name: "asc" }],
    include: {
      holder: { select: { id: true, description: true } },
      cutter: {
        select: { id: true, kind: true, description: true, cuttingToolNumber: true, nativeUnit: true, lbsMm: true, geometry: true, manufacturer: true, partNumber: true },
      },
      inserts: { select: { seat: true, insert: { select: { cuttingToolNumber: true, description: true, partNumber: true } } }, orderBy: { seat: "asc" } },
      extensions: { select: { stickoutMm: true } },
      cuttingData: { select: { material: true, removedAt: true } },
      builds: {
        where: { status: "BUILT" },
        select: { measureSource: true, lengthTrusted: true, slots: { select: { toolNumber: true } } },
      },
    },
  });
}

const companions = { include: { part: true }, orderBy: { part: { description: "asc" } } } satisfies Prisma.ComponentItem$partsArgs;

export async function getRta(id: string) {
  return db.rtaDefinition.findUnique({
    where: { id },
    include: {
      holder: { include: { parts: companions } },
      collet: true,
      cutter: {
        include: {
          binAssignments: { where: { status: "OPEN" } },
          parts: companions,
          seats: { select: { seat: true, qty: true }, orderBy: { seat: "asc" } },
          // Other RTAs in use on the same body: it may be the same one.
          cutterOf: { where: { NOT: { id }, stockingStatus: { not: "RETIRED" } }, select: { id: true, rtaNumber: true, name: true, builds: { where: { status: "BUILT" }, select: { id: true } } } },
        },
      },
      inserts: { include: { insert: { include: { binAssignments: { where: { status: "OPEN" } } } } }, orderBy: { seat: "asc" } },
      extensions: { include: { extension: { include: { parts: companions } } }, orderBy: { sequence: "asc" } },
      rack: true,
      cuttingData: { orderBy: { position: "asc" } },
      supersededBy: { select: { id: true, rtaNumber: true, name: true } },
      supersedes: { select: { id: true, rtaNumber: true, name: true } },
      builds: {
        orderBy: { buildSeq: "desc" },
        include: { slots: { include: { machine: { select: { name: true } } } } },
      },
    },
  });
}
