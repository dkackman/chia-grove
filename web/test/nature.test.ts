/// <reference types="node" />
import { expect, test } from "vitest";
import { existsSync } from "node:fs";
import type { SproutEvent } from "@grove/shared";
import {
  BLOCK_WINDOW_S,
  dayAmount,
  MIN_GAP_S,
  NATURE,
  NatureScore,
  PER_BLOCK,
  clipsOf,
} from "../src/sound/nature.js";

const sprout = (kind: SproutEvent["kind"], mint = false): SproutEvent => ({
  type: "sprout",
  kind,
  height: 1,
  coinId: "c",
  amount: "1",
  ...(mint ? { mint: true } : {}),
});
const half = () => 0.5;

test("day follows the farm's hours: night, a dawn ramp, day, a dusk ramp", () => {
  expect(dayAmount(0)).toBe(0);
  expect(dayAmount(3)).toBe(0);
  expect(dayAmount(5.5)).toBeGreaterThan(0);
  expect(dayAmount(5.5)).toBeLessThan(1);
  expect(dayAmount(12)).toBe(1);
  expect(dayAmount(19.5)).toBeGreaterThan(0);
  expect(dayAmount(19.5)).toBeLessThan(1);
  expect(dayAmount(22)).toBe(0);
});

test("every clip the specs name is in public/sounds", () => {
  for (const [theme, spec] of Object.entries(NATURE)) {
    for (const clip of clipsOf(spec)) {
      expect(
        existsSync(new URL(`../public/sounds/${clip}.mp3`, import.meta.url)),
        `${theme}: ${clip}`
      ).toBe(true);
    }
  }
});

test("farm: crickets at night, none at noon; rain rises with the weather", () => {
  const score = new NatureScore(NATURE.farm, half);
  expect(score.bedGains(1, 0).get("crickets-loop") ?? 0).toBe(0);
  expect(score.bedGains(0, 0).get("crickets-loop")).toBeGreaterThan(0);
  expect(score.bedGains(1, 0).get("rain-loop") ?? 0).toBe(0);
  expect(score.bedGains(1, 1).get("rain-loop")).toBeGreaterThan(0);
});

test("grove is always night, whatever the hour", () => {
  const score = new NatureScore(NATURE.grove, half);
  expect(score.bedGains(1, 0).get("crickets-loop")).toBeGreaterThan(0);
  expect(score.block(0, 1)[0].clip).toBe(score.block(0, 0)[0].clip);
});

test("farm: a block is chickens by day, a poorwill by night", () => {
  const score = new NatureScore(NATURE.farm, half);
  expect(score.block(0, 1).map((t) => t.clip)).toEqual(["chickens"]);
  expect(score.block(10, 0).map((t) => t.clip)).toEqual(["common-poorwill"]);
});

test("a block's spends: at most PER_BLOCK calls, MIN_GAP_S apart, none after the window", () => {
  const score = new NatureScore(NATURE.farm, half);
  score.block(100, 1);
  const calls = Array.from({ length: 20 }, () => score.sprout(sprout("xch"), 100, 1)).flat();
  expect(calls).toHaveLength(PER_BLOCK);
  for (let i = 1; i < calls.length; i++) {
    expect(calls[i].at - calls[i - 1].at).toBeGreaterThanOrEqual(MIN_GAP_S - 1e-9);
  }
  const late = new NatureScore(NATURE.farm, half);
  late.block(0, 1);
  expect(late.sprout(sprout("xch"), BLOCK_WINDOW_S + 1, 1)).toEqual([]);
});

test("a mint gets its own call", () => {
  const score = new NatureScore(NATURE.farm, half);
  score.block(0, 1);
  expect(score.sprout(sprout("nft", true), 0, 1)[0].clip).toBe("hermit-thrush");
});

test("ambient calls come on their own, one per interval", () => {
  const score = new NatureScore(NATURE.farm, half);
  const first = score.ambient(0, 1);
  expect(first).toHaveLength(1);
  expect(score.ambient(0.5, 1)).toEqual([]);
  expect(score.ambient(60, 1)).toHaveLength(1);
});

test("thunder only in a storm, and spaced out", () => {
  const score = new NatureScore(NATURE.farm, half);
  expect(score.thunder(0, 0.5)).toEqual([]);
  expect(score.thunder(0, 1)).toHaveLength(1);
  expect(score.thunder(5, 1)).toEqual([]);
  expect(score.thunder(200, 1)).toHaveLength(1);
});

test("calls vary a little in pitch and sit across the stereo field", () => {
  let n = 0;
  const rand = () => [0.05, 0.95][n++ % 2];
  const score = new NatureScore(NATURE.farm, rand);
  score.block(0, 1);
  const [a] = score.sprout(sprout("xch"), 0, 1);
  expect(a.rate).toBeGreaterThan(0.85);
  expect(a.rate).toBeLessThan(1.15);
  expect(Math.abs(a.pan)).toBeLessThanOrEqual(0.7);
});
