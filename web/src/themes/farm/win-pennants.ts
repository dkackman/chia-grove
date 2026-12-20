import * as THREE from "three";
import type { BlockWin } from "@grove/shared";
import { FIELD, rowZ } from "./layout.js";
import { isSolo, winColor } from "../shared/winners.js";

/** Pennants a row shows at most (a long run of non-transaction blocks). */
export const PENNANTS_PER_ROW = 4;
const CAP = FIELD.rows * PENNANTS_PER_ROW;
const GAP = 1.1; // between a row's pennants, outward from the row end
const SIZE = 2; // reads from the far rows, like the deep-link flag

export interface PennantSpot {
  x: number;
  z: number;
  color: THREE.Color;
  scale: number;
}

/**
 * Where a block's wins stand: small pennants on posts at the left end of its
 * row, the block's own win nearest the crops and earlier wins further out, in
 * the farm's colour; a solo win's is gold and larger. Pure.
 */
export function pennantSpots(row: number, rewards: readonly BlockWin[] | undefined): PennantSpot[] {
  const wins = (rewards ?? []).slice(-PENNANTS_PER_ROW).reverse();
  return wins.map((w, i) => ({
    x: -FIELD.rowLength / 2 - 0.6 - i * GAP,
    z: rowZ(row),
    color: winColor(w),
    scale: (isSolo(w) ? 1.3 : 1) * SIZE,
  }));
}

/** Who won each row's block, as pennants at the row's end. */
export class WinPennants {
  private readonly posts: THREE.InstancedMesh;
  private readonly flags: THREE.InstancedMesh;
  /** row → its block's height and the instance slots its pennants use */
  private readonly byRow = new Map<number, { height: number; slots: number[] }>();
  private readonly free: number[] = Array.from({ length: CAP }, (_, i) => CAP - 1 - i);
  private readonly m = new THREE.Matrix4();
  private static readonly HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    const postGeo = new THREE.CylinderGeometry(0.025, 0.03, 0.95, 6);
    postGeo.translate(0, 0.475, 0);
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(0.42, -0.11);
    shape.lineTo(0, -0.22);
    shape.closePath();
    const flagGeo = new THREE.ShapeGeometry(shape);
    flagGeo.translate(0.02, 0.93, 0);
    this.posts = new THREE.InstancedMesh(
      postGeo,
      new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.9 }),
      CAP
    );
    this.flags = new THREE.InstancedMesh(
      flagGeo,
      new THREE.MeshStandardMaterial({
        roughness: 0.6,
        side: THREE.DoubleSide,
        emissive: 0x2a2a2a, // a little self-light so the colour still reads at night
      }),
      CAP
    );
    for (let i = 0; i < CAP; i++) {
      this.posts.setMatrixAt(i, WinPennants.HIDDEN);
      this.flags.setMatrixAt(i, WinPennants.HIDDEN);
      this.flags.setColorAt(i, new THREE.Color(0xffffff));
    }
    for (const mesh of [this.posts, this.flags]) {
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      scene.add(mesh);
    }
    this.posts.visible = this.flags.visible = false;
  }

  /** A block took `row`: its pennants replace whatever the row held. */
  setRow(row: number, height: number, rewards: readonly BlockWin[] | undefined): void {
    this.clearRow(row);
    const spots = pennantSpots(row, rewards);
    if (spots.length === 0) return;
    const slots: number[] = [];
    for (const spot of spots) {
      const slot = this.free.pop();
      if (slot === undefined) break;
      this.m.makeScale(spot.scale, spot.scale, spot.scale).setPosition(spot.x, 0, spot.z);
      this.posts.setMatrixAt(slot, this.m);
      // the flag streams away from the field, slightly turned to the camera
      this.m
        .makeRotationY(Math.PI * 0.85)
        .scale(new THREE.Vector3(spot.scale, spot.scale, spot.scale));
      this.m.setPosition(spot.x, 0, spot.z);
      this.flags.setMatrixAt(slot, this.m);
      this.flags.setColorAt(slot, spot.color);
      slots.push(slot);
    }
    this.byRow.set(row, { height, slots });
    this.flush();
  }

  /** A reorg: the rows of invalidated blocks lose their pennants. */
  clearAbove(forkHeight: number): void {
    for (const [row, entry] of [...this.byRow]) if (entry.height >= forkHeight) this.clearRow(row);
    this.flush();
  }

  /** Pennants standing now (for tests and the frame stats). */
  get count(): number {
    return CAP - this.free.length;
  }

  private clearRow(row: number): void {
    const entry = this.byRow.get(row);
    if (!entry) return;
    for (const slot of entry.slots) {
      this.posts.setMatrixAt(slot, WinPennants.HIDDEN);
      this.flags.setMatrixAt(slot, WinPennants.HIDDEN);
      this.free.push(slot);
    }
    this.byRow.delete(row);
  }

  private flush(): void {
    this.posts.instanceMatrix.needsUpdate = true;
    this.flags.instanceMatrix.needsUpdate = true;
    if (this.flags.instanceColor) this.flags.instanceColor.needsUpdate = true;
    this.posts.visible = this.flags.visible = this.count > 0;
  }
}
