import { expect, test } from "vitest";
import type { GroveEvent, SproutEvent } from "@grove/shared";
import { restoreHistory, resumePoint } from "../src/web/history-restore.js";
import { MediaIndex, type MediaEntry } from "../src/web/media-index.js";

const block = (height: number, hash = `h${height}`): GroveEvent => ({
  type: "block",
  height,
  headerHash: hash,
  timestamp: 1000 + height,
  spendCount: 1,
  fees: "0",
});
const nft = (launcherId: string): SproutEvent => ({
  type: "sprout",
  kind: "nft",
  height: 1,
  coinId: `c${launcherId}`,
  amount: "1",
  launcherId,
  mediaKind: "image",
});
const art = (id: string): MediaEntry => ({ url: `https://art/${id}.png`, kind: "image" });

test("resumePoint: the last block, with every surviving block's hash", () => {
  const point = resumePoint([block(3), block(4), block(5)]);
  expect(point?.lastHeight).toBe(5);
  expect([...point!.known]).toEqual([
    [3, "h3"],
    [4, "h4"],
    [5, "h5"],
  ]);
});

test("resumePoint: a reorg drops the orphans and the replacement counts", () => {
  const point = resumePoint([
    block(3),
    block(4),
    block(5),
    { type: "reorg", forkHeight: 4 },
    block(4, "h4b"),
  ]);
  expect(point?.lastHeight).toBe(4);
  expect(point!.known.get(4)).toBe("h4b");
  expect(point!.known.has(5)).toBe(false);
});

test("resumePoint: no blocks, no resume", () => {
  expect(resumePoint([])).toBeNull();
  expect(resumePoint([nft("L")])).toBeNull();
  expect(resumePoint([block(3), { type: "reorg", forkHeight: 0 }])).toBeNull();
});

test("restoreHistory: art comes back, but today's verdicts win", () => {
  const media = new MediaIndex(100);
  const verdicts: Record<string, "ok" | "sensitive" | "blocked"> = {
    OK: "ok",
    SENS: "sensitive",
    BLOCK: "blocked",
  };
  const events = restoreHistory(
    {
      events: [block(1), nft("OK"), nft("SENS"), nft("BLOCK"), nft("NEW")],
      media: [
        ["OK", art("OK")],
        ["SENS", art("SENS")],
        ["BLOCK", art("BLOCK")],
        ["NEW", art("NEW")],
      ],
    },
    { media, verdict: (id) => verdicts[id] }
  );
  const byId = (id: string) =>
    events.find((e) => e.type === "sprout" && e.launcherId === id) as SproutEvent;
  expect(byId("OK").mediaFilter).toBeUndefined();
  expect(byId("SENS").mediaFilter).toBe("sensitive");
  expect(byId("BLOCK").mediaFilter).toBe("blocked");
  expect(byId("NEW").mediaFilter).toBeUndefined(); // no verdict yet: as live ingest, fail open
  expect(media.get("OK")).toEqual(art("OK"));
  expect(media.get("BLOCK")).toBeUndefined(); // blocked art is unreachable, as live
  expect(events[0]).toEqual(block(1));
});
