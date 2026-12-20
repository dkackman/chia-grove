import { expect, test } from "vitest";
import { blockMarkInk, inkTint } from "../src/themes/board/palette.js";
import { SOLO_GOLD } from "../src/themes/shared/winners.js";
import {
  PRICE_COLS,
  agoText,
  blockLabel,
  detailBlockLabel,
  feesText,
  mempoolGauge,
  priceFieldText,
  statusRowText,
  boardWinText,
  narrowBlockLines,
} from "../src/themes/board/header.js";
import { BOARD_COLS } from "../src/themes/board/rows.js";
import { charToGlyph } from "../src/themes/board/glyphs.js";

test("empty mempool is an empty bar of the requested width", () => {
  const g = mempoolGauge(0, 10);
  expect(g.length).toBe(10);
  expect(g).not.toContain("▮");
});

test("a full mempool fills the whole bar", () => {
  expect(mempoolGauge(99999, 10)).toBe("▮".repeat(10));
});

test("a half-full mempool fills about half", () => {
  const g = mempoolGauge(2500, 10, 5000);
  expect([...g].filter((c) => c === "▮").length).toBe(5);
});

test("mempoolGauge never throws and stays width-correct on bad inputs", () => {
  expect(mempoolGauge(-1, 10)).toBe("·".repeat(10));
  expect(mempoolGauge(0, 10, 0)).toBe("·".repeat(10)); // 0/0 = NaN
  expect(mempoolGauge(1e9, 10, 0)).toBe("▮".repeat(10)); // Infinity clamps to full
  expect(mempoolGauge(0, 10).length).toBe(10);
});

test("detailBlockLabel shows spend count and fees (in XCH) when loaded", () => {
  expect(detailBlockLabel(1234567, "loaded", 5, "52000000")).toBe(
    "BLOCK 1234567   5 SPENDS   0.000052 XCH FEES"
  );
});

test("fees print in XCH, trimmed to 6 decimals, and fit the 48-col row", () => {
  expect(feesText("0")).toBe("0 XCH FEES");
  expect(feesText("1500000000000")).toBe("1.5 XCH FEES");
  expect(feesText("123")).toBe("0 XCH FEES"); // dust below 1e-6 XCH truncates
  // a busy 8-digit-height block with a big fee still fits the board
  expect(blockLabel(12345678, 1234, "12345678901234").length).toBeLessThanOrEqual(BOARD_COLS);
  expect(blockLabel(8123456, 812, "250000000").length).toBeLessThanOrEqual(BOARD_COLS);
});

test("agoText formats m:ss and h:mm:ss, clamping bad input", () => {
  expect(agoText(0)).toBe("0:00");
  expect(agoText(34.9)).toBe("0:34");
  expect(agoText(125)).toBe("2:05");
  expect(agoText(3725)).toBe("1:02:05");
  expect(agoText(-5)).toBe("0:00"); // client clock behind the block timestamp
  expect(agoText(NaN)).toBe("0:00");
});

test("live status row shows time since the last block when known", () => {
  expect(statusRowText("live", "01:02:03", 34)).toBe("01:02:03   LIVE   LAST BLOCK 0:34 AGO");
  expect(statusRowText("live", "01:02:03", null)).toBe("01:02:03   LIVE");
  // history/detail keep their own (longer) markers
  expect(statusRowText("history", "01:02:03", 34)).not.toContain("LAST BLOCK");
  expect(statusRowText("live", "01:02:03", 3725).length).toBeLessThanOrEqual(BOARD_COLS);
});

test("detailBlockLabel shows a status message for non-loaded states", () => {
  expect(detailBlockLabel(100, "empty", 0, "0")).toBe("BLOCK 100   NO SPENDS THIS BLOCK");
  expect(detailBlockLabel(100, "loading", 0, "0")).toBe("BLOCK 100   LOADING...");
  expect(detailBlockLabel(100, "error", 0, "0")).toBe("BLOCK 100   COULD NOT LOAD");
});

test("statusRowText shows LIVE, HISTORY, or DETAIL depending on mode", () => {
  expect(statusRowText("live", "01:02:03")).toBe("01:02:03   LIVE");
  expect(statusRowText("history", "01:02:03")).toBe("01:02:03   ★ HISTORY · SCROLL UP FOR LIVE");
  expect(statusRowText("detail", "01:02:03")).toBe("01:02:03   ★ BLOCK DETAIL");
});

test("priceFieldText fits its columns and uses only flap glyphs", () => {
  for (const [usd, change] of [
    [999.996, 12.3],
    [0.86, -150],
    [1234.5, 250],
    [0.0123, -99.96],
  ] as const) {
    const text = priceFieldText(usd, change);
    expect(text.length, text).toBeLessThanOrEqual(PRICE_COLS);
    expect(text.endsWith("%") || (!text.includes("▲") && !text.includes("▼")), text).toBe(true);
  }
  expect(priceFieldText(0.860205, -2.396)).toBe("XCH $0.86 ▼2.4%");
  expect(priceFieldText(12.4, 3)).toBe("XCH $12.40 ▲3.0%");
  expect(priceFieldText(0.86, null)).toBe("XCH $0.86");
  expect(priceFieldText(0.86, 0.01)).toBe("XCH $0.86");
  const widest = priceFieldText(999.99, -99.9);
  expect(widest.length).toBeLessThanOrEqual(PRICE_COLS);
  for (const ch of widest.replaceAll(" ", "")) expect(charToGlyph(ch), ch).toBeGreaterThan(0);
});

test("the compact status leaves room for the price field", () => {
  const room = BOARD_COLS - PRICE_COLS;
  expect(statusRowText("history", "00:00:00", null, true)).toBe("00:00:00   ★ HISTORY");
  expect(statusRowText("live", "01:02:03", 34, true)).toBe("01:02:03   LIVE · 0:34 AGO");
  for (const mode of ["live", "history", "detail"] as const) {
    expect(statusRowText(mode, "00:00:00", 3725, true).length).toBeLessThanOrEqual(room);
  }
});

// ---- block winners ----

const W = (farmer: string, pool = "b".repeat(64), height = 1) => ({ height, farmer, pool });
const SOLO = W("9fbde1" + "0".repeat(58), "9fbde1" + "0".repeat(58));
const POOLED = W("e25e6b" + "0".repeat(58));

test("boardWinText: the winner's farm id, SOLO for a solo win, a count for several", () => {
  expect(boardWinText(undefined)).toBe("");
  expect(boardWinText([POOLED])).toBe("BY E25E6B");
  expect(boardWinText([SOLO])).toBe("SOLO 9FBDE1");
  expect(boardWinText([POOLED, SOLO, POOLED])).toBe("3 WON 1 SOLO");
  expect(boardWinText([POOLED, POOLED])).toBe("2 WON");
});

test("the narrow header's spends line names the winner when it fits, and is unchanged without one", () => {
  expect(narrowBlockLines(9737351, "loaded", 37, "631151815", [SOLO])[1]).toBe(
    "37 SPENDS  SOLO 9FBDE1"
  );
  expect(narrowBlockLines(9737351, "loaded", 37, "631151815")[1]).toBe("37 SPENDS");
  // too long to fit NARROW_COLS: dropped, not truncated
  expect(narrowBlockLines(9737351, "loaded", 123456, "0", [SOLO, POOLED, SOLO])[1]).toBe(
    "123456 SPENDS"
  );
});

test("blockMarkInk: the block's own win inks its ▸ marker (gold for solo); none leaves it plain", () => {
  expect(blockMarkInk(undefined)).toBeNull();
  expect(blockMarkInk([])).toBeNull();
  expect(blockMarkInk([POOLED, SOLO])).toEqual(inkTint(SOLO_GOLD));
  expect(blockMarkInk([SOLO, POOLED])).not.toEqual(inkTint(SOLO_GOLD));
});
