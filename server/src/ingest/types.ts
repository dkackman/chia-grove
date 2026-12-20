import type { CoinSpend } from "chia-wallet-sdk";
import type { BlockWin } from "@grove/shared";

export interface ChainState {
  peakHeight: number;
  peakHeaderHash: string;
  mempoolSize: number;
  mempoolCost: bigint;
  mempoolFees: bigint;
  space: bigint;
}

export interface BlockInfo {
  height: number;
  headerHash: string;
  prevHash: string;
  timestamp: bigint | null; // null for non-transaction blocks
  fees: bigint | null;
  /** the winner's farmer and pool reward puzzle hashes (hex) — every block has them */
  farmer: string;
  pool: string;
}

export interface RpcView {
  getState(): Promise<ChainState>;
  getBlockInfo(height: number): Promise<BlockInfo>;
  /** Like getBlockInfo, but resolves to null instead of throwing when the height isn't mined yet. */
  tryGetBlockInfo(height: number): Promise<BlockInfo | null>;
  getSpends(headerHash: string): Promise<CoinSpend[]>;
}

export interface BlockData {
  height: number;
  headerHash: string;
  timestamp: number;
  fees: bigint;
  spends: CoinSpend[];
  /** the blocks won since the previous transaction block, this one last */
  rewards?: BlockWin[];
}

export interface ChainHandlers {
  onBlock(block: BlockData): void | Promise<void>;
  onAmbient(state: ChainState): void;
  /** `forkHeight` is the first invalidated height (0 for a reorg deeper than memory). */
  onReorg(forkHeight: number): void;
  /** Resumed history is further behind the chain than a backfill covers: it is
   *  being dropped, and the poller backfills from scratch. */
  onGap?(): void;
}

export interface ChainSource {
  start(): void;
  stop(): void;
}
