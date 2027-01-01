import { describe, expect, it, vi } from "vitest";

// Two made-up tools whose part # was wrong in Fusion, and is right in the library now.
const { DRILL, MILL } = vi.hoisted(() => ({ DRILL: "00000000-0000-4000-8000-000000000001", MILL: "00000000-0000-4000-8000-000000000002" }));
vi.mock("@/lib/import/sources", () => ({
  IMPORT_CONFIG: {
    guidAliases: {},
    vendorAliases: { Exmaple: "Example" },
    toolCorrections: {
      [DRILL]: { productId: "D-RIGHT", inPrograms: { productId: "D-WRONG", diameterMm: 10, tipAngleDeg: 90 } },
      [MILL]: { productId: "M-RIGHT", inPrograms: { productId: "M-WRONG", diameterMm: 9.525 } },
    },
  },
}));

import { matchTool } from "@/lib/changeover/plan";
import type { DocumentTool, LibraryRta } from "@/lib/changeover/types";
import { readDocumentTool } from "@/lib/fusion/document-tool";

const raw = (guid: string, productId: string, g: { dia: number; tip?: number; stickout?: number; vendor?: string }) => ({
  guid,
  type: g.tip ? "spot drill" : "flat end mill",
  vendor: g.vendor ?? "Example",
  "product-id": productId,
  unit: "millimeters",
  geometry: { DC: g.dia, SIG: g.tip, LB: g.stickout ?? 50 },
});

describe("readDocumentTool", () => {
  it("puts an old part # right, and remembers it where only the size says so", () => {
    expect(readDocumentTool(raw(DRILL, "D-WRONG", { dia: 10, tip: 90 }))).toMatchObject({ productId: "D-RIGHT" });
    expect(readDocumentTool(raw(DRILL, "D-WRONG", { dia: 10, tip: 90 })).writtenProductId).toBeUndefined();
    expect(readDocumentTool(raw(MILL, "M-WRONG", { dia: 9.525 }))).toMatchObject({ productId: "M-RIGHT", writtenProductId: "M-WRONG" });
  });

  it.each([
    ["the same part # on another tool", raw("other", "M-WRONG", { dia: 9.525 })],
    ["a copy with some other part #", raw(MILL, "M-3", { dia: 9.525 })],
    ["a copy at another size", raw(MILL, "M-WRONG", { dia: 12 })],
    ["a copy that's now the tool its part # says", raw(DRILL, "D-WRONG", { dia: 10, tip: 120 })],
  ])("leaves %s alone", (_why, tool) => {
    const t = readDocumentTool(tool);
    expect(t.productId).toBe(tool["product-id"]);
    expect(t.writtenProductId).toBeUndefined();
  });

  it("leaves a blank part # blank, and spells the maker the library's way", () => {
    expect(readDocumentTool(raw(MILL, "", { dia: 9.525, vendor: "Exmaple" }))).toMatchObject({ productId: null, vendor: "Example" });
  });
});

describe("which RTA a program's corrected tool is", () => {
  const rta = (rtaNumber: number, fusionGuid: string, partNumber: string, dia: number, stickoutMm: number): LibraryRta => ({
    id: `r${rtaNumber}`,
    rtaNumber,
    name: `RTA ${rtaNumber}`,
    stockingStatus: "PREBUILT",
    residentToolNumber: rtaNumber,
    fusionGuid,
    formerFusionGuid: null,
    manufacturer: "Example",
    partNumber,
    cutterDiameterMm: dia,
    stickoutMm,
    holderDescription: "",
    touchOff: "AUTO",
    supersededByRtaNumber: null,
    build: null,
  });
  // RTA 30 really has the part # that Fusion wrongly gave RTA 31.
  const lib = [rta(30, "g30", "M-WRONG", 9.525, 90), rta(31, MILL, "M-RIGHT", 9.525, 50), rta(32, DRILL, "D-RIGHT", 10, 45)];

  it.each([
    ["as the library has it", raw(MILL, "M-WRONG", { dia: 9.525 }), 31, false],
    ["at an old stickout", raw(MILL, "M-WRONG", { dia: 9.525, stickout: 55 }), 31, true],
    ["a copy that's the other tool: part # and stickout", raw(MILL, "M-WRONG", { dia: 9.525, stickout: 90 }), 30, false],
    ["a drill, by its tip", raw(DRILL, "D-WRONG", { dia: 10, tip: 90, stickout: 45 }), 32, false],
    ["a copy that's another drill", raw(DRILL, "D-WRONG", { dia: 10, tip: 120, stickout: 45 }), null, false],
  ])("%s", (_name, tool, number, outOfDate) => {
    const m = matchTool({ ...readDocumentTool(tool), setups: [], operations: 1 } as DocumentTool, lib);
    expect([m.rta?.rtaNumber ?? null, m.outOfDate !== null]).toEqual([number, outOfDate]);
  });
});
