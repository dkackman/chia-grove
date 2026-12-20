import { describe, expect, test } from "vitest";
import type { BlockEvent, GroveEvent, SproutEvent } from "@grove/shared";
import {
  asReplayed,
  MAX_GAP_S,
  MIN_GAP_S,
  planReplay,
  readReplayParam,
  ReplayGate,
  withReplayParam,
} from "../src/net/replay.js";

const NOW = 1_800_000_000; // newest block's timestamp in these fixtures

const block = (height: number, timestamp: number, extra: Partial<BlockEvent> = {}): BlockEvent => ({
  type: "block",
  height,
  headerHash: `h${height}`,
  timestamp,
  spendCount: 1,
  fees: "0",
  ...extra,
});
const sprout = (height: number, launcherId?: string): SproutEvent => ({
  type: "sprout",
  kind: launcherId ? "nft" : "xch",
  height,
  coinId: `c${height}${launcherId ?? ""}`,
  amount: "1",
  ...(launcherId ? { launcherId } : {}),
});
const ambient: GroveEvent = {
  type: "ambient",
  peakHeight: 1,
  mempoolSize: 1,
  mempoolCost: "1",
  mempoolFees: "0",
  netspace: "1",
};
const heights = (events: GroveEvent[]) =>
  events.filter((e): e is BlockEvent => e.type === "block").map((e) => e.height);

describe("planReplay", () => {
  test("blocks older than the hour are backdrop; the hour becomes one step per block", () => {
    const events = [
      block(1, NOW - 7200),
      sprout(1),
      block(2, NOW - 3000),
      sprout(2),
      sprout(2),
      block(3, NOW - 2960),
      block(4, NOW),
    ];
    const { backdrop, steps } = planReplay(events);
    expect(heights(backdrop)).toEqual([1]);
    expect(backdrop).toHaveLength(2);
    expect(steps.map((s) => heights(s.events))).toEqual([[2], [3], [4]]);
    expect(steps[0].events).toHaveLength(3); // block 2 and its two sprouts
    expect(steps[0].at).toBe(0);
    expect(steps[1].at).toBeCloseTo(40 / 40); // a 40 s gap at 40×
    expect(steps[2].at).toBeCloseTo(1 + MAX_GAP_S); // 2960 s gap clamps to the max
    expect(steps[1].blockTime).toBe(NOW - 2960);
  });

  test("sticky ambient and price ride in the backdrop, wherever they sit", () => {
    const price: GroveEvent = { type: "price", usd: 1, change24h: 0, at: NOW };
    const { backdrop, steps } = planReplay([block(1, NOW - 10), sprout(1), ambient, price]);
    expect(backdrop).toEqual([ambient, price]);
    expect(steps[0].events).toEqual([block(1, NOW - 10), sprout(1)]);
  });

  test("a reorg's older replacement block still moves forward (gaps clamp at the minimum)", () => {
    const reorg: GroveEvent = { type: "reorg", forkHeight: 3 };
    const { steps } = planReplay([
      block(2, NOW - 100),
      block(3, NOW - 50),
      reorg,
      block(3, NOW - 60),
      block(4, NOW),
    ]);
    const ats = steps.map((s) => s.at);
    for (let i = 1; i < ats.length; i++)
      expect(ats[i] - ats[i - 1]).toBeGreaterThanOrEqual(MIN_GAP_S - 1e-9);
    expect(steps[1].events.at(-1)).toEqual(reorg); // stays in order, ahead of its replacement
  });

  test("a content flag is stamped onto its sprout up front, or moved to the backdrop", () => {
    const flag = (launcherId: string): GroveEvent => ({
      type: "content-flag",
      launcherId,
      mediaFilter: "sensitive",
    });
    const { backdrop, steps } = planReplay([
      block(1, NOW - 7200),
      sprout(1, "old"),
      block(2, NOW - 30),
      sprout(2, "new"),
      flag("new"),
      flag("old"),
      flag("unknown"),
    ]);
    const stamped = steps[0].events[1] as SproutEvent;
    expect(stamped.mediaFilter).toBe("sensitive");
    expect(steps[0].events.some((e) => e.type === "content-flag")).toBe(false);
    // every flag still dispatches up front: other sprouts of the NFT may already be on screen
    expect(backdrop.filter((e) => e.type === "content-flag")).toHaveLength(3);
  });

  test("a flag stamps every held sprout of its NFT and still dispatches (backdrop + window)", () => {
    const flag: GroveEvent = { type: "content-flag", launcherId: "L", mediaFilter: "sensitive" };
    const { backdrop, steps } = planReplay([
      block(1, NOW - 7200),
      sprout(1, "L"),
      block(2, NOW - 60),
      sprout(2, "L"),
      block(3, NOW),
      sprout(3, "L"),
      flag,
    ]);
    expect(backdrop).toContainEqual(flag); // filters the backdrop's sprout, already shown
    const held = steps.flatMap((s) => s.events).filter((e) => e.type === "sprout");
    expect(held.map((e) => (e as SproutEvent).mediaFilter)).toEqual(["sensitive", "sensitive"]);
  });

  test("no blocks, or a newest block over an hour old, still plays its last hour", () => {
    expect(planReplay([ambient])).toEqual({ backdrop: [ambient], steps: [] });
    const { steps } = planReplay([block(1, NOW - 99_999), block(2, NOW - 99_990)]);
    expect(steps).toHaveLength(2); // the window is anchored on the newest block, not the clock
  });
});

describe("asReplayed", () => {
  test("a replayed block reads as live and drops its stale mempool numbers", () => {
    const b = block(5, NOW - 3000, { mempoolIncluded: 4, mempoolRemaining: 9 });
    const r = asReplayed(b, NOW + 100, false) as BlockEvent;
    expect(r.timestamp).toBe(NOW + 95);
    expect("mempoolIncluded" in r).toBe(false);
    expect("mempoolRemaining" in r).toBe(false);
    expect(b.timestamp).toBe(NOW - 3000); // not mutated
  });
  test("the final block keeps its real time (the board's LAST BLOCK stays honest)", () => {
    const r = asReplayed(block(5, NOW - 30), NOW, true) as BlockEvent;
    expect(r.timestamp).toBe(NOW - 30);
  });
  test("a final block too old for the themes' live gate is rewritten, so it still lands live", () => {
    const r = asReplayed(block(5, NOW - 110), NOW, true) as BlockEvent;
    expect(r.timestamp).toBe(NOW - 5);
  });
  test("other events pass unchanged", () =>
    expect(asReplayed(sprout(1), NOW, false)).toEqual(sprout(1)));
});

describe("ReplayGate", () => {
  const plan = () =>
    planReplay([block(1, NOW - 80), sprout(1), block(2, NOW - 40), block(3, NOW)]).steps;

  test("releases each step when due, in order, and reports the block time", () => {
    const gate = new ReplayGate(plan());
    expect(heights(gate.tick(0, NOW))).toEqual([1]);
    expect(gate.blockTime).toBe(NOW - 80);
    expect(heights(gate.tick(0.5, NOW))).toEqual([]);
    expect(heights(gate.tick(0.6, NOW))).toEqual([2]);
    expect(heights(gate.tick(5, NOW))).toEqual([3]);
    expect(gate.done).toBe(true);
  });

  test("the last step keeps its real timestamp; earlier ones are rewritten", () => {
    const gate = new ReplayGate(plan());
    const released = [...gate.tick(0, NOW + 50), ...gate.tick(10, NOW + 50)];
    const blocks = released.filter((e): e is BlockEvent => e.type === "block");
    expect(blocks.map((b) => b.timestamp)).toEqual([NOW + 45, NOW + 45, NOW]);
  });

  test("live ambient passes through; live blocks queue behind the replay as steps", () => {
    const gate = new ReplayGate(plan());
    gate.tick(0, NOW);
    const through = gate.addLive([ambient, block(4, NOW + 52), sprout(4)]);
    expect(through).toEqual([ambient]);
    expect(gate.remaining).toBe(3);
    const rest = [...gate.tick(5, NOW + 60), ...gate.tick(5, NOW + 60), ...gate.tick(5, NOW + 60)];
    expect(heights(rest)).toEqual([2, 3, 4]);
    const live = rest.find((e) => e.type === "block" && e.height === 4) as BlockEvent;
    expect(live.timestamp).toBe(NOW + 52); // a real live block keeps its own time
  });

  test("a live content flag passes at once and stamps its still-held sprout", () => {
    const gate = new ReplayGate(
      planReplay([block(1, NOW - 80), block(2, NOW - 40), sprout(2, "L"), block(3, NOW)]).steps
    );
    gate.tick(0, NOW);
    const flag: GroveEvent = { type: "content-flag", launcherId: "L", mediaFilter: "sensitive" };
    expect(gate.addLive([flag])).toEqual([flag]); // art already on screen is filtered now
    const rest = [...gate.tick(5, NOW), ...gate.tick(5, NOW)];
    const nft = rest.find((e) => e.type === "sprout") as SproutEvent;
    expect(nft.mediaFilter).toBe("sensitive"); // and art still held lands filtered
  });

  test("a live block held behind the replay lands live, without stale mempool numbers", () => {
    const gate = new ReplayGate(plan());
    gate.tick(0, NOW);
    gate.addLive([
      block(4, NOW + 1, { mempoolIncluded: 7, mempoolRemaining: 3 }),
      block(5, NOW + 2),
    ]);
    const rest = [
      ...gate.tick(5, NOW + 200),
      ...gate.tick(5, NOW + 200),
      ...gate.tick(5, NOW + 200),
    ];
    const b4 = rest.find((e) => e.type === "block" && e.height === 4) as BlockEvent;
    expect(b4.timestamp).toBe(NOW + 195); // held ~200 s: rewritten so it still lands live
    expect("mempoolIncluded" in b4).toBe(false);
  });

  test("skip hands back everything left, unrewritten", () => {
    const gate = new ReplayGate(plan());
    gate.tick(0, NOW);
    gate.addLive([block(4, NOW + 52)]);
    const rest = gate.skip();
    expect(heights(rest)).toEqual([2, 3, 4]);
    expect((rest[0] as BlockEvent).timestamp).toBe(NOW - 40);
    expect(gate.done).toBe(true);
  });
});

test("?replay=1 round-trips through the URL", () => {
  expect(readReplayParam("?replay=1")).toBe(true);
  expect(readReplayParam("?theme=farm")).toBe(false);
  const on = withReplayParam("https://x.test/?theme=farm", true);
  expect(new URL(on).searchParams.get("replay")).toBe("1");
  expect(new URL(withReplayParam(on, false)).searchParams.has("replay")).toBe(false);
  expect(new URL(withReplayParam(on, false)).searchParams.get("theme")).toBe("farm");
});
