import { expect, test, vi } from "vitest";
import fastify from "fastify";
import { Clvm, Simulator } from "chia-wallet-sdk";
import type { CoinSpend } from "chia-wallet-sdk";
import { registerBlockLookup } from "../src/web/block-lookup.js";
import type { BlockLookupDeps } from "../src/web/block-lookup.js";
import { MediaIndex } from "../src/web/media-index.js";
import { CatRegistry } from "../src/classify/cats.js";
import { RateLimiter } from "../src/web/rate-limiter.js";
import type { BlockInfo, RpcView } from "../src/ingest/types.js";
import type { GroveEvent } from "@grove/shared";

interface FakeBlock {
  headerHash: string;
  timestamp: bigint | null;
  spends: CoinSpend[];
}

class FakeRpc implements RpcView {
  blocks = new Map<number, FakeBlock>();

  set(
    height: number,
    opts: { headerHash?: string; timestamp: bigint | null; spends?: CoinSpend[] }
  ) {
    this.blocks.set(height, {
      headerHash: opts.headerHash ?? `h${height}`,
      timestamp: opts.timestamp,
      spends: opts.spends ?? [],
    });
  }

  async getState(): Promise<never> {
    throw new Error("not used by this route");
  }

  async getBlockInfo(height: number): Promise<BlockInfo> {
    const b = this.blocks.get(height);
    if (!b) throw new Error(`no block at ${height}`);
    return {
      height,
      headerHash: b.headerHash,
      prevHash: "",
      timestamp: b.timestamp,
      fees: 25n,
      farmer: `f${height}`,
      pool: `p${height}`,
    };
  }

  async tryGetBlockInfo(height: number): Promise<BlockInfo | null> {
    const b = this.blocks.get(height);
    return b
      ? {
          height,
          headerHash: b.headerHash,
          prevHash: "",
          timestamp: b.timestamp,
          fees: 25n,
          farmer: `f${height}`,
          pool: `p${height}`,
        }
      : null;
  }

  spendsError: Error | null = null;

  async getSpends(headerHash: string): Promise<CoinSpend[]> {
    if (this.spendsError) throw this.spendsError;
    for (const b of this.blocks.values()) if (b.headerHash === headerHash) return b.spends;
    return [];
  }
}

function deps(rpc: RpcView, enrich = vi.fn(async () => {})): BlockLookupDeps {
  return { rpc, cats: new CatRegistry(), contentFilter: { enrich } };
}

test("GET /block/:height with a non-numeric height → 400", async () => {
  const app = fastify();
  registerBlockLookup(app, deps(new FakeRpc()), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/abc" });
  expect(res.statusCode).toBe(400);
  await app.close();
});

test("GET /block/:height with a negative height → 400", async () => {
  const app = fastify();
  registerBlockLookup(app, deps(new FakeRpc()), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/-5" });
  expect(res.statusCode).toBe(400);
  await app.close();
});

test("a non-transaction block (null timestamp) returns a zero-spend block event", async () => {
  const rpc = new FakeRpc();
  rpc.set(100, { timestamp: null });
  const app = fastify();
  registerBlockLookup(app, deps(rpc), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/100" });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { events: GroveEvent[] };
  expect(body.events).toEqual([
    { type: "block", height: 100, headerHash: "", timestamp: 0, spendCount: 0, fees: "0" },
  ]);
  await app.close();
});

test("an RPC failure (height beyond the chain tip) returns a zero-spend block event, not an error", async () => {
  const rpc = new FakeRpc(); // nothing registered at 999
  const app = fastify();
  registerBlockLookup(app, deps(rpc), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/999" });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { events: GroveEvent[] };
  expect(body.events[0]).toMatchObject({ type: "block", height: 999, spendCount: 0 });
  await app.close();
});

test("a transaction block with a real spend classifies it and calls contentFilter.enrich", async () => {
  const sim = new Simulator();
  const clvm = new Clvm();
  const alice = sim.bls(1000n);
  clvm.spendStandardCoin(
    alice.coin,
    alice.pk,
    clvm.delegatedSpend([clvm.createCoin(alice.puzzleHash, 1000n)])
  );
  const rpc = new FakeRpc();
  rpc.set(200, { timestamp: 1_700_000_000n, spends: clvm.coinSpends() });
  const enrich = vi.fn(async () => {});
  const app = fastify();
  registerBlockLookup(app, deps(rpc, enrich), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/200" });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { events: GroveEvent[] };
  expect(body.events[0]).toMatchObject({ type: "block", height: 200, spendCount: 1 });
  expect(body.events[1]).toMatchObject({ type: "sprout", kind: "xch", height: 200 });
  expect(enrich).toHaveBeenCalledTimes(1);
  await app.close();
});

test("a getSpends failure after a successful getBlockInfo still returns a zero-spend block event, not a 500", async () => {
  const rpc = new FakeRpc();
  rpc.set(300, { timestamp: 1_700_000_000n });
  rpc.spendsError = new Error("transient RPC blip");
  const app = fastify();
  registerBlockLookup(app, deps(rpc), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/300" });
  expect(res.statusCode).toBe(200);
  const body = res.json() as { events: GroveEvent[] };
  expect(body.events).toEqual([
    { type: "block", height: 300, headerHash: "", timestamp: 0, spendCount: 0, fees: "0" },
  ]);
  await app.close();
});

test("a per-IP rate limit rejects requests past the ceiling with 429", async () => {
  const rpc = new FakeRpc();
  rpc.set(100, { timestamp: null });
  const app = fastify();
  registerBlockLookup(app, deps(rpc), new MediaIndex(10), new RateLimiter(60_000, 2));

  const first = await app.inject({ method: "GET", url: "/block/100" });
  const second = await app.inject({ method: "GET", url: "/block/100" });
  const third = await app.inject({ method: "GET", url: "/block/100" });

  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(200);
  expect(third.statusCode).toBe(429); // same simulated IP (app.inject defaults to 127.0.0.1)
  await app.close();
});

test("a looked-up block carries the same winners the poller would give it", async () => {
  const rpc = new FakeRpc();
  rpc.set(10, { timestamp: 1_700_000_010n });
  rpc.set(11, { timestamp: null });
  rpc.set(12, { timestamp: null });
  rpc.set(13, { timestamp: 1_700_000_013n });
  const app = fastify();
  registerBlockLookup(app, deps(rpc), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/13" });
  const head = (res.json() as { events: GroveEvent[] }).events[0];
  expect(head?.type === "block" && head.rewards).toEqual([
    { height: 11, farmer: "f11", pool: "p11" },
    { height: 12, farmer: "f12", pool: "p12" },
    { height: 13, farmer: "f13", pool: "p13" },
  ]);
  await app.close();
});

test("a walk back that fails leaves the winners off, not the block", async () => {
  const rpc = new FakeRpc();
  rpc.set(13, { timestamp: 1_700_000_013n }); // 12 unknown: getBlockInfo throws
  const app = fastify();
  registerBlockLookup(app, deps(rpc), new MediaIndex(10));
  const res = await app.inject({ method: "GET", url: "/block/13" });
  const head = (res.json() as { events: GroveEvent[] }).events[0];
  expect(head?.type === "block" && head.headerHash).toBe("h13");
  expect(head?.type === "block" && head.rewards).toBeUndefined();
  await app.close();
});
