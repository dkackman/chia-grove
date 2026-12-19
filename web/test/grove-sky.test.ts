import { expect, test } from "vitest";
import { groveFog, illumination } from "../src/themes/grove/sky.js";

test("illumination: dark at new moon, full at full, half at the quarters", () => {
  expect(illumination(0)).toBeCloseTo(0);
  expect(illumination(0.5)).toBeCloseTo(1);
  expect(illumination(0.25)).toBeCloseTo(0.5);
  expect(illumination(0.75)).toBeCloseTo(0.5);
});

test("groveFog thickens with the weather, untouched when clear", () => {
  expect(groveFog(0)).toBe(0.016);
  expect(groveFog(1)).toBeCloseTo(0.0256);
});
