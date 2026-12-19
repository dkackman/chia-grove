import { expect, test } from "vitest";
import { Rain, rainCount } from "../src/themes/shared/rain.js";

const opts = {
  cap: 1000,
  color: 0xffffff,
  width: 0.02,
  length: 0.6,
  speed: 14,
  radius: 20,
  height: 16,
  opacity: 0.4,
  seed: 7,
};

test("rainCount scales the cap, halves on simple geometry, never NaN", () => {
  expect(rainCount(0, 1000, false)).toBe(0);
  expect(rainCount(1, 1000, false)).toBe(1000);
  expect(rainCount(1, 1000, true)).toBe(500);
  expect(rainCount(0.5, 1000, false)).toBe(500);
  expect(rainCount(Number.NaN, 1000, false)).toBe(0);
  expect(rainCount(3, 1000, false)).toBe(1000);
});

test("rain is built up front and hidden until it rains", () => {
  const rain = new Rain(opts);
  expect(rain.mesh.visible).toBe(false);
  rain.setIntensity(0.5);
  expect(rain.mesh.visible).toBe(true);
  expect(rain.geometry.instanceCount).toBe(500);
  rain.setIntensity(0);
  expect(rain.mesh.visible).toBe(false);
});

test("a quality drop halves the drops without rebuilding", () => {
  const rain = new Rain(opts);
  const geometry = rain.geometry;
  rain.setIntensity(1);
  rain.setSimple(true);
  expect(rain.geometry).toBe(geometry);
  expect(rain.geometry.instanceCount).toBe(500);
});

test("no rain under reduced motion", () => {
  const rain = new Rain(opts);
  rain.setReducedMotion(true);
  rain.setIntensity(1);
  expect(rain.mesh.visible).toBe(false);
  rain.setReducedMotion(false);
  expect(rain.mesh.visible).toBe(true);
});

test("rain dims with the scene's light", () => {
  const rain = new Rain(opts);
  rain.setBrightness(0.5);
  const color = (
    rain.mesh.material as unknown as { uniforms: { uColor: { value: { r: number } } } }
  ).uniforms.uColor.value;
  expect(color.r).toBeCloseTo(0.5);
});
