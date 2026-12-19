import * as THREE from "three";
import { easeOutCubic } from "../shared/instanced.js";
import { mulberry32 } from "../shared/util.js";
import { FIELD, baleSpot } from "./layout.js";
import { baleGeometry } from "./props.js";
import { groundHeight } from "./terrain.js";

/** Most harvest bales standing at once; the oldest is carted off past this. */
export const BALE_CAP = 14;

const DROP_SECONDS = 0.55;
const CART_SECONDS = 0.7;

/**
 * Bale size for a harvested row: a handful of crops makes a small bale, a busy
 * block's row a big one (log scale, 0.7 → 1.2 by ~120 crops).
 */
export function baleScale(crops: number): number {
  const fill = Math.min(1, Math.log1p(Math.max(0, crops)) / Math.log1p(120));
  return 0.7 + 0.5 * fill;
}

interface Bale {
  scale: number;
  bornAt: number;
  /** when it started being carted off; `null` while it stands */
  goneAt: number | null;
}

/**
 * What the harvest leaves behind. When the field wraps and the tractor re-plows
 * a row, the crops that stood there (one block's spends) are cut as it passes
 * (`CropSystem.harvestRow`) and a round bale drops off the row's end, sized by
 * how many crops went into it. The last `BALE_CAP` harvested blocks stand as
 * bales along the field's two ends; older ones are carted off.
 *
 * One instanced mesh, one instance per field row (a row has at most one bale),
 * plus a blob shadow each. Matrices are rewritten only while a bale is
 * dropping or leaving.
 */
export class Bales {
  private readonly mesh: THREE.InstancedMesh;
  private readonly shadows: THREE.InstancedMesh;
  private readonly bales: Array<Bale | null> = Array.from({ length: FIELD.rows }, () => null);
  /** rows holding a standing bale, oldest first */
  private readonly standing: number[] = [];
  private readonly yaw: number[];
  private animating = false;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, shadowMap: THREE.Texture) {
    this.mesh = new THREE.InstancedMesh(
      baleGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }),
      FIELD.rows
    );
    this.shadows = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: shadowMap,
        color: 0x000000,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
      FIELD.rows
    );
    // a bale lies along the row's line, give or take: a little yaw each, fixed per row
    const rand = mulberry32(0x62616c65);
    this.yaw = Array.from({ length: FIELD.rows }, () => (rand() - 0.5) * 0.7);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < FIELD.rows; i++) {
      this.mesh.setMatrixAt(i, zero);
      this.shadows.setMatrixAt(i, zero);
    }
    for (const m of [this.mesh, this.shadows]) {
      m.frustumCulled = false; // the instances span both ends of the field
      m.raycast = () => {};
      scene.add(m);
    }
  }

  /**
   * A row's harvest is in: drop its bale (replacing any that still stood
   * there). `instant` skips the drop (reduced motion). Returns the row whose
   * bale is carted off to make room, or null.
   */
  drop(row: number, crops: number, t: number, instant = false): number | null {
    if (row < 0 || row >= FIELD.rows || crops <= 0) return null;
    const at = this.standing.indexOf(row);
    if (at >= 0) this.standing.splice(at, 1);
    this.bales[row] = {
      scale: baleScale(crops),
      bornAt: instant ? t - DROP_SECONDS : t,
      goneAt: null,
    };
    this.standing.push(row);
    let carted: number | null = null;
    if (this.standing.length > BALE_CAP) {
      carted = this.standing.shift()!;
      const old = this.bales[carted];
      if (old) old.goneAt = instant ? t - CART_SECONDS : t;
    }
    this.animating = true;
    return carted;
  }

  /** Rows with a standing bale, oldest first (for tests). */
  standingRows(): readonly number[] {
    return this.standing;
  }

  /** Displayed size of a row's bale at `t`: 0 when there is none. Pure given state. */
  sizeAt(row: number, t: number): number {
    const bale = this.bales[row];
    if (!bale) return 0;
    const drop = Math.min(1, Math.max(0, (t - bale.bornAt) / DROP_SECONDS));
    // lands a touch oversize and settles, like something with weight
    const landed = easeOutCubic(drop) * (1 + 0.12 * Math.sin(drop * Math.PI));
    const left =
      bale.goneAt === null ? 0 : Math.min(1, Math.max(0, (t - bale.goneAt) / CART_SECONDS));
    return bale.scale * landed * (1 - left);
  }

  update(t: number): void {
    if (!this.animating) return;
    let moving = false;
    for (let row = 0; row < FIELD.rows; row++) {
      const bale = this.bales[row];
      if (!bale) continue;
      const size = this.sizeAt(row, t);
      if (bale.goneAt !== null && t - bale.goneAt >= CART_SECONDS) this.bales[row] = null;
      else if (bale.goneAt !== null || t - bale.bornAt < DROP_SECONDS) moving = true;
      const { x, z } = baleSpot(row);
      const y = groundHeight(x, z);
      this.quat.setFromAxisAngle(this.up, this.yaw[row]);
      this.matrix.compose(this.position.set(x, y, z), this.quat, this.scale.setScalar(size));
      this.mesh.setMatrixAt(row, this.matrix);
      const shadow = 1.9 * size;
      this.matrix.compose(
        this.position.set(x - 0.2, y + 0.03, z + 0.2),
        this.quat.identity(),
        this.scale.set(shadow, 1, shadow)
      );
      this.shadows.setMatrixAt(row, this.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.animating = moving;
  }
}
