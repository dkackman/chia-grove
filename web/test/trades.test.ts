import * as THREE from "three";
import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { TRADE_HUE, TRADE_INK } from "../src/themes/shared/trades.js";
import { demoTrade } from "../src/net/demo.js";
import { tradeLine } from "../src/ui/detail-card.js";
import { mulberry32 } from "../src/themes/shared/util.js";

const rand = mulberry32(7);
const hex = (n: number) =>
  Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join("");
const spend = (kind: SproutEvent["kind"], extra: Partial<SproutEvent> = {}): SproutEvent => ({
  type: "sprout",
  kind,
  height: 1,
  coinId: hex(64),
  amount: "1000",
  ...extra,
});

test("TRADE_HUE is TRADE_INK's hue", () => {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(TRADE_INK).getHSL(hsl);
  expect(TRADE_HUE).toBeCloseTo(hsl.h, 6);
});

test("demoTrade flags about 1/50 XCH, 1/25 CAT, 1/4 non-mint NFT, no DID or mint", () => {
  const rate = (make: () => SproutEvent) => {
    let n = 0;
    for (let i = 0; i < 5000; i++) if (demoTrade(make())) n++;
    return n / 5000;
  };
  const near = (r: number, want: number) => {
    expect(r).toBeGreaterThan(want * 0.5);
    expect(r).toBeLessThan(want * 1.5);
  };
  near(
    rate(() => spend("xch")),
    1 / 50
  );
  near(
    rate(() => spend("cat")),
    1 / 25
  );
  near(
    rate(() => spend("nft")),
    1 / 4
  );
  expect(rate(() => spend("did"))).toBe(0);
  expect(rate(() => spend("nft", { mint: true }))).toBe(0);
});

test("the card says 'settled an offer' for a single traded spend only", () => {
  expect(tradeLine(spend("xch", { trade: true }))).toBe("settled an offer");
  expect(tradeLine(spend("xch"))).toBeNull();
  expect(tradeLine({ ...spend("xch", { trade: true }), aggregate: { count: 3 } })).toBeNull();
});
