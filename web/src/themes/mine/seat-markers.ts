import * as THREE from "three";
import type { XZ } from "../shared/util.js";
import { cellLocal, chunkElevation, type Seat } from "./layout.js";

export interface MarkerSpec {
  /** seat key, so a lapped slot's stale marker is cleared with its other specials */
  id: string;
  color: THREE.Color;
  scale: number;
}

/**
 * Unlit instanced markers seated on block cells through the shared
 * `SpecialSeats`: winner gems and trade coins. A ring of `cap` slots (the
 * oldest is overwritten); cleared by height on a reorg and by seat id when the
 * spiral laps a slot.
 */
export class SeatMarkers {
  private readonly mesh: THREE.InstancedMesh;
  private readonly live = new Map<number, { id: string; height: number }>();
  private next = 0;
  private readonly m = new THREE.Matrix4();
  private static readonly HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

  /**
   * @param halfHeight the marker's half-height at scale 1, so it stands on its seat
   * @param q its orientation
   */
  constructor(
    scene: THREE.Scene,
    geometry: THREE.BufferGeometry,
    private readonly cap: number,
    private readonly halfHeight: number,
    private readonly q: THREE.Quaternion
  ) {
    // unlit so its colour holds through the night and the storm
    this.mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      cap
    );
    for (let i = 0; i < cap; i++) {
      this.mesh.setMatrixAt(i, SeatMarkers.HIDDEN);
      this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Seat one marker on `chunk` (a seat from the shared allocator). */
  place(spec: MarkerSpec, height: number, chunk: XZ, seat: Seat): void {
    const slot = this.next;
    this.next = (this.next + 1) % this.cap;
    const local = cellLocal({ col: seat.col, row: seat.row }, seat.layer);
    // stands on its seat's floor, as a CAT cube does (their base is the seat)
    const y = chunkElevation(chunk) + local.y + spec.scale * this.halfHeight;
    const s = new THREE.Vector3(spec.scale, spec.scale, spec.scale);
    this.m.compose(new THREE.Vector3(chunk.x + local.x, y, chunk.z + local.z), this.q, s);
    this.mesh.setMatrixAt(slot, this.m);
    this.mesh.setColorAt(slot, spec.color);
    this.live.set(slot, { id: spec.id, height });
    this.flush();
  }

  /** A reorg: markers from invalidated blocks go. */
  clearAbove(forkHeight: number): void {
    this.clearWhere((e) => e.height >= forkHeight);
  }

  /** The spiral lapped back onto a slot: its previous lap's markers go with its other specials. */
  clearIds(ids: ReadonlySet<string>): void {
    this.clearWhere((e) => ids.has(e.id));
  }

  get count(): number {
    return this.live.size;
  }

  private clearWhere(drop: (e: { id: string; height: number }) => boolean): void {
    for (const [slot, e] of [...this.live]) {
      if (!drop(e)) continue;
      this.mesh.setMatrixAt(slot, SeatMarkers.HIDDEN);
      this.live.delete(slot);
    }
    this.flush();
  }

  private flush(): void {
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.visible = this.live.size > 0;
  }
}
