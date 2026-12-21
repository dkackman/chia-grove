import * as THREE from "three";

export interface CornerAnchor {
  /** Natural on-screen size in CSS pixels (shrunk to fit narrow viewports). */
  width: number;
  height: number;
  /** Gap from the viewport's right and top edges, in CSS pixels. */
  right: number;
  top: number;
  /** Least room to leave free on the left. */
  minLeft?: number;
  /** World distance in front of the camera to hold the object at. */
  distance?: number;
}

/** On-screen size after fitting `anchor` into a `viewW` px wide viewport. Pure. */
export function fitAnchor(anchor: CornerAnchor, viewW: number): { width: number; height: number } {
  const room = viewW - anchor.right - (anchor.minLeft ?? 0);
  const k = room > 0 ? Math.min(1, room / anchor.width) : 0;
  return { width: anchor.width * k, height: anchor.height * k };
}

/** On a phone the scene bar has the top edge to itself: hang below it. */
const NARROW_W = 640;
const BELOW_BAR = 62;

/** Gap from the top of a `viewW` px wide viewport, clear of the scene bar. Pure. */
export function anchorTop(anchor: CornerAnchor, viewW: number): number {
  return viewW <= NARROW_W ? Math.max(anchor.top, BELOW_BAR) : anchor.top;
}

const local = new THREE.Vector3();

/**
 * Pin a unit-sized, camera-facing object (a 1×1 plane or a sprite) to the
 * viewport's top-right corner at a fixed pixel size: it is held a short way in
 * front of the camera, turned to face it, and scaled so it covers exactly the
 * requested pixels. Call after the camera has moved for the frame. The object
 * stays part of the 3D scene, so it still picks up the theme's bloom/glow.
 */
export function anchorTopRight(
  object: THREE.Object3D,
  camera: THREE.PerspectiveCamera,
  anchor: CornerAnchor,
  viewW = innerWidth,
  viewH = innerHeight
): void {
  const d = anchor.distance ?? 2;
  const { width, height } = fitAnchor(anchor, viewW);
  const halfH = d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const unitsPerPx = (2 * halfH) / viewH;
  // the anchor's centre, in camera space
  const cx = viewW / 2 - anchor.right - width / 2;
  const cy = viewH / 2 - anchorTop(anchor, viewW) - height / 2;
  camera.updateMatrixWorld();
  local.set(cx * unitsPerPx, cy * unitsPerPx, -d).applyMatrix4(camera.matrixWorld);
  object.position.copy(local);
  object.quaternion.copy(camera.quaternion);
  object.scale.set(width * unitsPerPx, height * unitsPerPx, 1);
}
