import * as THREE from "three";
import type { BlockWin } from "@grove/shared";
import { isSolo, winColor } from "../shared/winners.js";
import { MAX_BLOCK_SLOTS } from "./layout.js";
import { SeatMarkers, type MarkerSpec } from "./seat-markers.js";

/** Ore blocks a block shows at most (a long run of non-transaction blocks). */
export const ORE_PER_BLOCK = 4;
const CAP = MAX_BLOCK_SLOTS * ORE_PER_BLOCK; // a full spiral, every block at its most wins

export type OreSpec = MarkerSpec;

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

/**
 * Who won each block, as a glowing gem seated on its cell: a gem, not another
 * cube, so it reads apart from the CAT blocks.
 */
export class WinOre extends SeatMarkers {
  constructor(scene: THREE.Scene) {
    super(
      scene,
      new THREE.OctahedronGeometry(0.62),
      CAP,
      0.5,
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4)
    );
  }
}
