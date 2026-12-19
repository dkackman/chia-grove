import { expect, test } from "vitest";
import { readBlockParam, withBlockParam } from "../src/themes/board/url-state.js";

test("reads a valid block height from the query string", () => {
  expect(readBlockParam("?theme=board&block=1234567")).toBe(1234567);
});

test("returns null when block is absent", () => {
  expect(readBlockParam("?theme=board")).toBeNull();
  expect(readBlockParam("")).toBeNull();
});

test("returns null for a non-integer or negative value", () => {
  expect(readBlockParam("?block=abc")).toBeNull();
  expect(readBlockParam("?block=-5")).toBeNull();
  expect(readBlockParam("?block=1.5")).toBeNull();
});

test("block=0 is a valid height", () => {
  expect(readBlockParam("?block=0")).toBe(0);
});

test("returns null for a value beyond Number.MAX_SAFE_INTEGER", () => {
  expect(readBlockParam("?block=99999999999999999999")).toBeNull();
});

test("readBlockParam also accepts the shared ?height= link", () => {
  expect(readBlockParam("?height=6999995")).toBe(6999995);
  expect(readBlockParam("?block=12&height=34")).toBe(34);
});

test("withBlockParam writes the board's block and drops a stale shared ?height=", () => {
  const url = new URL(withBlockParam("https://x.test/?theme=board&height=5", 9));
  expect(url.searchParams.get("block")).toBe("9");
  expect(url.searchParams.has("height")).toBe(false);
  expect(url.searchParams.get("theme")).toBe("board");
  const live = new URL(withBlockParam("https://x.test/?height=5&block=9", null));
  expect(live.searchParams.has("block")).toBe(false);
  expect(live.searchParams.has("height")).toBe(false);
});
