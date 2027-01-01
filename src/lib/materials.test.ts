import { describe, expect, it } from "vitest";
import { cutsNothing, materialOrder, materialsInPurpose, materialsOf, startingMaterials, withoutFeeds } from "./materials";

const line = (material: string | null, removedAt: Date | null = null) => ({ material, removedAt });

describe("an RTA's materials", () => {
  it("are what was ticked and what it has feeds and speeds for, in one order", () => {
    const rta = { materials: ["Stainless"], cuttingData: [line("Ferrous"), line(null), line("Non-Ferrous", new Date())] };
    expect(materialsOf(rta)).toEqual(["Ferrous", "Stainless"]);
    expect(withoutFeeds(rta)).toEqual(["Stainless"]);
  });
  it("count both kinds of steel as Ferrous, and one of them is enough", () => {
    const rta = { materials: ["Ferrous"], cuttingData: [line("Pre-Hard")] };
    expect(materialsOf(rta)).toEqual(["Ferrous"]);
    expect(withoutFeeds(rta)).toEqual([]);
    expect(materialsOf({ materials: [], cuttingData: [line("Low Carbon")] })).toEqual(["Ferrous"]);
  });
  it("come from an imported name's folder, not from a tap drill's thread", () => {
    expect(["NF Rough", "F", "M6x1", "Engraving", null].map(materialsInPurpose)).toEqual([["Non-Ferrous"], ["Ferrous", "Stainless"], [], [], []]);
  });
  it("sort with the one that isn't set first", () => {
    expect(["Stainless", "Pre-Hard", "Non-Ferrous", null, "Low Carbon", "Ferrous"].sort(materialOrder)).toEqual([null, "Non-Ferrous", "Ferrous", "Low Carbon", "Pre-Hard", "Stainless"]);
  });

  it("aren't asked of the Chip Fan", () => expect(["Chip Fan", '2" 5FL Face'].map(cutsNothing)).toEqual([true, false]));

  it("starts a new drill with all three, unless its name says", () => {
    expect(startingMaterials("M6x1", "drill")).toEqual(["Non-Ferrous", "Ferrous", "Stainless"]);
    expect(startingMaterials("NF", "drill")).toEqual(["Non-Ferrous"]);
    expect(startingMaterials(null, "flat end mill")).toEqual([]);
  });
});
