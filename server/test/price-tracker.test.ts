import { expect, test, vi } from "vitest";
import type { PriceEvent } from "@grove/shared";
import { PriceTracker, parseCoingecko } from "../src/ingest/price-tracker.js";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

test("parseCoingecko reads usd and 24h change", () => {
  expect(parseCoingecko({ chia: { usd: 0.86, usd_24h_change: -2.4 } }, 100)).toEqual({
    type: "price",
    usd: 0.86,
    change24h: -2.4,
    at: 100,
  });
});

test("parseCoingecko tolerates a missing change and rejects bad prices", () => {
  expect(parseCoingecko({ chia: { usd: 1.2 } }, 1)?.change24h).toBeNull();
  expect(parseCoingecko({ chia: { usd: "1.2" } }, 1)).toBeNull();
  expect(parseCoingecko({ chia: { usd: 0 } }, 1)).toBeNull();
  expect(parseCoingecko({}, 1)).toBeNull();
  expect(parseCoingecko(null, 1)).toBeNull();
});

test("poll publishes a quote stamped with the current time", async () => {
  const seen: PriceEvent[] = [];
  const tracker = new PriceTracker({
    onPrice: (e) => seen.push(e),
    fetchImpl: () => json({ chia: { usd: 0.9, usd_24h_change: 3 } }),
    now: () => 5_000_500,
  });
  await tracker.poll();
  expect(seen).toEqual([{ type: "price", usd: 0.9, change24h: 3, at: 5000 }]);
});

test("poll rejects on an HTTP error or unusable body without publishing", async () => {
  const onPrice = vi.fn();
  await expect(
    new PriceTracker({ onPrice, fetchImpl: () => json({}, 429) }).poll()
  ).rejects.toThrow("429");
  await expect(new PriceTracker({ onPrice, fetchImpl: () => json({}) }).poll()).rejects.toThrow();
  expect(onPrice).not.toHaveBeenCalled();
});

test("start with a non-positive interval never fetches", () => {
  const fetchImpl = vi.fn();
  new PriceTracker({ onPrice: () => {}, fetchImpl, intervalMs: 0 }).start();
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("stop() then start() while a fetch is in flight leaves a single poll loop", async () => {
  vi.useFakeTimers();
  try {
    const pending: Array<() => void> = [];
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) =>
          pending.push(() => resolve(new Response(JSON.stringify({ chia: { usd: 1 } }))))
        )
    );
    const tracker = new PriceTracker({ onPrice: () => {}, fetchImpl, intervalMs: 1000 });
    tracker.start(); // fetch #1, still in flight
    tracker.stop();
    tracker.start(); // fetch #2
    for (const resolve of pending.splice(0)) resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    for (const resolve of pending.splice(0)) resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // one loop rescheduled, not two
    tracker.stop();
  } finally {
    vi.useRealTimers();
  }
});
