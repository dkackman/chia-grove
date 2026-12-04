import * as THREE from "three";
import type { XZ } from "../shared/util.js";
import { MINE } from "./palette.js";
import { spiralRadius } from "./layout.js";
import { WATER_LEVEL } from "./water.js";

const BEACON_CAP = 12;
const TORCH_CAP = 60;
const RIM_MARGIN = 1.5; // torches stand this far off the island's outer tiles
const BURST_N = 80;

export function torchGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.12, 0.6, 0.12);
  g.translate(0, 0.3, 0);
  return g;
}

interface Beacon {
  mesh: THREE.Mesh;
  bornAt: number;
  active: boolean;
}

export class Vfx {
  private readonly beacons: Beacon[];
  private nextBeacon = 0;
  private readonly torches: THREE.Mesh[];
  private readonly flames: THREE.Sprite[];
  private litCount = 0;
  private readonly burst: THREE.Points;
  private readonly burstVel: Float32Array;
  private burstStart = -1;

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

    // torches
    const torchGeo = torchGeometry();
    const torchMat = new THREE.MeshStandardMaterial({ color: 0x5a3d23, roughness: 0.9 });
    const flameMat = () =>
      new THREE.SpriteMaterial({
        color: MINE.torch,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
    this.torches = [];
    this.flames = [];
    for (let i = 0; i < TORCH_CAP; i++) {
      const torch = new THREE.Mesh(torchGeo, torchMat);
      torch.visible = false;
      scene.add(torch);
      const flame = new THREE.Sprite(flameMat());
      flame.scale.setScalar(0.9);
      scene.add(flame);
      this.torches.push(torch);
      this.flames.push(flame);
    }
    this.setRimRadius(spiralRadius(1));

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
  }

  /**
   * Stand the torch ring just off the island's current shore, in the shallows.
   * A fixed ring sat far out at sea on a young island and ended up buried
   * inside terrain once the spiral grew past it.
   */
  setRimRadius(islandRadius: number): void {
    const r = islandRadius + RIM_MARGIN;
    for (let i = 0; i < this.torches.length; i++) {
      const angle = (i / this.torches.length) * Math.PI * 2;
      this.torches[i].position.set(Math.cos(angle) * r, WATER_LEVEL, Math.sin(angle) * r);
      this.flames[i].position.copy(this.torches[i].position).setY(WATER_LEVEL + 0.7);
    }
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

  /** Mempool size → number of lit rim torches. */
  setMempool(size: number): void {
    this.litCount = Math.max(0, Math.min(TORCH_CAP, Math.round(size / 4)));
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
    const night = 1 - this.sky.daylight;
    for (let i = 0; i < TORCH_CAP; i++) {
      const lit = i < this.litCount;
      this.torches[i].visible = lit;
      const flicker = 0.7 + 0.3 * Math.sin(t * 6 + i);
      (this.flames[i].material as THREE.SpriteMaterial).opacity = lit ? night * flicker : 0;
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
