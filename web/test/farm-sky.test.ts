import { describe, expect, test } from "vitest";
import { FARM } from "../src/themes/farm/palette.js";
import {
  createFarmSky,
  daylightAt,
  farmCover,
  farmSunDim,
  netspaceEib,
  stormAmount,
  SUN_DIR,
  SUN_MAX,
  SUN_MIN,
  trendStrength,
} from "../src/themes/farm/sky.js";
import { cloudTime, cloudUniforms } from "../src/themes/farm/clouds.js";
import * as THREE from "three";

// The sky dome paints the sun's disc along SUN_DIR and the key light shines
// from it, so the disc must be where the camera can actually see it: above
// the hills (which never rise above the horizon line from the camera) but
// below the top of the frame, which the camera's pitch puts only ~13° up.
test("the sun sits low in the sky, inside the camera's view", () => {
  const elevation = degrees(Math.asin(SUN_DIR.y));
  expect(elevation).toBeGreaterThan(4);
  expect(elevation).toBeLessThan(11);
  // ahead of the camera (which looks toward −z), not behind it
  expect(SUN_DIR.z).toBeLessThan(-0.9);
  expect(SUN_DIR.length()).toBeCloseTo(1, 6);
});

function degrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

test("netspace parses to EiB, junk to zero", () => {
  const eib = (n: number) => String(BigInt(n) * 2n ** 60n);
  expect(netspaceEib(eib(30))).toBeCloseTo(30, 6);
  expect(netspaceEib("not a number")).toBe(0);
  expect(netspaceEib("0")).toBe(0);
});

test("sun strength follows the session's netspace trend across the visible range", () => {
  expect(trendStrength(20, 20)).toBe(1);
  // a 1% move is plainly visible, either way
  expect(trendStrength(20.2, 20)).toBeGreaterThan(1.15);
  expect(trendStrength(19.8, 20)).toBeLessThan(0.85);
  // big moves clamp to the range
  expect(trendStrength(40, 20)).toBe(SUN_MAX);
  expect(trendStrength(1, 20)).toBe(SUN_MIN);
  // no baseline yet, or no data: neutral
  expect(trendStrength(20, 0)).toBe(1);
  expect(trendStrength(0, 20)).toBe(1);
  let previous = 0;
  for (let n = 19; n <= 21; n += 0.1) {
    const s = trendStrength(n, 20);
    expect(s).toBeGreaterThanOrEqual(previous);
    previous = s;
  }
});

test("cloud time wraps so the noise domain stays small", () => {
  expect(cloudTime(10)).toBe(10);
  expect(cloudTime(1e9)).toBeLessThan(20000);
  expect(cloudTime(1e9)).toBeGreaterThanOrEqual(0);
});

test("weather adds cloud, but signal loss still means a full overcast", () => {
  expect(farmCover(false, 0)).toBe(0);
  expect(farmCover(true, 0)).toBe(1);
  expect(farmCover(true, 0.2)).toBe(1);
  expect(farmCover(false, 1)).toBeCloseTo(0.85);
  expect(farmCover(false, 0.5)).toBeCloseTo(0.425);
});

test("weather dims the sun by up to 40%", () => {
  expect(farmSunDim(0)).toBe(1);
  expect(farmSunDim(1)).toBeCloseTo(0.6);
});

test("the storm look waits for real cloud and is full by 0.9", () => {
  expect(stormAmount(0)).toBe(0);
  expect(stormAmount(0.35)).toBe(0);
  expect(stormAmount(0.9)).toBe(1);
  expect(stormAmount(0.6)).toBeGreaterThan(0.3);
});

describe("daylightAt (the visitor's local hour)", () => {
  test("midday is exactly the farm's own palette", () => {
    const l = daylightAt(12);
    expect(l.zenith.getHex()).toBe(FARM.skyZenith);
    expect(l.horizon.getHex()).toBe(FARM.haze);
    expect(l.haze.getHex()).toBe(FARM.skyWarmHaze);
    expect(l.sun.getHex()).toBe(FARM.sun);
    expect(l.keyColor.getHex()).toBe(FARM.sunLight);
    expect(l.fillColor.getHex()).toBe(FARM.skyFill);
    expect(l.key).toBe(1);
    expect(l.fill).toBe(1);
    expect(l.night).toBe(0);
  });
  test("night is moonlit but still readable", () => {
    const l = daylightAt(0);
    expect(l.night).toBe(1);
    expect(l.key).toBeGreaterThanOrEqual(0.3);
    expect(l.fill).toBeGreaterThanOrEqual(0.3);
  });
  test("continuous across midnight", () => {
    const a = daylightAt(23.99);
    const b = daylightAt(0.01);
    expect(Math.abs(a.key - b.key)).toBeLessThan(0.02);
    expect(Math.abs(a.zenith.r - b.zenith.r)).toBeLessThan(0.02);
    expect(Math.abs(a.night - b.night)).toBeLessThan(0.02);
  });
  test("dusk is warmer than midday", () => {
    const dusk = daylightAt(18.5).sun;
    const noon = daylightAt(12).sun;
    expect(dusk.r / dusk.b).toBeGreaterThan(noon.r / noon.b);
  });
  test("an hour outside the day wraps", () => {
    expect(daylightAt(36).key).toBe(daylightAt(12).key);
    expect(daylightAt(Number.NaN).key).toBe(1);
  });
});

test("a page opened mid-storm shows the storm at once (weather is already eased upstream)", () => {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FARM.haze, 0.003);
  const sky = createFarmSky(scene);
  sky.update(0.016, 0);
  const clearKey = scene.children.find(
    (c) => c instanceof THREE.DirectionalLight
  ) as THREE.DirectionalLight;
  const clearIntensity = clearKey.intensity;
  sky.setWeather(1);
  sky.update(0.016, 0.016);
  expect(cloudUniforms.uCloudCover.value).toBeCloseTo(0.85, 2);
  expect(clearKey.intensity).toBeCloseTo(clearIntensity * farmSunDim(1), 2);
  // signal loss still rolls its overcast in gently
  sky.setWeather(0);
  sky.setSignalLost(true);
  sky.update(0.1, 0.1);
  expect(cloudUniforms.uCloudCover.value).toBeLessThan(0.2);
});
