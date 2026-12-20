import * as THREE from "three";
import { expect, test } from "vitest";
import { PENNANTS_PER_ROW, WinPennants, pennantSpots } from "../src/themes/farm/win-pennants.js";
import { FIELD, rowZ } from "../src/themes/farm/layout.js";
import { SOLO_GOLD } from "../src/themes/shared/winners.js";

const win = (height: number, solo = false) => ({
  height,
  farmer: "a".repeat(64),
  pool: solo ? "a".repeat(64) : "b".repeat(64),
});

test("pennants stand at the row's left end, own win nearest the crops; none without winners", () => {
  expect(pennantSpots(3, undefined)).toEqual([]);
  const spots = pennantSpots(3, [win(1), win(2, true)]);
  expect(spots).toHaveLength(2);
  expect(spots.every((s) => s.z === rowZ(3) && s.x < -FIELD.rowLength / 2)).toBe(true);
  expect(spots[0]!.x).toBeGreaterThan(spots[1]!.x); // the block's own (solo) win first
  expect(spots[0]!.color.getHex()).toBe(SOLO_GOLD);
  expect(spots[0]!.scale).toBeGreaterThan(spots[1]!.scale);
  expect(
    pennantSpots(
      3,
      Array.from({ length: 9 }, (_, i) => win(i))
    )
  ).toHaveLength(PENNANTS_PER_ROW);
});

test("a re-plowed row replaces its pennants; a reorg clears the invalidated blocks' rows", () => {
  const p = new WinPennants(new THREE.Scene());
  p.setRow(0, 100, [win(99), win(100)]);
  p.setRow(1, 103, [win(103)]);
  expect(p.count).toBe(3);
  p.setRow(0, 148, [win(148)]); // the field wrapped onto row 0
  expect(p.count).toBe(2);
  p.clearAbove(140); // only the wrapped row 0 (148) is at or above it
  expect(p.count).toBe(1);
  p.setRow(2, 104, undefined);
  expect(p.count).toBe(1);
});
