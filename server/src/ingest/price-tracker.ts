import type { PriceEvent } from "@grove/shared";
import { log } from "../logger.js";

const COINGECKO_URL =
  "https://api.coingecko.com/api/v3/simple/price?ids=chia&vs_currencies=usd&include_24hr_change=true";
// CoinGecko's public tier allows a few calls a minute; one every two minutes
// for the whole server (every client shares it) stays far under that.
const DEFAULT_INTERVAL_MS = 2 * 60 * 1000;
const RETRY_MAX_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export interface PriceTrackerOptions {
  onPrice: (event: PriceEvent) => void;
  fetchImpl?: typeof fetch;
  intervalMs?: number;
  timeoutMs?: number;
  url?: string;
  now?: () => number;
}

/** Parse CoinGecko's `simple/price` payload; null if it's missing or malformed. */
export function parseCoingecko(body: unknown, at: number): PriceEvent | null {
  const chia = (body as { chia?: { usd?: unknown; usd_24h_change?: unknown } } | null)?.chia;
  const usd = chia?.usd;
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) return null;
  const change = chia?.usd_24h_change;
  return {
    type: "price",
    usd,
    change24h: typeof change === "number" && Number.isFinite(change) ? change : null,
    at,
  };
}

/**
 * Polls the XCH/USD spot price and hands each fresh quote to `onPrice`. A
 * failure backs off (doubling, capped) and never throws; the last good quote
 * simply stays sticky in the Hub until a new one arrives.
 */
export class PriceTracker {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private stopped = true;
  private generation = 0; // bumped by start/stop, so a stale loop never reschedules
  private readonly fetchImpl: typeof fetch;
  private readonly intervalMs: number;
  private readonly timeoutMs: number;
  private readonly url: string;
  private readonly now: () => number;

  constructor(private readonly opts: PriceTrackerOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.intervalMs = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
    this.url = opts.url ?? COINGECKO_URL;
    this.now = opts.now ?? Date.now;
  }

  /** Starts polling; an interval of 0 or less disables the tracker. */
  start(): void {
    if (this.intervalMs <= 0 || !this.stopped) return;
    this.stopped = false;
    void this.tick(++this.generation);
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** One fetch; resolves the published quote, or null on failure. Public for tests. */
  async poll(): Promise<PriceEvent | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.url, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`price API ${res.status}`);
      const event = parseCoingecko(await res.json(), Math.floor(this.now() / 1000));
      if (!event) throw new Error("price API returned no usable quote");
      this.opts.onPrice(event);
      return event;
    } finally {
      clearTimeout(timer);
    }
  }

  private async tick(generation: number): Promise<void> {
    let delay = this.intervalMs;
    try {
      await this.poll();
      this.failures = 0;
    } catch (err) {
      delay = Math.min(RETRY_MAX_MS, this.intervalMs * 2 ** ++this.failures);
      log.warn(
        { err: err instanceof Error ? err.message : String(err), retryInMs: delay },
        "price fetch failed"
      );
    }
    if (this.stopped || generation !== this.generation) return;
    this.timer = setTimeout(() => void this.tick(generation), delay);
    this.timer.unref?.();
  }
}
