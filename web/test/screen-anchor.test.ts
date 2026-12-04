import * as THREE from "three";
import { expect, test } from "vitest";
import { anchorTopRight, fitAnchor } from "../src/themes/shared/screen-anchor.js";

const anchor = { width: 300, height: 30, right: 16, top: 40, minLeft: 64 };

test("fitAnchor keeps the natural size when it fits", () => {
  expect(fitAnchor(anchor, 1280)).toEqual({ width: 300, height: 30 });
});

test("fitAnchor shrinks proportionally to leave minLeft free", () => {
  const { width, height } = fitAnchor(anchor, 320); // room = 320 - 16 - 64 = 240
  expect(width).toBeCloseTo(240);
  expect(height).toBeCloseTo(24);
});

test("anchorTopRight lands the object's corner at the requested pixels", () => {
  const camera = new THREE.PerspectiveCamera(50, 1000 / 500, 0.1, 100);
  camera.position.set(3, 4, 5);
  camera.lookAt(0, 0, 0);
  const obj = new THREE.Object3D();
  anchorTopRight(obj, camera, anchor, 1000, 500);
  // project the object's top-right corner back to screen pixels
  const corner = new THREE.Vector3(0.5, 0.5, 0).multiply(obj.scale).applyQuaternion(obj.quaternion);
  const ndc = corner.add(obj.position).project(camera);
  expect((ndc.x + 1) * 500).toBeCloseTo(1000 - 16, 3);
  expect((1 - ndc.y) * 250).toBeCloseTo(40, 3);
});
