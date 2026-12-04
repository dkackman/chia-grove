import { expect, test } from "vitest";
import type { BlockEvent, GroveEvent, SproutEvent } from "@grove/shared";
import { advanceCursor, resumeSnapshot, type FeedCursor } from "../src/net/resume.js";

const block = (height: number, hash = `h${height}`): BlockEvent => ({
  type: "block",
  height,
  headerHash: hash,
  timestamp: 1,
  spendCount: 1,
  fees: "0",
});
const sprout = (height: number, n: number): SproutEvent => ({
  type: "sprout",
  kind: "xch",
  height,
  coinId: `${height}-${n}`,
  amount: "1",
});
const ambient: GroveEvent = {
  type: "ambient",
  peakHeight: 1,
  mempoolSize: 1,
  mempoolCost: "0",
  mempoolFees: "0",
  netspace: "0",
};
const price: GroveEvent = { type: "price", usd: 1, change24h: null, at: 1 };

const cursorAfter = (events: GroveEvent[]): FeedCursor | null =>
  events.reduce<FeedCursor | null>(advanceCursor, null);

test("the first snapshot passes through untouched", () => {
  const events = [block(1), sprout(1, 0)];
  expect(resumeSnapshot(events, null)).toBe(events);
});

test("a reconnect resumes right after what was already dispatched", () => {
  const seen = [block(1), sprout(1, 0), block(2), sprout(2, 0), ambient, price];
  const snapshot = [...seen.slice(0, 4), sprout(2, 1), block(3), sprout(3, 0), ambient, price];
  expect(resumeSnapshot(snapshot, cursorAfter(seen))).toEqual([
    sprout(2, 1),
    block(3),
    sprout(3, 0),
    ambient,
    price,
  ]);
});

test("a reorg that happened while disconnected still comes through", () => {
  const seen = [block(1), block(2), sprout(2, 0)];
  const reorg: GroveEvent = { type: "reorg", forkHeight: 2 };
  const snapshot = [...seen, reorg, block(2, "h2b"), sprout(2, 9)];
  expect(resumeSnapshot(snapshot, cursorAfter(seen))).toEqual([
    reorg,
    block(2, "h2b"),
    sprout(2, 9),
  ]);
});

test("when our block aged out, only newer history is kept and old reorgs are dropped", () => {
  const cursor = cursorAfter([block(50), sprout(50, 0)]);
  const snapshot: GroveEvent[] = [
    block(60),
    sprout(60, 0),
    { type: "reorg", forkHeight: 55 },
    block(49),
    { type: "content-flag", launcherId: "aa", mediaFilter: "sensitive" },
    ambient,
  ];
  // the aged-out case can't tell new from old precisely, so it keys on height
  expect(resumeSnapshot(snapshot, cursor)).toEqual([
    block(60),
    sprout(60, 0),
    { type: "content-flag", launcherId: "aa", mediaFilter: "sensitive" },
    ambient,
  ]);
});

test("ambient and price never advance the cursor", () => {
  const c = cursorAfter([block(1), ambient, price, sprout(1, 0)]);
  expect(c).toEqual({ blockHash: "h1", blockHeight: 1, after: 1 });
});
