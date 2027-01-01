/** The inserts to put in a body: "CT #118 Octo, aluminum", "Center: CT #150 …". */
export const insertLabel = (i: { seat: string; insert: { cuttingToolNumber: number | null; description: string } }): string =>
  `${i.seat ? `${i.seat}: ` : ""}CT #${i.insert.cuttingToolNumber ?? "?"} ${i.insert.description}`;
