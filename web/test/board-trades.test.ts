import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { BlockLedger } from "../src/themes/board/ledger.js";
import {
  narrowRowText,
  rowText,
  toDisplayRows,
  tradeSpan,
  tradeShown,
} from "../src/themes/board/rows.js";
import { mulberry32 } from "../src/themes/shared/util.js";

let n = 0;
const sprout = (over: Partial<SproutEvent>): SproutEvent => ({
  type: "sprout",
  kind: "xch",
  height: 100,
  coinId: (n++).toString(16).padStart(64, "0"),
  amount: "200001000",
  ...over,
});

test("a traded spend's status reads TRADED; a mint still reads ★ NEW", () => {
  const line = rowText(sprout({ trade: true }));
  const [from, to] = tradeSpan(false);
  expect(line.slice(from, to)).toBe("TRADED");
  expect(rowText(sprout({ kind: "nft", trade: true, mint: true }))).toContain("★ NEW");
  expect(rowText(sprout({}))).toContain("CONFIRMED");
});

test("the narrow line puts TRADED in the asset field for XCH and NFT; a CAT keeps its ticker", () => {
  const [from, to] = tradeSpan(true);
  expect(narrowRowText(sprout({ trade: true })).slice(from, to)).toBe("TRADED");
  expect(narrowRowText(sprout({ kind: "nft", trade: true })).slice(from, to)).toBe("TRADED");
  const cat = sprout({ kind: "cat", trade: true, assetId: "aa", catTicker: "SBX" });
  expect(narrowRowText(cat)).toContain("SBX");
  expect(tradeShown(cat, true)).toBe(false);
  expect(tradeShown(cat, false)).toBe(true);
});

test("tradeShown: only a single traded spend that isn't a mint", () => {
  expect(tradeShown(sprout({ trade: true }), false)).toBe(true);
  expect(tradeShown(sprout({}), false)).toBe(false);
  expect(tradeShown(sprout({ kind: "nft", trade: true, mint: true }), false)).toBe(false);
});

test("traded XCH and CAT spends get their own lines between the aggregates and the NFTs", () => {
  const xch = sprout({});
  const xchTrade = sprout({ trade: true });
  const cat = sprout({ kind: "cat", assetId: "aa" });
  const catTrade = sprout({ kind: "cat", assetId: "aa", trade: true });
  const nft = sprout({ kind: "nft", launcherId: "L" });
  // newest first
  const rows = toDisplayRows([nft, catTrade, cat, xchTrade, xch]);
  expect(
    rows.map((r) => (r.type === "aggregated" ? `agg-${r.kind}-${r.count}` : r.coinId))
  ).toEqual(["agg-xch-1", "agg-cat-1", catTrade.coinId, xchTrade.coinId, nft.coinId]);
});

test("the ledger folds trades the same way toDisplayRows does", () => {
  for (const seed of [5, 6, 7]) {
    const rnd = mulberry32(seed);
    const events: SproutEvent[] = [];
    let height = 1000;
    for (let i = 0; i < 500; i++) {
      if (rnd() < 0.08) height += 1;
      const k = rnd();
      const kind = k < 0.5 ? "xch" : k < 0.8 ? "cat" : k < 0.95 ? "nft" : "did";
      events.push(
        sprout({
          kind,
          height,
          trade: rnd() < 0.2 ? true : undefined,
          ...(kind === "cat" ? { assetId: ["aa", "bb"][Math.floor(rnd() * 2)] } : {}),
        })
      );
    }
    const ledger = new BlockLedger();
    for (const e of events) ledger.add(e);
    expect(ledger.rows()).toEqual(toDisplayRows([...events].reverse()));
  }
});
