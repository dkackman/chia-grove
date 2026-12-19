import { describe, expect, test } from "vitest";
import {
  localHour,
  moonPhase,
  rainAmount,
  readHourOverride,
  readWeatherOverride,
  SceneWeather,
  weatherLevel,
  WeatherEase,
} from "../src/themes/shared/conditions.js";

describe("weatherLevel (fee pressure)", () => {
  test("no fees is clear", () => expect(weatherLevel("0", "100000000000")).toBe(0));
  test("mainnet sample (near-full mempool, zero-fee spends) stays clear", () =>
    expect(weatherLevel("2000000000", "102451410059")).toBeLessThan(0.1));
  test("rate 0.5 mojo/cost is middling", () =>
    expect(weatherLevel("50000000000", "100000000000")).toBeCloseTo(0.5, 1));
  test("rate 5 mojo/cost is a full storm", () =>
    expect(weatherLevel("500000000000", "100000000000")).toBeCloseTo(1, 5));
  test("empty or junk cost is clear, never NaN", () => {
    expect(weatherLevel("5", "0")).toBe(0);
    expect(weatherLevel("5", "x")).toBe(0);
    expect(weatherLevel("x", "100")).toBe(0);
  });
  test("absurd fees clamp to 1", () => expect(weatherLevel("1000000000000000", "1")).toBe(1));
});

describe("WeatherEase", () => {
  test("the first reading snaps", () => {
    const e = new WeatherEase();
    e.set(0.8);
    expect(e.level).toBe(0.8);
  });
  test("later readings ease, ~63% after 20 s", () => {
    const e = new WeatherEase();
    e.set(0);
    e.set(1);
    expect(e.level).toBe(0);
    for (let i = 0; i < 200; i++) e.update(0.1);
    expect(e.level).toBeCloseTo(1 - Math.exp(-1), 2);
  });
  test("non-finite input is ignored", () => {
    const e = new WeatherEase();
    e.set(0.3);
    e.set(Number.NaN);
    e.update(100);
    expect(e.level).toBeCloseTo(0.3);
  });
});

describe("URL overrides", () => {
  test("?weather= in 0..1", () => {
    expect(readWeatherOverride("?weather=0.7")).toBe(0.7);
    expect(readWeatherOverride("?weather=2")).toBeNull();
    expect(readWeatherOverride("?weather=abc")).toBeNull();
    expect(readWeatherOverride("?weather=")).toBeNull();
    expect(readWeatherOverride("")).toBeNull();
  });
  test("?hour= in [0, 24)", () => {
    expect(readHourOverride("?hour=21.5")).toBe(21.5);
    expect(readHourOverride("?hour=0")).toBe(0);
    expect(readHourOverride("?hour=24")).toBeNull();
    expect(readHourOverride("?hour=-1")).toBeNull();
    expect(readHourOverride("?hour=")).toBeNull();
  });
});

test("localHour is the fractional local hour", () => {
  expect(localHour(new Date(2026, 0, 1, 18, 30))).toBeCloseTo(18.5);
});

describe("moonPhase", () => {
  test("the reference new moon", () => {
    const p = moonPhase(new Date("2000-01-06T18:14:00Z"));
    expect(Math.min(p, 1 - p)).toBeLessThan(0.001);
  });
  test("the 3 Jan 2026 full moon", () =>
    expect(moonPhase(new Date("2026-01-03T10:03:00Z"))).toBeCloseTo(0.5, 1));
  test("always in [0, 1)", () => {
    const p = moonPhase(new Date("1990-05-01T00:00:00Z"));
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(1);
  });
});

test("rain starts at 0.5 and is full at 0.9", () => {
  expect(rainAmount(0.5)).toBe(0);
  expect(rainAmount(0.3)).toBe(0);
  expect(rainAmount(0.9)).toBe(1);
  expect(rainAmount(0.7)).toBeCloseTo(0.5);
});

test("the demo's fee pressure spans clear to storm across its mempool range", () => {
  const at = (mempool: number) =>
    weatherLevel(
      String(Math.floor(mempool * 5e9 * 4 * (mempool / 400) ** 2)),
      String(Math.floor(mempool * 5e9))
    );
  expect(at(5)).toBeLessThan(0.05);
  expect(at(60)).toBeLessThan(0.4);
  expect(at(400)).toBeGreaterThan(0.95);
});

describe("SceneWeather", () => {
  test("follows ambient fee pressure, snapping to the first reading", () => {
    const w = new SceneWeather(null);
    w.onAmbient("500000000000", "100000000000");
    expect(w.level).toBeCloseTo(1);
  });
  test("a ?weather= override pins it against the feed", () => {
    const w = new SceneWeather(0.3);
    w.onAmbient("500000000000", "100000000000");
    w.update(100);
    expect(w.level).toBeCloseTo(0.3);
  });
});
