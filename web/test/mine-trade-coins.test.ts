import * as THREE from "three";
import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { TradeCoins, TRADE_COIN_CAP, tradeCoinFor } from "../src/themes/mine/trade-coins.js";
import { TRADE_INK } from "../src/themes/shared/trades.js";

const spend = (coinId: string, trade = true): SproutEvent => ({
  type: "sprout",
  kind: "xch",
  height: 10,
  coinId,
  amount: "200001000",
  ...(trade ? { trade: true } : {}),
});
const seat = { col: 0, row: 0, layer: 1 };
const chunk = { x: 0, z: 0 };

test("a coin per traded spend, coral, keyed trade:<coinId>; none for a plain spend", () => {
  expect(tradeCoinFor(spend("aa", false))).toBeNull();
  const coin = tradeCoinFor(spend("aa"))!;
  expect(coin.id).toBe("trade:aa");
  expect(coin.color.getHex()).toBe(TRADE_INK);
});

test("a reorg clears the invalidated blocks' coins; a lapped slot clears its old coins by id", () => {
  const coins = new TradeCoins(new THREE.Scene());
  coins.place(tradeCoinFor(spend("a"))!, 10, chunk, seat);
  coins.place(tradeCoinFor(spend("b"))!, 11, chunk, seat);
  coins.place(tradeCoinFor(spend("c"))!, 12, chunk, seat);
  expect(coins.count).toBe(3);
  coins.clearAbove(12);
  expect(coins.count).toBe(2);
  coins.clearIds(new Set(["trade:a"]));
  expect(coins.count).toBe(1);
});

test("past the cap the oldest coin is overwritten", () => {
  const coins = new TradeCoins(new THREE.Scene());
  for (let i = 0; i < TRADE_COIN_CAP + 5; i++)
    coins.place(tradeCoinFor(spend(`c${i}`))!, i, chunk, seat);
  expect(coins.count).toBe(TRADE_COIN_CAP);
});

test("the coin lies flat, so the orbiting camera never sees it edge-on", () => {
  const scene = new THREE.Scene();
  new TradeCoins(scene);
  const mesh = scene.children.find((o) => o instanceof THREE.InstancedMesh) as THREE.InstancedMesh;
  mesh.geometry.computeBoundingBox();
  const size = mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
  expect(size.x).toBeCloseTo(size.z, 5); // the same width from every azimuth
  expect(size.y).toBeLessThan(size.x / 4); // thin side up
});
