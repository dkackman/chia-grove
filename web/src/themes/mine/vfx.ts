import * as THREE from "three";
import type { XZ } from "../shared/util.js";
import { MINE } from "./palette.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { cellKey, cellTiles, chunkPosition, slotLevel, torchRadius, type Cell } from "./layout.js";
import { WATER_LEVEL } from "./water.js";

const BEACON_CAP = 12;
const TORCH_CAP = 60;
const BURST_N = 80;
/** Re-place the torch ring only once the island has outgrown it by this much. */
const RING_STEP = 0.25;
const CURSOR_REST = 0.14; // build-cursor opacity between spends
const CURSOR_FLASH = 0.55; // extra opacity on an XCH spend, decaying
const CURSOR_DECAY = 3.5; // 1/s

/** A box with one flat vertex colour (the torch is drawn with `vertexColors`). */
function tintedBox(w: number, h: number, d: number, y: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, y, 0);
  const c = new THREE.Color(hex);
  const n = g.getAttribute("position").count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

/**
 * A rim torch: a stick with a pale ember head, standing on a small plank
 * float. By day the flame sprite is off, and a bare dark stick out on the
 * water read as debris — the head and float keep it a torch at any hour.
 */
export function torchGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    tintedBox(0.5, 0.1, 0.5, 0.03, 0x8a6a42), // float
    tintedBox(0.14, 0.62, 0.14, 0.39, 0x6b4a2b), // stick
    tintedBox(0.18, 0.16, 0.18, 0.78, 0xffd27a), // ember head
  ]);
}

/** Torch `i` of the rim ring at radius `r` (xz only). */
export function torchRingPosition(i: number, r: number): XZ {
  const angle = (i / TORCH_CAP) * Math.PI * 2;
  return { x: Math.cos(angle) * r, z: Math.sin(angle) * r };
}

/** Build-cursor brightness `age` seconds after the latest XCH spend pulse. */
export function cursorOpacity(age: number): number {
  return CURSOR_REST + CURSOR_FLASH * Math.exp(-Math.max(0, age) * CURSOR_DECAY);
}

/** Upper bound on a cell's tile count (cells reach at most 4 tiles from center). */
const CURSOR_MAX_TILES = 81;

/**
 * Build-cursor geometry for a cell, in the cell's local frame (y = 0): `line`
 * is the cell's outline as segment endpoints — one segment per tile edge with
 * no cell tile beyond it — and `fill` is two triangles per tile.
 */
export function cursorGeometry(tiles: ReadonlyArray<Cell>): { line: number[]; fill: number[] } {
  const inCell = new Set(tiles.map(cellKey));
  const line: number[] = [];
  const fill: number[] = [];
  for (const { col, row } of tiles) {
    const x0 = col - 0.5;
    const x1 = col + 0.5;
    const z0 = row - 0.5;
    const z1 = row + 0.5;
    fill.push(x0, 0, z0, x0, 0, z1, x1, 0, z0, x1, 0, z0, x0, 0, z1, x1, 0, z1);
    if (!inCell.has(cellKey({ col: col - 1, row }))) line.push(x0, 0, z0, x0, 0, z1);
    if (!inCell.has(cellKey({ col: col + 1, row }))) line.push(x1, 0, z0, x1, 0, z1);
    if (!inCell.has(cellKey({ col, row: row - 1 }))) line.push(x0, 0, z0, x1, 0, z0);
    if (!inCell.has(cellKey({ col, row: row + 1 }))) line.push(x0, 0, z1, x1, 0, z1);
  }
  return { line, fill };
}

interface Beacon {
  mesh: THREE.Mesh;
  bornAt: number;
  active: boolean;
}

export class Vfx {
  private readonly beacons: Beacon[];
  private nextBeacon = 0;
  /** all 60 rim torches in one draw; `count` = lit torches */
  readonly torches: THREE.InstancedMesh;
  private readonly flames: THREE.Sprite[];
  private litCount = 0;
  private ringRadius = -1;
  private readonly burst: THREE.Points;
  private readonly burstVel: Float32Array;
  private burstStart = -1;
  // build cursor: the outline + faint fill of the cell being built, flashing on
  // each XCH spend so lapped (already green) cells still respond
  private readonly cursor = new THREE.Group();
  private readonly cursorLine: THREE.LineSegments;
  private readonly cursorFill: THREE.Mesh;
  private readonly cursorMats: THREE.Material[] = [];
  private pulseAt = -Infinity;
  // a deep-linked block's beacon: wider and gold, apart from the mint beacons
  private readonly focusBeam: THREE.Mesh;

  constructor(
    scene: THREE.Scene,
    private readonly sky: { daylight: number }
  ) {
    // beacons
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.18, 60, 8, 1, true);
    beamGeo.translate(0, 30, 0);
    this.beacons = Array.from({ length: BEACON_CAP }, () => {
      const mesh = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({
          color: MINE.beacon,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          fog: false,
        })
      );
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, bornAt: 0, active: false };
    });

    const focusGeo = new THREE.CylinderGeometry(0.42, 0.42, 60, 12, 1, true);
    focusGeo.translate(0, 30, 0);
    this.focusBeam = new THREE.Mesh(
      focusGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd34d,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.focusBeam.visible = false;
    scene.add(this.focusBeam);

    // torches (one InstancedMesh) + flame sprites, placed by setIslandRadius
    this.torches = new THREE.InstancedMesh(
      torchGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      TORCH_CAP
    );
    this.torches.count = 0;
    this.torches.frustumCulled = false; // ring spans the scene; bounds would go stale
    scene.add(this.torches);
    const flameMat = () =>
      new THREE.SpriteMaterial({
        color: MINE.torch,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
    this.flames = [];
    for (let i = 0; i < TORCH_CAP; i++) {
      const flame = new THREE.Sprite(flameMat());
      flame.scale.setScalar(0.42); // a small square pixel flame on the torch head
      flame.visible = false;
      scene.add(flame);
      this.flames.push(flame);
    }
    this.setIslandRadius(torchRadius(1));

    // creeper burst (reorg)
    const pos = new Float32Array(BURST_N * 3);
    this.burstVel = new Float32Array(BURST_N * 3);
    const dir = new THREE.Vector3();
    for (let i = 0; i < BURST_N; i++) {
      dir.randomDirection();
      this.burstVel[i * 3] = dir.x * 6;
      this.burstVel[i * 3 + 1] = Math.abs(dir.y) * 6 + 2;
      this.burstVel[i * 3 + 2] = dir.z * 6;
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.burst = new THREE.Points(
      bg,
      new THREE.PointsMaterial({
        color: 0x5bbb5b,
        size: 0.5,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    this.burst.visible = false;
    scene.add(this.burst);

    // build cursor: geometry is rewritten per cell by setCursor (buffers sized
    // for the largest cell, so no allocation after construction)
    const outline = new THREE.BufferGeometry();
    outline.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(CURSOR_MAX_TILES * 4 * 2 * 3), 3)
    );
    outline.setDrawRange(0, 0);
    const lineMat = new THREE.LineBasicMaterial({
      color: MINE.beacon,
      transparent: true,
      opacity: CURSOR_REST,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const fillGeo = new THREE.BufferGeometry();
    fillGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(CURSOR_MAX_TILES * 6 * 3), 3)
    );
    fillGeo.setDrawRange(0, 0);
    const fillMat = new THREE.MeshBasicMaterial({
      color: MINE.beacon,
      transparent: true,
      opacity: CURSOR_REST * 0.4,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.cursorLine = new THREE.LineSegments(outline, lineMat);
    this.cursorFill = new THREE.Mesh(fillGeo, fillMat);
    // the buffers are rewritten in place; skip per-change bounds recomputation
    this.cursorLine.frustumCulled = false;
    this.cursorFill.frustumCulled = false;
    this.cursorMats.push(lineMat, fillMat);
    this.cursor.add(this.cursorLine, this.cursorFill);
    this.cursor.visible = false;
    scene.add(this.cursor);
  }

  /** Mint flag → fire a beacon beam from the block's chunk. */
  beacon(chunk: XZ, t: number): void {
    const b = this.beacons[this.nextBeacon];
    this.nextBeacon = (this.nextBeacon + 1) % BEACON_CAP;
    b.mesh.position.set(chunk.x, 0, chunk.z);
    b.mesh.visible = true;
    b.active = true;
    b.bornAt = t;
  }

  /** Stand the deep-link beacon on a block's chunk; `setFocusLevel` drives it. */
  focusBeacon(chunk: XZ): void {
    this.focusBeam.position.set(chunk.x, 0, chunk.z);
  }

  /** Deep-link beacon strength 0..1 (the shared FocusTimer level). */
  setFocusLevel(level: number): void {
    this.focusBeam.visible = level > 0;
    (this.focusBeam.material as THREE.MeshBasicMaterial).opacity = 0.8 * level;
  }

  /** Mempool size → number of lit rim torches. */
  setMempool(size: number): void {
    this.litCount = Math.max(0, Math.min(TORCH_CAP, Math.round(size / 4)));
    this.torches.count = this.litCount;
  }

  /**
   * Ring the torches just outside the island's current edge (see
   * `torchRadius`), so a young island doesn't leave them out in the fog and a
   * mature one doesn't bury them.
   */
  setIslandRadius(r: number): void {
    if (Math.abs(r - this.ringRadius) < RING_STEP) return;
    this.ringRadius = r;
    const m = new THREE.Matrix4();
    for (let i = 0; i < TORCH_CAP; i++) {
      const p = torchRingPosition(i, r);
      this.torches.setMatrixAt(i, m.makeTranslation(p.x, WATER_LEVEL, p.z));
      this.flames[i].position.set(p.x, WATER_LEVEL + 0.92, p.z);
    }
    this.torches.instanceMatrix.needsUpdate = true;
  }

  /** Current torch ring radius (for tests / debugging). */
  get torchRingRadius(): number {
    return this.ringRadius;
  }

  /** Move the build cursor onto the cell of the block slot being built. */
  setCursor(index: number): void {
    const { line, fill } = cursorGeometry(cellTiles(index));
    const linePos = this.cursorLine.geometry.getAttribute("position") as THREE.BufferAttribute;
    (linePos.array as Float32Array).set(line);
    linePos.needsUpdate = true;
    this.cursorLine.geometry.setDrawRange(0, line.length / 3);
    const fillPos = this.cursorFill.geometry.getAttribute("position") as THREE.BufferAttribute;
    (fillPos.array as Float32Array).set(fill);
    fillPos.needsUpdate = true;
    this.cursorFill.geometry.setDrawRange(0, fill.length / 3);
    const chunk = chunkPosition(index);
    this.cursor.position.set(chunk.x, slotLevel(index) + 1.03, chunk.z);
    this.cursor.visible = true;
  }

  /** XCH spend → flash the build cursor. */
  pulse(t: number): void {
    this.pulseAt = t;
  }

  /** Reorg → a creeper detonation at the affected chunk. */
  creeper(at: XZ, t: number): void {
    const p = this.burst.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, at.x, 1, at.z);
    p.needsUpdate = true;
    this.burst.visible = true;
    this.burstStart = t;
  }

  update(dt: number, t: number): void {
    for (const b of this.beacons) {
      if (!b.active) continue;
      const age = t - b.bornAt;
      const op = Math.max(0, 0.7 - age * 0.25);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = op;
      if (op <= 0) {
        b.active = false;
        b.mesh.visible = false;
      }
    }
    // flames come up through dusk rather than hanging as pale squares all day
    const night = THREE.MathUtils.smoothstep(1 - this.sky.daylight, 0.35, 0.85);
    for (let i = 0; i < TORCH_CAP; i++) {
      const lit = i < this.litCount;
      const flame = this.flames[i];
      // an opacity-0 sprite still costs a draw call — hide it outright
      flame.visible = lit && night > 0;
      if (!flame.visible) continue;
      const flicker = 0.7 + 0.3 * Math.sin(t * 6 + i);
      (flame.material as THREE.SpriteMaterial).opacity = night * flicker;
    }
    if (this.cursor.visible) {
      const op = cursorOpacity(t - this.pulseAt);
      (this.cursorMats[0] as THREE.LineBasicMaterial).opacity = op;
      (this.cursorMats[1] as THREE.MeshBasicMaterial).opacity = op * 0.4;
    }
    if (this.burstStart >= 0) {
      const age = t - this.burstStart;
      const p = this.burst.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        p.setXYZ(
          i,
          p.getX(i) + this.burstVel[i * 3] * dt,
          Math.max(0, p.getY(i) + (this.burstVel[i * 3 + 1] - age * 9) * dt),
          p.getZ(i) + this.burstVel[i * 3 + 2] * dt
        );
      }
      p.needsUpdate = true;
      (this.burst.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - age / 0.8);
      if (age > 0.8) {
        this.burst.visible = false;
        this.burstStart = -1;
      }
    }
  }
}
