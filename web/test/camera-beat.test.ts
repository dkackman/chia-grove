import { expect, test } from "vitest";
import * as THREE from "three";
import {
  BEAT_SECONDS,
  CameraBeat,
  INPUT_QUIET_S,
  PARK_S,
  applyBeatPose,
  blendPose,
  orbitBeatPose,
} from "../src/themes/shared/camera-beat.js";

test("idle weight is 0 and kind is null", () => {
  const b = new CameraBeat();
  expect(b.update(0, true)).toBe(0);
  expect(b.kind).toBeNull();
});

test("ramps in over 1.5 s once placed, holds, and is gone at BEAT_SECONDS", () => {
  const b = new CameraBeat();
  expect(b.request("whale", 7, 10)).toBe(true);
  expect(b.kind).toBe("whale");
  expect(b.height).toBe(7);
  expect(b.update(10, true)).toBe(0);
  expect(b.update(10.75, true)).toBeGreaterThan(0.2);
  expect(b.update(11.5, true)).toBeCloseTo(1);
  expect(b.update(15, true)).toBeCloseTo(1);
  expect(b.update(10 + BEAT_SECONDS - 1, true)).toBeLessThan(1);
  expect(b.update(10 + BEAT_SECONDS, true)).toBe(0);
  expect(b.kind).toBeNull();
});

test("a parked beat waits for its block, then starts from there", () => {
  const b = new CameraBeat();
  b.request("fees", 7, 0);
  expect(b.update(2, false)).toBe(0);
  expect(b.kind).toBe("fees");
  expect(b.update(3, true)).toBe(0);
  expect(b.update(4.5, true)).toBeCloseTo(1);
});

test("a beat whose block never appears is dropped after PARK_S", () => {
  const b = new CameraBeat();
  b.request("fees", 7, 0);
  b.update(PARK_S + 0.01, false);
  expect(b.kind).toBeNull();
  expect(b.update(PARK_S + 1, true)).toBe(0);
});

test("cancel eases out within 0.6 s", () => {
  const b = new CameraBeat();
  b.request("whale", 7, 0);
  b.update(0, true);
  expect(b.update(3, true)).toBeCloseTo(1);
  b.cancel();
  const w = b.update(3.3, true);
  expect(w).toBeGreaterThan(0);
  expect(w).toBeLessThan(1);
  expect(b.update(3.61, true)).toBe(0);
  expect(b.kind).toBeNull();
});

test("a block that goes away mid-beat (reorg) eases it out", () => {
  const b = new CameraBeat();
  b.request("whale", 7, 0);
  b.update(0, true);
  b.update(3, true);
  expect(b.update(3.3, false)).toBeLessThan(1);
  expect(b.update(3.7, false)).toBe(0);
  expect(b.kind).toBeNull();
});

test("a request within INPUT_QUIET_S of input is declined", () => {
  const b = new CameraBeat();
  b.update(0, true);
  b.noteInput();
  b.update(1, true); // the input is stamped at the next update
  expect(b.request("whale", 7, 1 + INPUT_QUIET_S - 0.5)).toBe(false);
  expect(b.request("whale", 7, 1 + INPUT_QUIET_S + 0.1)).toBe(true);
});

test("input during a beat cancels it", () => {
  const b = new CameraBeat();
  b.request("whale", 7, 0);
  b.update(0, true);
  b.update(3, true);
  b.noteInput();
  b.update(3.1, true);
  expect(b.update(3.8, true)).toBe(0);
});

test("blendPose mixes positions and look targets", () => {
  const out = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  blendPose(
    { pos: new THREE.Vector3(0, 0, 0), look: new THREE.Vector3(0, 0, 0) },
    { pos: new THREE.Vector3(10, 0, 0), look: new THREE.Vector3(0, 4, 0) },
    0.25,
    out
  );
  expect(out.pos.toArray()).toEqual([2.5, 0, 0]);
  expect(out.look.toArray()).toEqual([0, 1, 0]);
});

test("orbitBeatPose stands dist away on the camera's side, up above, looking at the target", () => {
  const out = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const target = new THREE.Vector3(5, 1, 5);
  orbitBeatPose(target, new THREE.Vector3(40, 13, 5), 12, 6, out);
  expect(out.pos.x).toBeCloseTo(17);
  expect(out.pos.z).toBeCloseTo(5);
  expect(out.pos.y).toBeCloseTo(7);
  expect(out.look.toArray()).toEqual([5, 1, 5]);
});

test("applyBeatPose leaves the camera alone at weight 0 and takes the beat pose at 1", () => {
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(30, 10, 0);
  const beatPose = { pos: new THREE.Vector3(5, 4, 0), look: new THREE.Vector3(0, 1, 0) };
  applyBeatPose(cam, new THREE.Vector3(0, 2, 0), beatPose, 0);
  expect(cam.position.toArray()).toEqual([30, 10, 0]);
  applyBeatPose(cam, new THREE.Vector3(0, 2, 0), beatPose, 1);
  expect(cam.position.toArray()).toEqual([5, 4, 0]);
  const dir = new THREE.Vector3();
  cam.getWorldDirection(dir);
  expect(dir.x).toBeLessThan(0); // looking back toward the origin
});

test("the beat keeps its last placed target when the block goes away", () => {
  const b = new CameraBeat();
  b.request("whale", 7, 0);
  b.update(0, true, new THREE.Vector3(1, 2, 3));
  b.update(3, true, new THREE.Vector3(4, 5, 6));
  const w = b.update(3.2, false);
  expect(w).toBeGreaterThan(0); // still easing out...
  expect(b.target.toArray()).toEqual([4, 5, 6]); // ...toward where the block was
});
