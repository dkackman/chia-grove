import { expect, test } from "vitest";
import {
  PRICE_COLS,
  detailBlockLabel,
  feesText,
  mempoolGauge,
  priceFieldText,
  statusRowText,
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

test("detailBlockLabel shows spend count and fees when loaded", () => {
  expect(detailBlockLabel(1234567, "loaded", 5, "250000000")).toBe(
    "BLOCK 1234567   5 SPENDS   FEES 0.00025 XCH"
  );
});

test("detailBlockLabel shows a status message for non-loaded states", () => {
  expect(detailBlockLabel(100, "empty", 0, "0")).toBe("BLOCK 100   NO SPENDS THIS BLOCK");
  expect(detailBlockLabel(100, "loading", 0, "0")).toBe("BLOCK 100   LOADING...");
  expect(detailBlockLabel(100, "error", 0, "0")).toBe("BLOCK 100   COULD NOT LOAD");
});

test("statusRowText shows LIVE, HISTORY, or DETAIL depending on mode", () => {
  expect(statusRowText("live", "01:02:03")).toBe("01:02:03   LIVE");
  expect(statusRowText("history", "01:02:03")).toBe("01:02:03   ★ HISTORY");
  expect(statusRowText("detail", "01:02:03")).toBe("01:02:03   ★ BLOCK DETAIL");
});

test("feesText keeps big fees short enough for row 0", () => {
  expect(feesText("0")).toBe("0");
  expect(feesText("1000")).toBe("0"); // sub-0.00001-XCH dust rounds away
  expect(feesText("123456789012345")).toBe("123.45678");
  expect(
    `BLOCK 9999999   9999 SPENDS   FEES ${feesText("123456789012345")} XCH`.length
  ).toBeLessThanOrEqual(BOARD_COLS);
});

test("priceFieldText fits its columns and uses only flap glyphs", () => {
  expect(priceFieldText(0.860205, -2.396)).toBe("XCH $0.86 ▼2.4%");
  expect(priceFieldText(12.4, 3)).toBe("XCH $12.40 ▲3.0%");
  expect(priceFieldText(0.86, null)).toBe("XCH $0.86");
  expect(priceFieldText(0.86, 0.01)).toBe("XCH $0.86");
  const widest = priceFieldText(999.99, -99.9);
  expect(widest.length).toBeLessThanOrEqual(PRICE_COLS);
  for (const ch of widest.replaceAll(" ", "")) expect(charToGlyph(ch), ch).toBeGreaterThan(0);
});

test("the history status leaves room for the price field", () => {
  expect(statusRowText("history", "00:00:00").length).toBeLessThanOrEqual(BOARD_COLS - PRICE_COLS);
  expect(statusRowText("detail", "00:00:00").length).toBeLessThanOrEqual(BOARD_COLS - PRICE_COLS);
});
