import { expect, test } from "vitest";
import type { GroveEvent } from "@grove/shared";
import { LiveGate } from "../src/sound/score.js";

const NOW = 1_800_000_000;
const block = (timestamp: number): GroveEvent => ({
  type: "block",
  height: 1,
  headerHash: "h",
  timestamp,
  spendCount: 1,
  fees: "0",
});
const sprout: GroveEvent = { type: "sprout", kind: "xch", height: 1, coinId: "c", amount: "1" };

test("snapshot history is silent; a live block and its sprouts are heard", () => {
  const gate = new LiveGate();
  expect(gate.accept(sprout, NOW)).toBe(false);
  expect(gate.accept(block(NOW - 600), NOW)).toBe(false);
  expect(gate.accept(sprout, NOW)).toBe(false);
  expect(gate.accept(block(NOW - 5), NOW)).toBe(true);
  expect(gate.accept(sprout, NOW)).toBe(true);
});

test("other events are never heard", () => {
  const gate = new LiveGate();
  gate.accept(block(NOW - 5), NOW);
  expect(gate.accept({ type: "reorg", forkHeight: 1 }, NOW)).toBe(false);
  expect(gate.accept({ type: "price", usd: 1, change24h: null, at: NOW }, NOW)).toBe(false);
  const ambient: GroveEvent = {
    type: "ambient",
    peakHeight: 1,
    mempoolSize: 0,
    mempoolCost: "0",
    mempoolFees: "0",
    netspace: "0",
  };
  expect(gate.accept(ambient, NOW)).toBe(false);
});
