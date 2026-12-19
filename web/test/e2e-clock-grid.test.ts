import { expect, test } from "vitest";
import { padToFrameGrid } from "../e2e/clock-grid.js";

test("padToFrameGrid lands gap + 16 + pad on a multiple of 16 for any non-negative gap", () => {
  for (const gap of [0, 1, 2, 15, 16, 17, 31, 40]) {
    const pad = padToFrameGrid(gap);
    expect(pad).toBeGreaterThanOrEqual(0);
    expect(pad).toBeLessThan(16);
    expect((gap + 16 + pad) % 16).toBe(0);
  }
});

test("padToFrameGrid rejects a gap that isn't a non-negative integer", () => {
  expect(() => padToFrameGrid(NaN)).toThrow();
  expect(() => padToFrameGrid(-1)).toThrow();
  expect(() => padToFrameGrid(1.5)).toThrow();
});
