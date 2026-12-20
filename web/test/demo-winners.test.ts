import { expect, test, vi } from "vitest";
import type { BlockEvent, GroveEvent } from "@grove/shared";

const blocks = (events: GroveEvent[]): BlockEvent[] =>
  events.filter((e): e is BlockEvent => e.type === "block");

/** A fresh demo module whose PRNG is seeded from a pinned Math.random. */
async function demoSeeded(value: number) {
  vi.resetModules();
  const spy = vi.spyOn(Math, "random").mockReturnValue(value);
  const demo = await import("../src/net/demo.js");
  spy.mockRestore();
  return demo;
}

test("winners don't shift the demo's own data: the same seed gives the same blocks as before", async () => {
  const demo = await demoSeeded(0.25);
  const b = blocks(demo.demoBacklog(7_000_000, 1_800_000_000));
  // recorded from the demo before winners existed
  expect([b[0]!.headerHash, b[0]!.spendCount, b[0]!.fees]).toEqual([
    "4948312bcb50d508ac2549a6a0536fa04d6b176f0133cbddd8a00546122250b3",
    37,
    "631151815",
  ]);
  expect([b[89]!.headerHash, b[89]!.spendCount]).toEqual([
    "b4a5929239331ee4fbc2c62f49ea44ec0ead4a2f4462acd6483fc7e46d30caef",
    2,
  ]);
});

test("every demo block names its own winner, from a handful of farms with one solo", async () => {
  const demo = await demoSeeded(0.25);
  const b = blocks(demo.demoBacklog(7_000_000, 1_800_000_000));
  for (const block of b) {
    expect(block.rewards).toHaveLength(1);
    expect(block.rewards![0]!.height).toBe(block.height);
    expect(block.rewards![0]!.farmer).toMatch(/^[0-9a-f]{64}$/);
  }
  const farms = new Set(b.map((x) => x.rewards![0]!.pool));
  expect(farms.size).toBeGreaterThan(2);
  expect(farms.size).toBeLessThanOrEqual(8);
  const soloFarms = new Set(
    b.filter((x) => x.rewards![0]!.farmer === x.rewards![0]!.pool).map((x) => x.rewards![0]!.pool)
  );
  expect(soloFarms.size).toBeLessThanOrEqual(1);
});
