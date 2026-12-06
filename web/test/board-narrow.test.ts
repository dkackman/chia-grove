import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import {
  NARROW_COLS,
  blockRowText,
  isNarrowAspect,
  narrowRowText,
  sameViewRow,
  toDisplayRows,
  toViewRows,
  viewRowAt,
} from "../src/themes/board/rows.js";
import { narrowBlockLines, narrowStatusText } from "../src/themes/board/header.js";

const spend = (over: Partial<SproutEvent>): SproutEvent => ({
  type: "sprout",
  kind: "xch",
  height: 100,
  coinId: "aa".repeat(32),
  amount: "1000000000000",
  ...over,
});

const events: SproutEvent[] = [
  spend({ height: 101 }),
  spend({ height: 101, amount: "2500000000000" }),
  spend({ height: 101, kind: "cat", assetId: "c1", catTicker: "sbx", amount: "217789078200" }),
  spend({ height: 101, kind: "nft", mint: true }),
  spend({ height: 100, kind: "did" }),
  spend({ height: 100, kind: "nft" }),
];

test("an upright phone is narrow; landscape and squarish windows are not", () => {
  expect(isNarrowAspect(430 / 900)).toBe(true);
  expect(isNarrowAspect(0.79)).toBe(true);
  expect(isNarrowAspect(1)).toBe(false);
  expect(isNarrowAspect(16 / 9)).toBe(false);
});

test("the wide view is the display rows, one to one", () => {
  const rows = toDisplayRows(events);
  const view = toViewRows(rows, false);
  expect(view).toHaveLength(rows.length);
  view.forEach((v, i) => expect(v).toEqual({ type: "spend", row: rows[i], index: i }));
});

test("the narrow view introduces each block with a line counting its spends", () => {
  const rows = toDisplayRows(events);
  const view = toViewRows(rows, true);
  expect(view.map((v) => v.type)).toEqual([
    "block",
    "spend",
    "spend",
    "spend",
    "block",
    "spend",
    "spend",
  ]);
  expect(view[0]).toEqual({ type: "block", height: 101, spends: 4 }); // 2 xch + 1 cat + 1 nft
  expect(view[4]).toEqual({ type: "block", height: 100, spends: 2 });
  // spend lines keep their index into the display rows
  const spends = view.flatMap((v) => (v.type === "spend" ? [v.index] : []));
  expect(spends).toEqual(rows.map((_, i) => i));
});

test("view lines keep their identity across a rebuild", () => {
  const rows = toDisplayRows(events);
  const a = toViewRows(rows, true);
  const b = toViewRows(rows, true);
  a.forEach((line, i) => expect(sameViewRow(line, b[i])).toBe(true));
  expect(sameViewRow(a[0], b[4])).toBe(false); // different blocks
  expect(sameViewRow(a[0], b[1])).toBe(false); // block line vs spend line
  expect(sameViewRow(a[1], b[2])).toBe(false);
});

test("narrow lines are exactly NARROW_COLS wide", () => {
  const rows = toDisplayRows(events);
  for (const row of rows) expect(narrowRowText(row)).toHaveLength(NARROW_COLS);
  for (const [h, n] of [
    [7000001, 22],
    [12345678, 1],
    [7000001, 1600],
  ])
    expect(blockRowText(h, n)).toHaveLength(NARROW_COLS);
});

test("narrow lines read type, asset, amount; a mint's star takes the amount field", () => {
  const [xch, cat, mint, nft, did] = toDisplayRows(events);
  expect(narrowRowText(xch)).toBe("XCH -                3.5");
  expect(narrowRowText(cat)).toBe("CAT SBX      217789078.2");
  expect(narrowRowText(mint)).toBe("NFT MINT           ★ NEW");
  expect(narrowRowText(nft)).toBe("NFT TRANSFER           -");
  expect(narrowRowText(did)).toBe("DID PROFILE            -");
  expect(blockRowText(7000001, 22)).toBe("7000001▸       22 SPENDS");
  expect(blockRowText(7000001, 1)).toBe("7000001▸         1 SPEND");
});

test("the narrow status line sheds words before it would truncate", () => {
  expect(narrowStatusText("live", "07:55:40", 3)).toBe("07:55:40 LIVE · 0:03 AGO");
  expect(narrowStatusText("live", "07:55:40", 603)).toBe("07:55:40 LIVE 10:03 AGO");
  expect(narrowStatusText("live", "07:55:40", 3603)).toBe("07:55:40 LIVE 1:00:03");
  expect(narrowStatusText("live", "07:55:40", null)).toBe("07:55:40 LIVE");
  expect(narrowStatusText("history", "07:55:40")).toBe("07:55:40 ★ HISTORY");
  expect(narrowStatusText("detail", "07:55:40")).toBe("07:55:40 ★ BLOCK DETAIL");
  for (const s of [0, 59, 600, 3599, 3600, 86400, 999999])
    expect(narrowStatusText("live", "07:55:40", s).length).toBeLessThanOrEqual(NARROW_COLS);
});

test("the narrow header stacks a block's height, spends and fees", () => {
  expect(narrowBlockLines(7000001, "loaded", 22, "745000000")).toEqual([
    "BLOCK 7000001",
    "22 SPENDS",
    "0.000745 XCH FEES",
  ]);
  expect(narrowBlockLines(7000001, "loaded", 1, "0")[1]).toBe("1 SPEND");
  expect(narrowBlockLines(7000001, "empty", 0, "0")).toEqual([
    "BLOCK 7000001",
    "NO SPENDS THIS BLOCK",
    "",
  ]);
  expect(narrowBlockLines(7000001, "loading", 0, "0")[1]).toBe("LOADING...");
  expect(narrowBlockLines(7000001, "error", 0, "0")[1]).toBe("COULD NOT LOAD");
  // a huge fee total still fits
  for (const line of narrowBlockLines(12345678, "loaded", 1600, "123456789012345678901234"))
    expect(line.length).toBeLessThanOrEqual(NARROW_COLS);
});

test("the narrow board's top row sticks to the block it is scrolled into", () => {
  const view = toViewRows(toDisplayRows(events), true);
  // at the top, or exactly on a block line: nothing to stick
  expect(viewRowAt(view, 0, 0, true)).toBe(view[0]);
  expect(viewRowAt(view, 4, 0, true)).toBe(view[4]);
  // scrolled into block 101's spends: its block line holds the top row
  expect(viewRowAt(view, 2, 0, true)).toBe(view[0]);
  expect(viewRowAt(view, 5, 0, true)).toBe(view[4]);
  // only the top row sticks, and only on the narrow board
  expect(viewRowAt(view, 2, 1, true)).toBe(view[3]);
  const wide = toViewRows(toDisplayRows(events), false);
  expect(viewRowAt(wide, 2, 0, false)).toBe(wide[2]);
  expect(viewRowAt(view, 2, 40, true)).toBeUndefined();
});
