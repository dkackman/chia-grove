import { expect, test } from "vitest";
import { BlockLinkTracker, readLinkHeight } from "../src/ui/deep-link.js";

test("readLinkHeight prefers height, falls back to block, rejects junk", () => {
  expect(readLinkHeight("?height=12&block=34")).toBe(12);
  expect(readLinkHeight("?block=34")).toBe(34);
  expect(readLinkHeight("?theme=grove")).toBeNull();
  for (const bad of ["-1", "1.5", "", "abc"]) {
    expect(readLinkHeight(`?height=${bad}`)).toBeNull();
    expect(readLinkHeight(`?block=${bad}`)).toBeNull();
  }
});

test("a linked block seen during the replay is focused once caught up", () => {
  const link = new BlockLinkTracker(100);
  expect(link.noteBlock(99)).toBeNull();
  expect(link.noteBlock(100)).toBeNull(); // defers until the replay has drained
  expect(link.noteBlock(101)).toBeNull();
  expect(link.caughtUp()).toEqual({ kind: "focus", height: 100 });
  expect(link.caughtUp()).toBeNull(); // resolved once
});

test("a linked block older than the replay is reported missing", () => {
  const link = new BlockLinkTracker(100);
  link.noteBlock(150);
  link.noteBlock(151);
  expect(link.caughtUp()).toEqual({ kind: "missing", height: 100 });
});

test("a future block waits, then is focused when it arrives live", () => {
  const link = new BlockLinkTracker(200);
  link.noteBlock(150);
  expect(link.caughtUp()).toBeNull();
  expect(link.noteBlock(199)).toBeNull();
  expect(link.noteBlock(200)).toEqual({ kind: "focus", height: 200 });
  expect(link.noteBlock(200)).toBeNull();
});

test("no link, or a cleared one, never resolves", () => {
  const none = new BlockLinkTracker(null);
  expect(none.noteBlock(1)).toBeNull();
  expect(none.caughtUp()).toBeNull();
  const cleared = new BlockLinkTracker(5);
  cleared.noteBlock(5);
  cleared.clear();
  expect(cleared.caughtUp()).toBeNull();
});
