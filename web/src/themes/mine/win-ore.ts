import * as THREE from "three";
import type { BlockWin } from "@grove/shared";
import type { XZ } from "../shared/util.js";
import { isSolo, winColor } from "../shared/winners.js";
import { MAX_BLOCK_SLOTS, cellLocal, chunkElevation, type Seat } from "./layout.js";

/** Ore blocks a block shows at most (a long run of non-transaction blocks). */
export const ORE_PER_BLOCK = 4;
const CAP = MAX_BLOCK_SLOTS * ORE_PER_BLOCK; // a full spiral, every block at its most wins

export interface OreSpec {
  /** seat key, so a lapped slot's stale ore is cleared with its other specials */
  id: string;
  color: THREE.Color;
  scale: number;
}

/**
 * A block's wins as ore: the block's own win first (it takes the cell's centre
 * seat), earlier wins after, in the farm's colour; a solo win is gold and
 * larger. Pure.
 */
export function oreFor(height: number, rewards: readonly BlockWin[] | undefined): OreSpec[] {
  const wins = (rewards ?? []).slice(-ORE_PER_BLOCK).reverse();
  return wins.map((w) => ({
    id: `win:${height}:${w.height}`,
    color: winColor(w),
    scale: isSolo(w) ? 0.78 : 0.56,
  }));
}

/** Who won each block, as a glowing gem seated on its cell. */
export class WinOre {
  private readonly mesh: THREE.InstancedMesh;
  private readonly live = new Map<number, { id: string; height: number }>();
  private next = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI / 4
  );
  private static readonly HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    // a glowing gem, not another cube: it reads apart from the CAT blocks, and
    // unlit so its colour holds through the night and the storm
    this.mesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.62),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      CAP
    );
    for (let i = 0; i < CAP; i++) {
      this.mesh.setMatrixAt(i, WinOre.HIDDEN);
      this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Seat one ore block on `chunk` (a seat from the shared allocator). */
  place(spec: OreSpec, height: number, chunk: XZ, seat: Seat): void {
    const slot = this.next;
    this.next = (this.next + 1) % CAP;
    const local = cellLocal({ col: seat.col, row: seat.row }, seat.layer);
    // stands on its seat's floor, as a CAT cube does (their base is the seat)
    const y = chunkElevation(chunk) + local.y + spec.scale / 2;
    const s = new THREE.Vector3(spec.scale, spec.scale, spec.scale);
    this.m.compose(new THREE.Vector3(chunk.x + local.x, y, chunk.z + local.z), this.q, s);
    this.mesh.setMatrixAt(slot, this.m);
    this.mesh.setColorAt(slot, spec.color);
    this.live.set(slot, { id: spec.id, height });
    this.flush();
  }

  /** A reorg: ore from invalidated blocks goes. */
  clearAbove(forkHeight: number): void {
    this.clearWhere((e) => e.height >= forkHeight);
  }

  /** The spiral lapped back onto a slot: its previous lap's ore goes with its other specials. */
  clearIds(ids: ReadonlySet<string>): void {
    this.clearWhere((e) => ids.has(e.id));
  }

  get count(): number {
    return this.live.size;
  }

  private clearWhere(drop: (e: { id: string; height: number }) => boolean): void {
    for (const [slot, e] of [...this.live]) {
      if (!drop(e)) continue;
      this.mesh.setMatrixAt(slot, WinOre.HIDDEN);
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
