import { describe, expect, it, vi } from "vitest";
import { dragHeight, type HeightRequest } from "./drag-height";

const settle = () => new Promise((r) => setTimeout(r));

/** An add-in that answers only when told to. */
function slowFusion(height = 800) {
  const asked: HeightRequest[] = [];
  const waiting: (() => void)[] = [];
  const ask = (data: HeightRequest) => {
    asked.push(data);
    return new Promise<{ height: number }>((r) => waiting.push(() => r({ height: data.height ?? height })));
  };
  const answer = async () => {
    waiting.shift()?.();
    await settle();
  };
  return { asked, ask, answer };
}

describe("dragHeight", () => {
  it("follows the pointer, skips what was overtaken and saves the last", async () => {
    const f = slowFusion();
    const to = dragHeight(500, f.ask, vi.fn());
    await f.answer();
    to(490, false);
    to(470, false);
    to(450, false);
    await f.answer();
    to(440, true);
    await f.answer();
    await f.answer();
    expect(f.asked).toEqual([{}, { height: 790, save: false }, { height: 750, save: false }, { height: 740, save: true }]);
  });

  it("still counts when it's over before Fusion answers", async () => {
    const f = slowFusion();
    const to = dragHeight(500, f.ask, vi.fn());
    to(480, false);
    to(400, true);
    await f.answer();
    expect(f.asked).toEqual([{}, { height: 700, save: true }]);
  });

  it("changes nothing on a plain click", async () => {
    const f = slowFusion();
    dragHeight(500, f.ask, vi.fn())(500, true);
    await f.answer();
    expect(f.asked).toEqual([{}]);
  });

  it("reports a refusal once", async () => {
    const onError = vi.fn();
    const to = dragHeight(500, () => Promise.reject(new Error("no")), onError);
    to(480, false);
    await settle();
    to(470, true);
    await settle();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
