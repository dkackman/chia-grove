import { afterEach, expect, test, vi } from "vitest";
import {
  currentPrice,
  formatChange,
  formatUsd,
  formatUsdEstimate,
  mojosToUsd,
  notePrice,
  onPrice,
  resetPrice,
  trendOf,
} from "../src/ui/price.js";

afterEach(resetPrice);

const quote = (usd: number, change24h: number | null = 1) =>
  ({ type: "price", usd, change24h, at: Math.floor(Date.now() / 1000) }) as const;

test("formatUsd picks precision by magnitude", () => {
  expect(formatUsd(0.860205)).toBe("$0.86");
  expect(formatUsd(12.4)).toBe("$12.40");
  expect(formatUsd(1234.5)).toBe("$1,235");
  expect(formatUsd(0.04321)).toBe("$0.0432");
  expect(formatUsd(Number.NaN)).toBe("$—");
});

test("formatChange marks direction with a flat dead band", () => {
  expect(formatChange(2.396)).toBe("▲2.4%");
  expect(formatChange(-0.8)).toBe("▼0.8%");
  expect(formatChange(0.01)).toBe("±0.0%");
  expect(formatChange(null)).toBe("—");
  expect(trendOf(-3)).toBe("down");
  expect(trendOf(null)).toBe("flat");
});

test("mojosToUsd and estimates", () => {
  expect(mojosToUsd("1500000000000", 0.86)).toBeCloseTo(1.29);
  expect(formatUsdEstimate(1.29)).toBe("≈ $1.29");
  expect(formatUsdEstimate(0.001)).toBe("≈ <$0.01");
  expect(formatUsdEstimate(25_000)).toBe("≈ $25,000");
});

test("notePrice records quotes and notifies; late subscribers get the current one", () => {
  const seen: number[] = [];
  onPrice((p) => seen.push(p.usd));
  notePrice({ type: "reorg", forkHeight: 1 });
  notePrice(quote(0.9));
  expect(currentPrice()?.usd).toBe(0.9);
  const late: number[] = [];
  const off = onPrice((p) => late.push(p.usd));
  off();
  notePrice(quote(1.1));
  expect(seen).toEqual([0.9, 1.1]);
  expect(late).toEqual([0.9]);
});

test("a stale quote is ignored on arrival and expires from currentPrice", () => {
  const nowS = Math.floor(Date.now() / 1000);
  notePrice({ type: "price", usd: 0.5, change24h: null, at: nowS - 2 * 60 * 60 });
  expect(currentPrice()).toBeNull();

  vi.useFakeTimers();
  try {
    vi.setSystemTime(nowS * 1000);
    notePrice(quote(0.9));
    expect(currentPrice()?.usd).toBe(0.9);
    vi.setSystemTime((nowS + 61 * 60) * 1000); // past PRICE_STALE_SECONDS, no fresh quote
    expect(currentPrice()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("formatUsd never shows $1,000.00", () => {
  expect(formatUsd(999.996)).toBe("$1,000");
  expect(formatUsd(999.99)).toBe("$999.99");
});
