import type { BlockWin } from "@grove/shared";
import type { RpcView } from "./types.js";

/** At most this many non-transaction blocks are walked back (mainnet: ~2 between transaction blocks). */
export const MAX_WALK_BACK = 32;

/**
 * The winners of the non-transaction blocks just before `height`, oldest
 * first: what a transaction block at `height` lists before its own win.
 */
export async function winnersBefore(rpc: RpcView, height: number): Promise<BlockWin[]> {
  const wins: BlockWin[] = [];
  for (let h = height - 1; h >= 0 && h >= height - MAX_WALK_BACK; h--) {
    const info = await rpc.getBlockInfo(h);
    if (info.timestamp !== null) break;
    wins.unshift({ height: h, farmer: info.farmer, pool: info.pool });
  }
  return wins;
}
