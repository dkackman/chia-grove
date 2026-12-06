import { expect, test } from "vitest";
import { createPortraitFraming, portraitFit } from "../src/themes/shared/portrait.js";

const hTan = (fovDeg: number, aspect: number) => Math.tan((fovDeg * Math.PI) / 360) * aspect;

test("landscape viewports are left alone", () => {
  expect(portraitFit(50, 16 / 9)).toEqual({ fov: 50, distance: 1, height: 1 });
  expect(portraitFit(50, 1.15)).toEqual({ fov: 50, distance: 1, height: 1 });
});

test("a portrait viewport keeps the reference aspect's horizontal extent", () => {
  for (const aspect of [1, 0.75, 0.48, 0.3]) {
    const fit = portraitFit(50, aspect);
    expect(fit.fov).toBeGreaterThan(50);
    expect(fit.fov).toBeLessThanOrEqual(80);
    expect(fit.distance).toBeGreaterThan(1);
    expect(fit.height).toBeGreaterThan(fit.distance);
    // visible half-width at the look target, relative to distance 1
    expect(hTan(fit.fov, aspect) * fit.distance).toBeCloseTo(hTan(50, 1.15), 6);
  }
});

test("framing updates the camera only when the aspect changes", () => {
  let updates = 0;
  const camera = { fov: 50, aspect: 16 / 9, updateProjectionMatrix: () => void updates++ };
  const framing = createPortraitFraming(camera);
  expect(framing().distance).toBe(1);
  expect(framing().distance).toBe(1);
  expect(updates).toBe(1);
  camera.aspect = 0.48;
  expect(framing().distance).toBeGreaterThan(1);
  expect(camera.fov).toBeGreaterThan(50);
  expect(updates).toBe(2);
  camera.aspect = 16 / 9;
  expect(framing().distance).toBe(1);
  expect(camera.fov).toBe(50);
});
