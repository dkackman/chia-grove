import type { GroveEvent, PriceEvent } from "@grove/shared";
import { PRICE_STALE_SECONDS } from "@grove/shared";

/**
 * Client-side XCH/USD state. The feed delivers a `price` event every couple of
 * minutes (and the latest one in every snapshot); main.ts calls `notePrice` for
 * each event, and anything that wants the quote — a scene's readout, the
 * detail card's USD equivalent — reads `currentPrice()` or subscribes.
 */
let current: PriceEvent | null = null;
const listeners = new Set<(price: PriceEvent) => void>();

const isFresh = (price: PriceEvent) => Date.now() / 1000 - price.at <= PRICE_STALE_SECONDS;

/** The latest quote, or null if none has arrived or it has gone stale. */
export function currentPrice(): PriceEvent | null {
  return current && isFresh(current) ? current : null;
}

/** Subscribe to fresh quotes; fires immediately when one is already known. */
export function onPrice(fn: (price: PriceEvent) => void): () => void {
  listeners.add(fn);
  if (current) fn(current);
  return () => listeners.delete(fn);
}

/** Feed hook: records `price` events and ignores everything else. */
export function notePrice(event: GroveEvent): void {
  if (event.type !== "price" || !isFresh(event)) return;
  current = event;
  for (const fn of listeners) fn(event);
}

/** Test seam. */
export function resetPrice(): void {
  current = null;
  listeners.clear();
}

/** "$0.86", "$12.40", "$1,234"; sub-dime prices keep four places. */
export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd)) return "$—";
  // decided on the rounded value, so 999.996 reads "$1,000", not "$1,000.00"
  const digits = usd >= 999.995 ? 0 : usd >= 0.1 ? 2 : 4;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export type Trend = "up" | "down" | "flat";

/** Direction of a 24 h change, with a dead band so ±0.04% reads as flat. */
export function trendOf(change24h: number | null): Trend {
  if (change24h === null || Math.abs(change24h) < 0.05) return "flat";
  return change24h > 0 ? "up" : "down";
}

/** "▲2.4%", "▼0.8%", "—" (unknown) or "±0.0%" (flat). */
export function formatChange(change24h: number | null): string {
  if (change24h === null || !Number.isFinite(change24h)) return "—";
  const trend = trendOf(change24h);
  const mark = trend === "up" ? "▲" : trend === "down" ? "▼" : "±";
  return `${mark}${Math.abs(change24h).toFixed(1)}%`;
}

/** USD value of a mojo amount at `usd` per XCH (float precision is plenty for display). */
export function mojosToUsd(mojos: string, usd: number): number {
  return (Number(mojos) / 1e12) * usd;
}

/** "≈ $1.29" for amounts worth showing; "≈ <$0.01" for dust. */
export function formatUsdEstimate(value: number): string {
  if (value > 0 && value < 0.01) return "≈ <$0.01";
  const digits = value >= 1000 ? 0 : 2;
  return `≈ $${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
