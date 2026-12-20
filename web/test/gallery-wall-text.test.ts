import { afterEach, expect, test, vi } from "vitest";
import { wallTextTexture } from "../src/themes/gallery/wall-text.js";

afterEach(() => vi.unstubAllGlobals());

test("wall text is squeezed to fit inside the border, never clipped", () => {
  const calls: Array<[string, number, number, number | undefined]> = [];
  // a 2d context that records fillText and keeps whatever is assigned to it
  const props: Record<string, unknown> = {
    fillText: (t: string, x: number, y: number, w?: number) => calls.push([t, x, y, w]),
  };
  const ctx = new Proxy(props, {
    get: (target, key: string) => (key in target ? target[key] : () => {}),
    set: (target, key: string, value) => {
      target[key] = value;
      return true;
    },
  });
  vi.stubGlobal("document", {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx }),
  });
  wallTextTexture(["BLOCK 9,737,351", "3 blocks won · 2 farms · 1 solo"], {
    width: 256,
    height: 96,
    background: "#000",
    color: "#fff",
    border: "#c9a865",
    font: "700 19px Georgia",
  });
  expect(calls).toHaveLength(2);
  for (const [, , , maxWidth] of calls) {
    expect(maxWidth).toBeDefined();
    expect(maxWidth!).toBeLessThan(256 - 2 * 6);
  }
});
