import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { SproutEvent } from "@grove/shared";
import { InstancedKind, type Pose } from "../shared/instanced.js";
import { mulberry32 } from "../shared/util.js";
import { catColor } from "../shared/cat-color.js";
import { TRADE_HUE, tradeHue } from "../shared/trades.js";
import { catWidth, xchHeight } from "../shared/scales.js";
import { plantPosition } from "./layout.js";
import { FARM } from "./palette.js";
import type { Tractor } from "./tractor.js";

/** Every wheat part goes through here: mergeGeometries needs all inputs
 * non-indexed (or all indexed), and the polyhedron kernels are non-indexed. */
function flat(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

/**
 * A flat sliver standing up +y from the origin: one triangle, `width` across
 * its base, tapering to a point. Used for the awns and the leaf, which are
 * a pixel or two wide at the camera's distance — a tube there costs six
 * triangles for nothing. Drawn by the double-sided wheat material, so it
 * shows from behind too. Carries normal and uv so it merges with the rest.
 */
function sliver(length: number, width: number): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-width / 2, 0, 0, width / 2, 0, 0, 0, length, 0], 3)
  );
  geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * A wheat ear built at the origin, growing up +y: two opposite rows of plump
 * kernels (spikelets) alternating up a short rachis, each tipped with a long
 * thin awn — the bearded look that reads as wheat rather than a cone.
 */
function wheatEar(length: number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = 7;
  const step = length / tiers;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    // fullest just below the middle, tapering to a point at the tip
    const size = 0.75 + 0.35 * Math.sin(Math.PI * (0.15 + t * 0.7)) - t * 0.2;
    const y = i * step;
    const facing = (i % 2) * (Math.PI / 2); // each tier turns a quarter, like a real spike
    for (const side of [-1, 1]) {
      const kernel = new THREE.OctahedronGeometry(1, 0);
      kernel.scale(0.032 * size, 0.06 * size, 0.026 * size);
      kernel.rotateZ(-side * 0.38); // kernels lean outward and up
      kernel.translate(side * 0.03 * size, y + 0.03, 0);
      kernel.rotateY(facing);
      parts.push(flat(kernel));

      const awnLength = 0.16 + t * 0.06;
      const awn = sliver(awnLength, 0.012);
      awn.rotateZ(-side * (0.22 - t * 0.12)); // the beard fans out, tighter near the tip
      awn.translate(side * 0.05 * size, y + 0.07, 0);
      awn.rotateY(facing);
      parts.push(flat(awn));
    }
  }
  // a single terminal kernel and awn closing the ear
  const tip = new THREE.OctahedronGeometry(1, 0);
  tip.scale(0.022, 0.05, 0.02);
  tip.translate(0, length + 0.03, 0);
  parts.push(flat(tip));
  const tipAwn = sliver(0.2, 0.01);
  tipAwn.translate(0, length + 0.07, 0);
  parts.push(flat(tipAwn));
  return parts;
}

/**
 * The low-detail ear the quality governor falls back to (`simpleGeometry`): one
 * stretched octahedron for the grain and two slivers for the beard — 10
 * triangles instead of ~120, the same silhouette from across the field.
 */
function simpleEar(length: number): THREE.BufferGeometry[] {
  const grain = new THREE.OctahedronGeometry(1, 0);
  grain.scale(0.08, length * 0.55, 0.065);
  grain.translate(0, length * 0.5, 0);
  const beard = [-1, 1].map((side) => {
    const awn = sliver(length * 0.85, 0.08);
    awn.rotateZ(-side * 0.18);
    awn.translate(side * 0.03, length * 0.5, 0);
    return awn;
  });
  return [grain, ...beard];
}

/** One wheat stem: slender culm, a single leaf blade, and a bearded ear nodding by `droop`.
 *  `simple` swaps the ear for `simpleEar`, leaving the stem and leaf as they are. */
function wheatStem(
  height: number,
  droop: number,
  leafSide: number,
  simple = false
): THREE.BufferGeometry {
  // open-ended: the bottom cap is in the soil and the top one inside the ear
  const stalk = new THREE.CylinderGeometry(0.014, 0.024, height, 4, 1, true);
  stalk.translate(0, height / 2, 0);

  // a narrow leaf peeling off the stalk a third of the way up
  const leaf = sliver(0.42, 0.07);
  leaf.rotateZ(leafSide * 0.75);
  leaf.translate(0, height * 0.35, 0);

  const ear = (simple ? simpleEar(0.34) : wheatEar(0.34)).map((part) => {
    part.rotateZ(droop);
    part.translate(0, height, 0);
    return part;
  });
  return mergeGeometries([flat(stalk), flat(leaf), ...ear]);
}

/** The three wheat variants. `simple` builds the same three shapes — same
 *  stems, leans and droop, so a swap moves nothing — with the low-detail ear. */
export function wheatGeometries(simple = false): THREE.BufferGeometry[] {
  const single = wheatStem(1, 0.12, 1, simple);

  const left = wheatStem(0.8, 0.22, -1, simple);
  left.rotateY(0.9);
  left.rotateZ(0.26);
  const right = wheatStem(0.9, -0.18, 1, simple);
  right.rotateY(-0.7);
  right.rotateZ(-0.22);
  const cluster = mergeGeometries([wheatStem(1, 0.08, -1, simple), left, right]);

  const bent = wheatStem(0.95, 0.4, -1, simple);
  bent.rotateZ(0.1);

  return [single, cluster, bent];
}

export function gourdGeometries(): THREE.BufferGeometry[] {
  // pumpkin: squashed sphere with a stub stem
  const pumpkinBody = new THREE.SphereGeometry(0.26, 10, 8);
  pumpkinBody.scale(1, 0.72, 1);
  pumpkinBody.translate(0, 0.19, 0);
  const stem = new THREE.CylinderGeometry(0.03, 0.045, 0.14, 5);
  stem.translate(0, 0.42, 0);
  const pumpkin = mergeGeometries([pumpkinBody, stem]);

  // cabbage: low round head
  const cabbage = new THREE.SphereGeometry(0.22, 10, 8);
  cabbage.scale(1, 0.85, 1);
  cabbage.translate(0, 0.19, 0);

  // tall squash
  const squashBody = new THREE.CylinderGeometry(0.12, 0.17, 0.4, 8);
  squashBody.translate(0, 0.2, 0);
  const squashTop = new THREE.SphereGeometry(0.12, 8, 6);
  squashTop.translate(0, 0.4, 0);
  const squash = mergeGeometries([squashBody, squashTop]);

  return [pumpkin, cabbage, squash];
}

function sunflower(height: number, headRadius: number): THREE.BufferGeometry {
  const stalk = new THREE.CylinderGeometry(0.03, 0.05, height, 5);
  stalk.translate(0, height / 2, 0);
  const core = new THREE.CylinderGeometry(headRadius * 0.55, headRadius * 0.55, 0.06, 10);
  core.rotateX(0.45); // tip the face toward the camera side of the field
  core.translate(0, height + 0.02, 0.04);
  const petals = new THREE.TorusGeometry(headRadius * 0.78, headRadius * 0.3, 6, 12);
  petals.rotateX(Math.PI / 2 + 0.45); // same facing as the core disc
  petals.translate(0, height + 0.02, 0.04);
  return mergeGeometries([stalk, core, petals]);
}

export function sunflowerGeometries(): THREE.BufferGeometry[] {
  return [sunflower(0.9, 0.16), sunflower(1.1, 0.13), sunflower(0.7, 0.19)];
}

function scarecrow(armTilt: number, hat: boolean): THREE.BufferGeometry {
  const post = new THREE.CylinderGeometry(0.035, 0.05, 1.05, 5);
  post.translate(0, 0.525, 0);
  const arms = new THREE.BoxGeometry(0.78, 0.055, 0.055);
  arms.rotateZ(armTilt);
  arms.translate(0, 0.78, 0);
  const head = new THREE.SphereGeometry(0.11, 8, 6);
  head.translate(0, 1.0, 0);
  const parts = [post, arms, head];
  if (hat) {
    const cone = new THREE.ConeGeometry(0.14, 0.18, 6);
    cone.translate(0, 1.14, 0);
    parts.push(cone);
  }
  return mergeGeometries(parts);
}

export function scarecrowGeometries(): THREE.BufferGeometry[] {
  return [scarecrow(0, true), scarecrow(0.12, false), scarecrow(-0.08, true)];
}

const CAPS = { wheat: 1600, gourd: 600, sunflower: 80, scarecrow: 160 } as const;
const VARIANTS = 3;

interface PendingCrop {
  kinds: InstancedKind[];
  variant: number;
  event: SproutEvent;
  x: number;
  z: number;
  row: number;
  pose: Pose;
  /** sunflower only: glow opacity once planted (mint shines brighter) */
  glowOpacity?: number;
}

export class CropSystem {
  private readonly wheat: InstancedKind[];
  /** The full-detail wheat geometries, kept so a quality recovery can swap back. */
  private readonly wheatDetailed: THREE.BufferGeometry[];
  /** The low-detail stand-ins, built the first time the governor asks for them. */
  private wheatSimple: THREE.BufferGeometry[] | null = null;
  private readonly gourd: InstancedKind[];
  private readonly sunflower: InstancedKind[];
  private readonly scarecrow: InstancedKind[];
  private readonly sunflowerGlows: THREE.Sprite[][];
  private pending: PendingCrop[] = [];
  private wiltUntil = 0;
  /** planted crops dipping in the current wilt */
  private wilting: Array<{ kind: InstancedKind; index: number }> = [];
  /** which field row each planted crop stands in (keyed by its event) */
  private readonly rowOf = new WeakMap<SproutEvent, number>();
  /** standing crops waiting for the tractor to cut them (see `harvestRow`) */
  private reaping: Array<{ event: SproutEvent; row: number; x: number }> = [];
  /** crops cut so far from each row being harvested, and how many are left */
  private readonly harvests = new Map<number, { cut: number; left: number }>();
  /**
   * Called once a harvested row's last crop has been cut, with how many crops
   * came off it (never for a row that had none standing).
   */
  onHarvest: (row: number, crops: number) => void = () => {};
  private readonly matrix = new THREE.Matrix4();
  private readonly dipMatrix = new THREE.Matrix4();

  constructor(scene: THREE.Scene, glowMap: THREE.Texture) {
    const wheatMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff, // tinted per instance (golden shade variation)
      emissive: FARM.wheatEmissive,
      roughness: 0.8,
      // the awns and leaf are single-triangle slivers (see `sliver`)
      side: THREE.DoubleSide,
    });
    this.wheatDetailed = wheatGeometries();
    this.wheat = this.wheatDetailed.map(
      (geometry) => new InstancedKind(scene, geometry, wheatMaterial, CAPS.wheat, 0.07)
    );

    const gourdMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff, // tinted per instance from assetId
      emissive: 0x141008,
      roughness: 0.55,
    });
    this.gourd = gourdGeometries().map(
      // gourds and scarecrows sit still: swayAmp 0 also lets InstancedKind skip
      // re-uploading their matrices once they have grown
      (geometry) => new InstancedKind(scene, geometry, gourdMaterial, CAPS.gourd, 0)
    );

    const sunflowerMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x33260a,
      roughness: 0.5,
    });
    this.sunflower = sunflowerGeometries().map(
      (geometry) => new InstancedKind(scene, geometry, sunflowerMaterial, CAPS.sunflower, 0.035)
    );

    const scarecrowMaterial = new THREE.MeshStandardMaterial({
      color: FARM.scarecrow,
      roughness: 0.9,
    });
    this.scarecrow = scarecrowGeometries().map(
      (geometry) => new InstancedKind(scene, geometry, scarecrowMaterial, CAPS.scarecrow, 0)
    );

    this.sunflowerGlows = this.sunflower.map(() =>
      Array.from({ length: CAPS.sunflower }, () => {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowMap,
            color: FARM.sunflowerPetal,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        // hidden until its sunflower is planted: an opacity-0 sprite still costs a draw
        sprite.visible = false;
        scene.add(sprite);
        return sprite;
      })
    );
  }

  private allKinds(): InstancedKind[] {
    return [...this.wheat, ...this.gourd, ...this.sunflower, ...this.scarecrow];
  }

  /** Queue a crop; it sprouts when the tractor has plowed past its spot. */
  plant(event: SproutEvent, row: number, indexInRow: number): void {
    const { x, z } = plantPosition(row, indexInRow, event.coinId);
    // separate hash slice from plantPosition's so pose doesn't correlate with position
    const rand = mulberry32(parseInt(event.coinId.slice(8, 16), 16));
    const variant = Math.floor(rand() * VARIANTS);
    const pose: Pose = {
      height: 1,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.14,
      tiltZ: (rand() - 0.5) * 0.14,
      swayPhase: rand() * Math.PI * 2,
    };
    // pose.color must be a fresh Color per crop: pending crops outlive this call
    let kinds: InstancedKind[] = this.wheat;
    let glowOpacity: number | undefined;
    switch (event.kind) {
      case "xch":
        {
          const h = 0.12 + rand() * 0.03;
          const s = 0.55 + rand() * 0.2;
          const l = 0.45 + rand() * 0.12;
          // a traded stalk is a saturated coral, so it reads against the gold field
          pose.color = event.trade
            ? new THREE.Color().setHSL(TRADE_HUE, 0.9, 0.55)
            : new THREE.Color().setHSL(h, s, l);
        }
        pose.height = xchHeight(event.amount) * (0.85 + rand() * 0.3);
        kinds = this.wheat;
        break;
      case "cat": {
        const { h } = catColor(event.assetId ?? "0".repeat(64));
        pose.color = new THREE.Color().setHSL(
          tradeHue(event, h),
          0.6 + rand() * 0.2,
          0.48 + rand() * 0.12
        );
        pose.height = 0.9 + rand() * 0.3;
        pose.width = catWidth(event.amount);
        kinds = this.gourd;
        break;
      }
      case "nft":
        pose.color = new THREE.Color().setHSL(0.13 + rand() * 0.03, 0.85, 0.6 + rand() * 0.1);
        pose.height = (event.mint ? 1.4 : 1) * (0.9 + rand() * 0.25);
        kinds = this.sunflower;
        // a gentle warm bloom, not a beacon: a glowing sunflower in full
        // daylight reads as on-fire, so keep it subtle (mint still pops)
        glowOpacity = event.mint ? 0.22 : 0.12;
        break;
      case "did":
        pose.height = 0.95 + rand() * 0.2;
        kinds = this.scarecrow;
        break;
    }
    this.pending.push({ kinds, variant, event, x, z, row, pose, glowOpacity });
  }

  /**
   * Swap every wheat variant between full detail and the low-detail stand-in,
   * in place: the instanced meshes keep their matrices, colours and slots, so
   * nothing planted moves or flickers. Driven by the render loop's quality
   * governor (`simpleGeometry`). Both sets stay alive for swapping back.
   */
  setSimpleGeometry(simple: boolean): void {
    if (simple) this.wheatSimple ??= wheatGeometries(true);
    const geometries = simple ? this.wheatSimple! : this.wheatDetailed;
    this.wheat.forEach((kind, i) => {
      kind.mesh.geometry = geometries[i];
    });
  }

  /** Whether the wheat is currently drawn with the low-detail stand-in. */
  get simpleGeometry(): boolean {
    return this.wheatSimple !== null && this.wheat[0].mesh.geometry === this.wheatSimple[0];
  }

  pendingCount(): number {
    return this.pending.length;
  }

  private release(tractor: Tractor, t: number): void {
    if (this.pending.length === 0) return;
    const keep: PendingCrop[] = [];
    for (const crop of this.pending) {
      if (!tractor.hasPassed(crop.row, crop.x, t)) {
        keep.push(crop);
        continue;
      }
      const index = crop.kinds[crop.variant].plant(crop.event, crop.x, crop.z, t, crop.pose);
      this.rowOf.set(crop.event, crop.row);
      if (crop.glowOpacity !== undefined) {
        const glow = this.sunflowerGlows[crop.variant][index];
        glow.visible = true;
        glow.position.set(crop.x, 0.95 * crop.pose.height, crop.z);
        glow.material.opacity = crop.glowOpacity;
        glow.scale.setScalar(crop.glowOpacity > 0.18 ? 1.7 : 1.15);
      }
    }
    this.pending = keep;
  }

  /** Crows make the field flinch: the crops on `rows` (the recent rows the
   *  flock sweeps) dip for a couple of seconds. */
  wilt(t: number, rows: readonly number[]): void {
    this.wiltUntil = t + 2;
    const band = new Set(rows);
    this.wilting = [];
    for (const kind of this.allKinds()) {
      for (let index = 0; index < kind.mesh.count; index++) {
        const meta = kind.metaAt(index);
        const row = meta ? this.rowOf.get(meta) : undefined;
        if (row !== undefined && band.has(row)) this.wilting.push({ kind, index });
      }
    }
  }

  /** Number of planted crops in the current wilt (for tests). */
  wiltingCount(): number {
    return this.wilting.length;
  }

  /** Reorg: remove crops (planted or still queued) from blocks at or above the fork. */
  clearAbove(forkHeight: number): void {
    this.pending = this.pending.filter((crop) => crop.event.height < forkHeight);
    // an orphaned block's crops are not harvest: they leave no bale
    for (const crop of this.reaping) {
      if (crop.event.height < forkHeight) continue;
      const harvest = this.harvests.get(crop.row);
      if (harvest && --harvest.left === 0) {
        this.harvests.delete(crop.row);
        if (harvest.cut > 0) this.onHarvest(crop.row, harvest.cut);
      }
    }
    this.reaping = this.reaping.filter((crop) => crop.event.height < forkHeight);
    for (const kind of this.allKinds()) kind.clearWhere((meta) => meta.height >= forkHeight);
    this.hideOrphanGlows();
  }

  /**
   * The tractor is about to re-plow `row` (the field wrapped, or a reorg
   * rewound onto it): harvest whatever still stands there. Each crop is cut as
   * the plow reaches it (`reap`, driven from `update`), so the old block's row
   * falls ahead of the new block's crops sprouting behind the tractor; when
   * the last one is cut, `onHarvest` reports the row. Crops of the old block
   * that never sprouted are simply dropped. Call before `Tractor.startRow`.
   */
  harvestRow(row: number): void {
    this.pending = this.pending.filter((crop) => crop.row !== row);
    // a row re-plowed again before its last harvest finished: start over
    this.reaping = this.reaping.filter((crop) => crop.row !== row);
    let standing = 0;
    for (const kind of this.allKinds()) {
      for (let index = 0; index < kind.mesh.count; index++) {
        const event = kind.metaAt(index);
        if (!event || this.rowOf.get(event) !== row) continue;
        this.reaping.push({ event, row, x: kind.slots[index].x });
        standing++;
      }
    }
    if (standing > 0) this.harvests.set(row, { cut: 0, left: standing });
    else this.harvests.delete(row);
  }

  /** Standing crops still waiting to be cut (for tests). */
  reapingCount(): number {
    return this.reaping.length;
  }

  /** Cut every crop awaiting harvest that the plow has reached. */
  private reap(tractor: Tractor, t: number): void {
    if (this.reaping.length === 0) return;
    const cut = new Set<SproutEvent>();
    const keep: typeof this.reaping = [];
    const done: Array<[number, number]> = [];
    for (const crop of this.reaping) {
      if (!tractor.hasPassed(crop.row, crop.x, t)) {
        keep.push(crop);
        continue;
      }
      cut.add(crop.event);
      const harvest = this.harvests.get(crop.row);
      if (!harvest) continue;
      harvest.cut++;
      if (--harvest.left === 0) {
        this.harvests.delete(crop.row);
        done.push([crop.row, harvest.cut]);
      }
    }
    if (cut.size === 0) return;
    this.reaping = keep;
    // (a slot the ring has since recycled holds a different event and is left alone)
    for (const kind of this.allKinds()) kind.clearWhere((meta) => cut.has(meta));
    this.hideOrphanGlows();
    for (const [row, crops] of done) this.onHarvest(row, crops);
  }

  private hideOrphanGlows(): void {
    this.sunflower.forEach((kind, variant) => {
      for (const [index, glow] of this.sunflowerGlows[variant].entries()) {
        if (!kind.metaAt(index)) {
          glow.material.opacity = 0;
          glow.visible = false;
        }
      }
    });
  }

  update(t: number, dt: number, tractor: Tractor): void {
    this.reap(tractor, t);
    this.release(tractor, t);
    const remaining = Math.max(0, this.wiltUntil - t);
    const dip =
      remaining > 0 ? 1 - 0.22 * Math.min(1, remaining / 2) * Math.abs(Math.sin(remaining * 5)) : 1;
    // While wilting, force a full recompose (a gust factor a hair under 1 —
    // invisible — makes InstancedKind rewrite every live slot this frame, and
    // the frame after the wilt ends restores them), then squash only the
    // wilting crops toward their base.
    const wilting = remaining > 0 && this.wilting.length > 0;
    for (const kind of this.allKinds()) kind.update(t, wilting ? 1 - 1e-6 : 1);
    if (wilting) {
      this.dipMatrix.makeScale(1, dip, 1);
      for (const { kind, index } of this.wilting) {
        if (!kind.metaAt(index)) continue;
        kind.mesh.getMatrixAt(index, this.matrix);
        kind.mesh.setMatrixAt(index, this.matrix.multiply(this.dipMatrix));
      }
    } else if (remaining === 0) {
      this.wilting = [];
    }
    for (const glows of this.sunflowerGlows) {
      for (const glow of glows) {
        if (glow.material.opacity > 0.12) {
          glow.material.opacity = Math.max(0.12, glow.material.opacity - dt * 0.12);
        }
      }
    }
  }

  pickables(): THREE.Object3D[] {
    return this.allKinds().map((kind) => kind.mesh);
  }

  metaFor(object: THREE.Object3D, instanceId: number | undefined): SproutEvent | null {
    const kind = this.allKinds().find((k) => k.mesh === object);
    return kind ? kind.metaAt(instanceId ?? -1) : null;
  }

  private hovered: { kind: InstancedKind; index: number } | null = null;

  setHovered(object: THREE.Object3D | null, instanceId: number | undefined): void {
    if (this.hovered) {
      this.hovered.kind.setHighlight(this.hovered.index, false);
      this.hovered = null;
    }
    if (!object || instanceId === undefined) return;
    const kind = this.allKinds().find((k) => k.mesh === object);
    if (kind) {
      kind.setHighlight(instanceId, true);
      this.hovered = { kind, index: instanceId };
    }
  }
}
