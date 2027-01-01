import { describe, expect, it } from "vitest";
import { reviewOf } from "./review";

describe("reviewOf", () => {
  it.each([
    ["Review: Haas has 200 m/min.", "Haas has 200 m/min."],
    ["Good in 6061. Review: no", null],
    ["", null],
    [null, null],
  ])("%s", (notes, is) => expect(reviewOf(notes)).toBe(is));
});
