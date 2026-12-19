import { expect, test } from "vitest";
import { FOCUS_SECONDS, FocusTimer } from "../src/themes/shared/focus.js";

test("FocusTimer holds full strength, fades over the last 3 s, then lets go", () => {
  const f = new FocusTimer();
  expect(f.level(0)).toBe(0);
  expect(f.height).toBeNull();
  f.start(42, 100);
  expect(f.height).toBe(42);
  expect(f.level(100)).toBe(1);
  expect(f.level(100 + FOCUS_SECONDS - 3.1)).toBe(1);
  expect(f.level(100 + FOCUS_SECONDS - 1.5)).toBeCloseTo(0.5, 5);
  expect(f.level(100 + FOCUS_SECONDS)).toBe(0);
  expect(f.height).toBeNull();
});

test("FocusTimer cancel and reorg cancel", () => {
  const f = new FocusTimer();
  f.start(10, 0);
  f.cancel();
  expect(f.level(1)).toBe(0);
  expect(f.height).toBeNull();

  f.start(10, 0);
  f.cancelIfAtOrAbove(11); // a reorg above the marked block keeps it
  expect(f.height).toBe(10);
  f.cancelIfAtOrAbove(10);
  expect(f.height).toBeNull();
});
