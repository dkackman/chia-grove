import * as THREE from "three";
import { expect, test } from "vitest";
import {
  MOTE_SECONDS,
  MOTES_PER_BLOCK,
  moteAt,
  motesFor,
  WinMotes,
} from "../src/themes/grove/win-motes.js";
import { SOLO_GOLD } from "../src/themes/shared/winners.js";

const win = (height: number, solo = false) => ({
  height,
  farmer: "a".repeat(64),
  pool: solo ? "a".repeat(64) : "b".repeat(64),
});

test("a mote fades in, rises and fades out, then is gone", () => {
  expect(moteAt(-0.1)).toBeNull();
  expect(moteAt(0)!.alpha).toBe(0);
  const mid = moteAt(MOTE_SECONDS / 2)!;
  expect(mid.alpha).toBeGreaterThan(0.2);
  expect(mid.y).toBeGreaterThan(moteAt(0.5)!.y);
  expect(moteAt(MOTE_SECONDS - 0.01)!.alpha).toBeLessThan(0.01);
  expect(moteAt(MOTE_SECONDS)).toBeNull();
});

test("one mote per win, at most MOTES_PER_BLOCK; none when the winners aren't known", () => {
  expect(motesFor({ x: 0, z: 0 }, undefined, 0)).toEqual([]);
  expect(motesFor({ x: 0, z: 0 }, [], 0)).toEqual([]);
  const many = Array.from({ length: 7 }, (_, i) => win(i));
  expect(motesFor({ x: 0, z: 0 }, many, 0)).toHaveLength(MOTES_PER_BLOCK);
  const [one] = motesFor({ x: 3, z: 4 }, [win(1)], 10);
  expect([one!.x, one!.z, one!.born]).toEqual([3, 4, 10]);
});

test("a solo win's mote is gold and larger", () => {
  const [solo] = motesFor({ x: 0, z: 0 }, [win(1, true)], 0);
  const [pooled] = motesFor({ x: 0, z: 0 }, [win(1)], 0);
  expect(solo!.color.getHex()).toBe(SOLO_GOLD);
  expect(solo!.size).toBeGreaterThan(pooled!.size);
});

test("locate finds a light only while one is rising", () => {
  const motes = new WinMotes(new THREE.Scene());
  const out = new THREE.Vector3();
  expect(motes.locate(out)).toBe(false);
  motes.release({ x: 3, z: 4 }, [win(1)], 0);
  motes.update(1);
  expect(motes.locate(out)).toBe(true);
  expect([out.x, out.z]).toEqual([3, 4]);
  expect(out.y).toBeGreaterThan(0.6);
  motes.update(MOTE_SECONDS + 1);
  expect(motes.locate(out)).toBe(false);
});
