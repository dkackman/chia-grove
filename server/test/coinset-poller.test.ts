import { expect, test, vi } from "vitest";
import { CoinsetPoller } from "../src/ingest/coinset-poller.js";
import type { BlockData, BlockInfo, ChainState, RpcView } from "../src/ingest/types.js";

interface FakeBlock {
  height: number;
  headerHash: string;
  prevHash: string;
  timestamp: bigint | null;
  farmer: string;
  pool: string;
}

class FakeRpc implements RpcView {
  blocks = new Map<number, FakeBlock>();
  peak = 0;
  failState = false;
  getStateCalls = 0;

  chain(hashes: Array<{ h: number; hash: string; tx?: boolean; farmer?: string }>): void {
    for (const { h, hash, tx = true, farmer = `f${h}` } of hashes) {
      const prev = this.blocks.get(h - 1);
      this.blocks.set(h, {
        height: h,
        headerHash: hash,
        prevHash: prev?.headerHash ?? "genesis",
        timestamp: tx ? BigInt(1_700_000_000 + h) : null,
        farmer,
        pool: `p${h}`,
      });
      this.peak = Math.max(this.peak, h);
    }
  }

  async getState(): Promise<ChainState> {
    this.getStateCalls++;
    if (this.failState) throw new Error("boom");
    const peak = this.blocks.get(this.peak)!;
    return {
      peakHeight: peak.height,
      peakHeaderHash: peak.headerHash,
      mempoolSize: 7,
      mempoolCost: 100n,
      mempoolFees: 5n,
      space: 30n * 2n ** 60n,
    };
  }

  async getBlockInfo(height: number): Promise<BlockInfo> {
    const b = this.blocks.get(height);
    if (!b) throw new Error(`no block at ${height}`);
    return { ...b, fees: 1n };
  }

  async tryGetBlockInfo(height: number): Promise<BlockInfo | null> {
    const b = this.blocks.get(height);
    return b ? { ...b, fees: 1n } : null;
  }

  async getSpends(): Promise<never[]> {
    return [];
  }
}

function collect() {
  const blocks: BlockData[] = [];
  const ambients: ChainState[] = [];
  const reorgs: number[] = [];
  return {
    blocks,
    ambients,
    reorgs,
    handlers: {
      onBlock: (b: BlockData) => {
        blocks.push(b);
      },
      onAmbient: (s: ChainState) => {
        ambients.push(s);
      },
      onReorg: (f: number) => {
        reorgs.push(f);
      },
    },
  };
}

test("backfills the last N transaction blocks on first tick", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 20 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 5 });
  await poller.tick();
  expect(sink.blocks.map((b) => b.height)).toEqual([15, 16, 17, 18, 19]);
  expect(sink.ambients).toHaveLength(1);
});

test("walks multi-block jumps and skips non-transaction blocks", async () => {
  const rpc = new FakeRpc();
  rpc.chain([{ h: 0, hash: "h0" }]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 1 });
  await poller.tick();
  rpc.chain([
    { h: 1, hash: "h1" },
    { h: 2, hash: "h2", tx: false },
    { h: 3, hash: "h3" },
  ]);
  await poller.tick();
  expect(sink.blocks.map((b) => b.height)).toEqual([0, 1, 3]);
});

test("detects a reorg, emits fork height, and re-walks the new chain", async () => {
  const rpc = new FakeRpc();
  rpc.chain([
    { h: 0, hash: "h0" },
    { h: 1, hash: "h1" },
    { h: 2, hash: "h2" },
  ]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 3 });
  await poller.tick();

  // replace blocks 1-2 with a competing chain and extend it
  rpc.blocks.set(1, {
    height: 1,
    headerHash: "h1b",
    prevHash: "h0",
    timestamp: BigInt(1_700_000_101),
    farmer: "f",
    pool: "p",
  });
  rpc.blocks.set(2, {
    height: 2,
    headerHash: "h2b",
    prevHash: "h1b",
    timestamp: BigInt(1_700_000_102),
    farmer: "f",
    pool: "p",
  });
  rpc.chain([{ h: 3, hash: "h3b" }]);
  await poller.tick();

  expect(sink.reorgs).toEqual([1]); // first invalidated height
  expect(sink.blocks.map((b) => b.headerHash)).toEqual(["h0", "h1", "h2", "h1b", "h2b", "h3b"]);
});

test("reorg deeper than hash memory resets and re-backfills", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 10 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 3 });
  await poller.tick(); // emits 7,8,9
  // replace the ENTIRE remembered window with a competing chain
  for (let h = 6; h <= 9; h++) {
    rpc.blocks.set(h, {
      height: h,
      headerHash: `h${h}b`,
      prevHash: h === 6 ? "h5" : `h${h - 1}b`,
      timestamp: BigInt(1_700_000_200 + h),
      farmer: "f",
      pool: "p",
    });
  }
  rpc.chain([{ h: 10, hash: "h10b" }]);
  await poller.tick(); // detects reorg, resets
  await poller.tick(); // re-backfills from new peak
  expect(sink.reorgs).toEqual([0]); // deep reorg: everything invalidated
  const tail = sink.blocks.slice(3).map((b) => b.headerHash);
  expect(tail).toEqual(["h8b", "h9b", "h10b"]);
});

test("a failed onBlock at the known-hash capacity does not evict history it hasn't earned yet", async () => {
  const rpc = new FakeRpc();
  // Anchor lands at height 6; heights 7..70 exactly fill `known`'s 64-entry cap.
  rpc.chain(Array.from({ length: 71 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const sink = collect();
  let failAt: number | null = 70;
  const handlers = {
    ...sink.handlers,
    onBlock: (b: BlockData) => {
      if (b.height === failAt) throw new Error("boom");
      sink.blocks.push(b);
    },
  };
  const poller = new CoinsetPoller(rpc, handlers, { backfillBlocks: 64 });

  // Height 70 fails on its first attempt, after 6..69 committed successfully
  // (64 entries — `known` is exactly at capacity).
  await expect(poller.tick()).rejects.toThrow("boom");

  // The chain reorganizes: heights 7..70 all get new hashes, forking at
  // height 6 (untouched) — the true, shallow fork point.
  failAt = null;
  rpc.chain(Array.from({ length: 64 }, (_, i) => ({ h: i + 7, hash: `h${i + 7}b` })));

  await poller.tick();
  // The true fork (6) must still be findable. If the failed attempt at height
  // 70 had already evicted height 6's hash from `known` before confirming
  // success, findFork would run out of memory and misreport this as a deep
  // reorg, forcing a full reset + re-backfill instead of a clean,
  // shallow re-walk from height 6. Reported as 7: the first invalidated height.
  expect(sink.reorgs).toEqual([7]);
});

test("backs off exponentially on failure and recovers", async () => {
  vi.useFakeTimers();
  const rpc = new FakeRpc();
  rpc.chain([{ h: 0, hash: "h0" }]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, {
    pollIntervalMs: 1000,
    backfillBlocks: 1,
    maxBackoffMs: 8000,
  });

  rpc.failState = true;
  poller.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(poller.delayMs).toBe(2000);
  await vi.advanceTimersByTimeAsync(2000);
  expect(poller.delayMs).toBe(4000);
  await vi.advanceTimersByTimeAsync(4000);
  await vi.advanceTimersByTimeAsync(8000);
  expect(poller.delayMs).toBe(8000); // capped

  rpc.failState = false;
  await vi.advanceTimersByTimeAsync(8000);
  expect(poller.delayMs).toBe(1000); // reset on success
  expect(sink.blocks.map((b) => b.height)).toEqual([0]);
  poller.stop();
  vi.useRealTimers();
});

test("skips getBlockchainState when the next block is already mined", async () => {
  const rpc = new FakeRpc();
  rpc.chain([{ h: 0, hash: "h0" }]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 1 });
  await poller.tick(); // first tick always needs getState to find the peak
  expect(rpc.getStateCalls).toBe(1);

  rpc.chain([{ h: 1, hash: "h1" }]);
  await poller.tick();
  expect(sink.blocks.map((b) => b.height)).toEqual([0, 1]);
  expect(rpc.getStateCalls).toBe(1); // unchanged — no getState needed this tick
});

test("drains a multi-block backlog via direct lookups alone", async () => {
  const rpc = new FakeRpc();
  rpc.chain([{ h: 0, hash: "h0" }]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 1 });
  await poller.tick();
  expect(rpc.getStateCalls).toBe(1);

  rpc.chain([
    { h: 1, hash: "h1" },
    { h: 2, hash: "h2" },
    { h: 3, hash: "h3" },
  ]);
  await poller.tick();
  expect(sink.blocks.map((b) => b.height)).toEqual([0, 1, 2, 3]);
  expect(rpc.getStateCalls).toBe(1); // still just the one from the first tick
});

test("falls back to getBlockchainState once no new block is found", async () => {
  const rpc = new FakeRpc();
  rpc.chain([{ h: 0, hash: "h0" }]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 1 });
  await poller.tick();
  expect(rpc.getStateCalls).toBe(1);

  await poller.tick(); // no new block yet — must ask chain state
  expect(rpc.getStateCalls).toBe(2);
  expect(sink.ambients).toHaveLength(2);
});

test("awaits an async onBlock so blocks are processed in order", async () => {
  const rpc = new FakeRpc();
  rpc.chain([
    { h: 0, hash: "h0" },
    { h: 1, hash: "h1" },
    { h: 2, hash: "h2" },
  ]);
  const order: number[] = [];
  const handlers = {
    // block 0 resolves slowest; without awaiting, its push would land last
    onBlock: async (b: BlockData) => {
      await new Promise((r) => setTimeout(r, b.height === 0 ? 20 : 1));
      order.push(b.height);
    },
    onAmbient: () => {},
    onReorg: () => {},
  };
  const poller = new CoinsetPoller(rpc, handlers, { backfillBlocks: 3 });
  await poller.tick();
  expect(order).toEqual([0, 1, 2]);
});

// ---- resuming from restored history ----

const knownOf = (rpc: FakeRpc, from: number, to: number) =>
  new Map(
    Array.from({ length: to - from + 1 }, (_, i) => [
      from + i,
      rpc.blocks.get(from + i)!.headerHash,
    ])
  );

test("resume picks up after the restored tip, with no backfill on top", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 104 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, {
    backfillBlocks: 50,
    resume: { lastHeight: 100, known: knownOf(rpc, 90, 100) },
  });
  await poller.tick();
  expect(sink.blocks.map((b) => b.height)).toEqual([101, 102, 103]);
});

test("a reorg while the server was down is found from the resumed hashes", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 101 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const known = knownOf(rpc, 95, 100);
  known.set(99, "old99");
  known.set(100, "old100"); // what we saw before going down; the chain moved on
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, {
    backfillBlocks: 50,
    resume: { lastHeight: 100, known },
  });
  rpc.chain([{ h: 101, hash: "h101" }]);
  await poller.tick();
  await poller.tick();
  expect(sink.reorgs).toEqual([99]);
  expect(sink.blocks.map((b) => b.headerHash)).toEqual(["h99", "h100", "h101"]);
});

test("a gap longer than the backfill clears history and backfills as on a fresh start", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 400 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const sink = collect();
  const onGap = vi.fn();
  const poller = new CoinsetPoller(
    rpc,
    { ...sink.handlers, onGap },
    { backfillBlocks: 5, resume: { lastHeight: 100, known: knownOf(rpc, 95, 100) } }
  );
  await poller.tick();
  expect(onGap).toHaveBeenCalledTimes(1);
  expect(sink.blocks.map((b) => b.height)).toEqual([395, 396, 397, 398, 399]);
});

test("a reorg of the restored tip is found when the resumed hashes have holes (non-transaction blocks)", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 102 }, (_, i) => ({ h: i, hash: `h${i}` })));
  // only transaction blocks reach history: every third height
  const known = new Map<number, string>([
    [90, "h90"],
    [93, "h93"],
    [96, "h96"],
    [99, "old99"], // the tip we saw before going down, since reorged out
  ]);
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, {
    backfillBlocks: 50,
    resume: { lastHeight: 99, known },
  });
  await poller.tick();
  await poller.tick();
  expect(sink.reorgs).toEqual([97]);
  expect(sink.blocks.map((b) => b.height)).toEqual([97, 98, 99, 100, 101]);
});

test("a reorg deeper than memory re-anchors near the peak instead of walking from genesis", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 102 }, (_, i) => ({ h: i, hash: `h${i}` })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, {
    backfillBlocks: 5,
    resume: { lastHeight: 100, known: new Map([[100, "old100"]]) },
  });
  await poller.tick();
  await poller.tick();
  expect(sink.reorgs).toEqual([0]);
  expect(Math.min(...sink.blocks.map((b) => b.height))).toBeGreaterThanOrEqual(96);
});

// ---- block winners ----

const winHeights = (b: BlockData) => b.rewards?.map((w) => w.height);

test("a transaction block carries the winners since the previous one, its own last", async () => {
  const rpc = new FakeRpc();
  rpc.chain(
    Array.from({ length: 14 }, (_, h) => ({ h, hash: `h${h}`, tx: h === 10 || h === 13 || h < 10 }))
  );
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 4 }); // anchor 9
  await poller.tick();
  expect(sink.blocks.map((b) => [b.height, winHeights(b)])).toEqual([
    [10, [10]],
    [13, [11, 12, 13]],
  ]);
  expect(sink.blocks[1]!.rewards![0]).toEqual({ height: 11, farmer: "f11", pool: "p11" });
});

test("a reorg drops the winners above the fork", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 13 }, (_, h) => ({ h, hash: `h${h}`, tx: h <= 10 })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 3 }); // anchor 9
  await poller.tick(); // 10 (tx), then 11 and 12 waiting
  rpc.chain([
    { h: 12, hash: "h12b", tx: false, farmer: "f12b" },
    { h: 13, hash: "h13" },
  ]);
  await poller.tick();
  await poller.tick();
  expect(sink.reorgs).toEqual([12]);
  const last = sink.blocks.at(-1)!;
  expect(last.height).toBe(13);
  expect(last.rewards!.map((w) => w.farmer)).toEqual(["f11", "f12b", "f13"]);
});

test("a failed onBlock, retried, doesn't list any win twice", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 14 }, (_, h) => ({ h, hash: `h${h}`, tx: h <= 10 || h === 13 })));
  const sink = collect();
  let fail = true;
  const onBlock = (b: BlockData) => {
    if (b.height === 13 && fail) {
      fail = false;
      throw new Error("enrich blew up");
    }
    sink.handlers.onBlock(b);
  };
  const poller = new CoinsetPoller(rpc, { ...sink.handlers, onBlock }, { backfillBlocks: 4 });
  await expect(poller.tick()).rejects.toThrow("enrich blew up");
  await poller.tick();
  expect(winHeights(sink.blocks.at(-1)!)).toEqual([11, 12, 13]);
});

test("a reorg of the tip transaction block keeps the winners of the non-transaction blocks before it", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 14 }, (_, h) => ({ h, hash: `h${h}`, tx: h <= 10 || h === 13 })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 4 }); // anchor 9
  await poller.tick(); // 10 [10], 13 [11, 12, 13]
  rpc.chain([
    { h: 13, hash: "h13b", farmer: "f13b" },
    { h: 14, hash: "h14" },
  ]);
  await poller.tick();
  await poller.tick();
  expect(sink.reorgs).toEqual([13]);
  const replaced = sink.blocks.find((b) => b.headerHash === "h13b")!;
  expect(replaced.rewards!.map((w) => w.farmer)).toEqual(["f11", "f12", "f13b"]);
});

test("the first block after a non-transaction anchor lists the anchor and the blocks before it, as /block does", async () => {
  const rpc = new FakeRpc();
  rpc.chain(Array.from({ length: 11 }, (_, h) => ({ h, hash: `h${h}`, tx: h <= 7 || h === 10 })));
  const sink = collect();
  const poller = new CoinsetPoller(rpc, sink.handlers, { backfillBlocks: 1 }); // anchor 9 (non-tx)
  await poller.tick();
  expect(sink.blocks.map((b) => [b.height, winHeights(b)])).toEqual([[10, [8, 9, 10]]]);
});
