import { afterEach, expect, test } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { GroveEvent, SproutEvent } from "@grove/shared";
import { HistoryStore } from "../src/web/history-store.js";
import type { MediaEntry } from "../src/web/media-index.js";

const dirs: string[] = [];
const tempPath = () => {
  const dir = mkdtempSync(join(tmpdir(), "history-"));
  dirs.push(dir);
  return join(dir, "history.sqlite");
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const block = (height: number): GroveEvent => ({
  type: "block",
  height,
  headerHash: `h${height}`,
  timestamp: 1000 + height,
  spendCount: 1,
  fees: "0",
});
const nft = (height: number, launcherId: string): SproutEvent => ({
  type: "sprout",
  kind: "nft",
  height,
  coinId: `c${height}${launcherId}`,
  amount: "1",
  launcherId,
  mediaKind: "image",
});
const art = (id: string): MediaEntry => ({ url: `https://art/${id}.png`, kind: "image" });
const mediaOf = (id: string) => art(id);

test("appended events and their NFT media round-trip, oldest first", () => {
  const path = tempPath();
  const store = HistoryStore.open(path, 100)!;
  store.append([block(1), nft(1, "L1"), block(2)], mediaOf);
  store.close();
  const loaded = HistoryStore.open(path, 100)!.load();
  expect(loaded.events).toEqual([block(1), nft(1, "L1"), block(2)]);
  expect(loaded.media).toEqual([["L1", art("L1")]]);
});

test("trims to capacity, and media of trimmed events is pruned on load", () => {
  const path = tempPath();
  const store = HistoryStore.open(path, 3)!;
  store.append([nft(1, "OLD"), block(2)], mediaOf);
  store.append([block(3), block(4)], mediaOf);
  const loaded = store.load();
  expect(loaded.events).toEqual([block(2), block(3), block(4)]);
  expect(loaded.media).toEqual([]);
});

test("a file from another protocol version loads empty", () => {
  const path = tempPath();
  const old = HistoryStore.open(path, 10, { protocol: 6 })!;
  old.append([block(1)], mediaOf);
  old.close();
  expect(HistoryStore.open(path, 10, { protocol: 7 })!.load().events).toEqual([]);
});

test("garbage at the path is moved aside and a fresh store opens", () => {
  const path = tempPath();
  writeFileSync(path, "this is not a database, just some bytes ".repeat(200));
  const store = HistoryStore.open(path, 10);
  expect(store).not.toBeNull();
  expect(store!.load().events).toEqual([]);
  store!.append([block(9)], mediaOf);
  expect(store!.load().events).toEqual([block(9)]);
  const dir = join(path, "..");
  expect(readdirSync(dir).some((f) => f.startsWith("history.sqlite.corrupt-"))).toBe(true);
});

test("a row that won't parse is skipped, not fatal", () => {
  const path = tempPath();
  const store = HistoryStore.open(path, 10)!;
  store.append([block(1), block(2)], mediaOf);
  store.close();
  const db = new DatabaseSync(path);
  db.exec("UPDATE events SET json = '{broken' WHERE seq = (SELECT MIN(seq) FROM events)");
  db.close();
  expect(HistoryStore.open(path, 10)!.load().events).toEqual([block(2)]);
});

test("append after close, and clear, never throw", () => {
  const path = tempPath();
  const store = HistoryStore.open(path, 10)!;
  store.append([block(1)], mediaOf);
  store.clear();
  expect(store.load().events).toEqual([]);
  store.close();
  expect(() => store.append([block(2)], mediaOf)).not.toThrow();
});

test("a blocked sprout drops its launcher's saved art", () => {
  const store = HistoryStore.open(tempPath(), 100)!;
  store.append([nft(1, "L1")], mediaOf);
  store.append([{ ...nft(2, "L1"), mediaFilter: "blocked" }], () => undefined);
  expect(store.load().media).toEqual([]);
});

test("damage inside the event pages is found at open, moved aside, and the next start is clean", () => {
  const path = tempPath();
  const store = HistoryStore.open(path, 10000)!;
  for (let i = 0; i < 40; i++) {
    store.append(
      Array.from({ length: 50 }, (_, j) => nft(i * 50 + j, `L${i}-${j}`)),
      mediaOf
    );
  }
  store.close();
  const bytes = readFileSync(path);
  bytes.fill(0xab, Math.floor(bytes.length / 2), Math.floor(bytes.length / 2) + 16384);
  writeFileSync(path, bytes);
  const reopened = HistoryStore.open(path, 10000)!;
  expect(readdirSync(dirname(path)).some((f) => f.includes(".corrupt-"))).toBe(true);
  expect(reopened.load().events).toEqual([]);
  reopened.append([block(1)], mediaOf);
  expect(reopened.load().events).toEqual([block(1)]);
});

test("a v7 file loads under v8 (v8 only adds optional fields); v6 and v9 load empty", () => {
  const rows = (from: number, to: number) => {
    const path = tempPath();
    const old = HistoryStore.open(path, 10, { protocol: from })!;
    old.append([block(1)], mediaOf);
    old.close();
    return HistoryStore.open(path, 10, { protocol: to })!.load().events;
  };
  expect(rows(7, 8)).toEqual([block(1)]);
  expect(rows(6, 8)).toEqual([]);
  expect(rows(9, 8)).toEqual([]);
});
