import type { BlockInfo, ChainHandlers, ChainSource, RpcView } from "./types.js";
import type { BlockWin } from "@grove/shared";
import { log } from "../logger.js";
import { winnersBefore } from "./winners.js";

export interface PollerOptions {
  pollIntervalMs?: number;
  backfillBlocks?: number;
  maxBackoffMs?: number;
  /** Pick up after restored history instead of backfilling: the last height
   *  it holds and the block hashes it saw (for reorg detection). */
  resume?: { lastHeight: number; known: Map<number, string> };
}

const KNOWN_HASHES = 64;
const MAX_REORGS_PER_TICK = 5;

export class CoinsetPoller implements ChainSource {
  /** height -> headerHash for recent blocks, used for reorg detection */
  private known = new Map<number, string>();
  private lastHeight = -1;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private running = false;
  /** winners of the non-transaction blocks since the last transaction block */
  private wins: BlockWin[] = [];
  /** each recently processed height's win, and whether it was a transaction
   *  block — so a reorg can rebuild `wins` as of its fork */
  private recent = new Map<number, { win: BlockWin; tx: boolean }>();
  private reorgsThisTick = 0;
  /** Resumed, and the first tick hasn't yet checked how far the chain moved. */
  private checkGap = false;

  private readonly interval: number;
  private readonly backfill: number;
  private readonly maxBackoff: number;

  /** current delay; exposed for tests and observability */
  delayMs: number;

  constructor(
    private readonly rpc: RpcView,
    private readonly handlers: ChainHandlers,
    options: PollerOptions = {}
  ) {
    this.interval = options.pollIntervalMs ?? 10_000;
    this.backfill = options.backfillBlocks ?? 150;
    this.maxBackoff = options.maxBackoffMs ?? 60_000;
    this.delayMs = this.interval;
    if (options.resume) {
      this.lastHeight = options.resume.lastHeight;
      this.known = new Map(options.resume.known);
      this.trimKnown();
      this.checkGap = true;
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.stopped = false;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private async loop(): Promise<void> {
    try {
      await this.tick();
      this.delayMs = this.interval;
    } catch (error) {
      this.delayMs = Math.min(Math.max(this.delayMs, 500) * 2, this.maxBackoff);
      log.warn(
        { retryMs: this.delayMs, err: error instanceof Error ? error.message : String(error) },
        "poll failed"
      );
    }
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.loop(), this.delayMs);
    }
  }

  /** One poll cycle. Public so tests can drive it directly. */
  async tick(): Promise<void> {
    this.reorgsThisTick = 0;
    // after a resume, ask how far the chain moved first: the fast path would
    // walk any gap, however long, one block at a time
    if (!this.checkGap && this.lastHeight >= 0 && (await this.fastForward())) {
      return; // caught up via direct lookups; no getBlockchainState needed this tick
    }
    await this.resync();
  }

  /**
   * Speculative fast path: probe the next height directly instead of asking
   * for chain state first. A hit means the chain already advanced past it —
   * process it (reorg detection included) and try the next height too, so a
   * multi-block backlog still drains within one tick. A miss (not yet mined)
   * means we're caught up. Only the probe itself is error-guarded: a thrown
   * tryGetBlockInfo error makes the caller fall back to resync(), whose
   * getBlockchainState call also refreshes ambient data. Errors from
   * applyBlock propagate straight to loop()'s backoff handler instead.
   */
  private async fastForward(): Promise<boolean> {
    let advanced = false;
    while (!this.stopped) {
      let info: BlockInfo | null;
      try {
        info = await this.rpc.tryGetBlockInfo(this.lastHeight + 1);
      } catch {
        return false;
      }
      if (info === null) return advanced;
      await this.applyBlock(info);
      advanced = true;
      if (this.lastHeight < 0) return false; // deep reorg reset; needs a full resync
    }
    return true;
  }

  private async resync(): Promise<void> {
    const state = await this.rpc.getState();
    this.handlers.onAmbient(state);
    if (this.checkGap) {
      this.checkGap = false;
      if (state.peakHeight - this.lastHeight > this.backfill) {
        // down longer than a backfill covers: drop the restored history and
        // start over, rather than walk the whole gap
        this.handlers.onGap?.();
        this.known.clear();
        this.lastHeight = -1;
      }
    }
    if (this.lastHeight < 0) {
      this.wins = [];
      this.recent.clear();
      this.lastHeight = Math.max(-1, state.peakHeight - this.backfill);
      if (this.lastHeight >= 0) {
        const anchor = await this.rpc.getBlockInfo(this.lastHeight);
        this.known.set(anchor.height, anchor.headerHash);
        if (anchor.timestamp === null) {
          // the anchor and the non-transaction blocks before it belong to the
          // next transaction block's list, as /block/:height would give it
          const own = { height: anchor.height, farmer: anchor.farmer, pool: anchor.pool };
          this.wins = await winnersBefore(this.rpc, anchor.height).then(
            (earlier) => [...earlier, own],
            () => [own]
          );
        }
      }
    }
    await this.walkTo(state.peakHeight);
  }

  private async walkTo(peak: number): Promise<void> {
    while (this.lastHeight < peak) {
      if (this.stopped) return;
      const info = await this.rpc.getBlockInfo(this.lastHeight + 1);
      await this.applyBlock(info);
      if (this.lastHeight < 0) return; // deep reorg reset; re-anchor next tick
    }
  }

  /** Process one block, detecting a reorg against `known` before accepting it. */
  private async applyBlock(info: BlockInfo): Promise<void> {
    const height = info.height;
    const prevKnown = this.known.get(height - 1);
    if (prevKnown !== undefined && info.prevHash !== prevKnown) {
      if (++this.reorgsThisTick > MAX_REORGS_PER_TICK) {
        throw new Error("too many reorgs in one tick; backing off");
      }
      const fork = await this.findFork(height - 1);
      // `fork` is the last height that still matches; clients drop everything
      // at or above the reported height, so report the first invalidated one.
      // A deep reorg (fork = -1) reports 0: every height is invalidated.
      this.handlers.onReorg(fork + 1);
      if (fork < 0) {
        // reorg deeper than our memory: reset and re-backfill next tick
        this.known.clear();
        this.wins = [];
        this.recent.clear();
        this.lastHeight = -1;
        return;
      }
      this.rewindWins(fork);
      for (const h of [...this.known.keys()]) {
        if (h > fork) this.known.delete(h);
      }
      this.lastHeight = fork;
      return; // caller re-fetches from fork + 1 on its next iteration
    }

    // Commit (known + lastHeight) only after the fallible work below succeeds.
    // Recording the hash first would let trimKnown() evict older history to
    // make room for a height that turns out never to have been processed —
    // permanently losing memory a later reorg might have needed — while also
    // leaving lastHeight behind known on failure, an inconsistent state that
    // serves no purpose since a retry re-fetches this height from scratch either way.
    // A transaction block carries its own win and those of the non-transaction
    // blocks before it; the list is only committed once onBlock succeeds, so a
    // retry never lists a win twice.
    const win: BlockWin = { height, farmer: info.farmer, pool: info.pool };
    if (info.timestamp !== null) {
      const spends = await this.rpc.getSpends(info.headerHash);
      await this.handlers.onBlock({
        height,
        headerHash: info.headerHash,
        timestamp: Number(info.timestamp),
        fees: info.fees ?? 0n,
        spends,
        rewards: [...this.wins, win],
      });
      this.wins = [];
    } else {
      this.wins.push(win);
    }
    this.recent.set(height, { win, tx: info.timestamp !== null });
    while (this.recent.size > KNOWN_HASHES) this.recent.delete(Math.min(...this.recent.keys()));
    this.known.set(height, info.headerHash);
    this.trimKnown();
    this.lastHeight = height;
  }

  /**
   * After a reorg to `fork`: the wins waiting for the next transaction block
   * are the non-transaction blocks after the last transaction block at or
   * below the fork. (Those before an orphaned transaction block were spent on
   * it, so they are rebuilt from `recent`, not from `wins`.)
   */
  private rewindWins(fork: number): void {
    for (const h of [...this.recent.keys()]) if (h > fork) this.recent.delete(h);
    const kept = [...this.recent].filter(([h]) => h <= fork).sort((a, b) => a[0] - b[0]);
    let start = 0;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (kept[i]![1].tx) {
        start = i + 1;
        break;
      }
    }
    this.wins = kept.slice(start).map(([, e]) => e.win);
  }

  /**
   * Walk back from `from` until our recorded hash matches the chain. Heights
   * we hold no hash for are skipped: hashes restored from history cover only
   * transaction blocks. Running out of hashes means a reorg deeper than memory.
   */
  private async findFork(from: number): Promise<number> {
    const heights = [...this.known.keys()].filter((h) => h <= from).sort((a, b) => b - a);
    for (const height of heights) {
      const info = await this.rpc.getBlockInfo(height);
      if (info.headerHash === this.known.get(height)) return height;
    }
    return -1;
  }

  private trimKnown(): void {
    while (this.known.size > KNOWN_HASHES) {
      this.known.delete(Math.min(...this.known.keys()));
    }
  }
}
