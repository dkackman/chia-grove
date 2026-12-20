import { expect, test } from "vitest";
import type { BlockWin } from "@grove/shared";
import { farmId, isSolo, winColor, winnersLine } from "../src/themes/shared/winners.js";

const A = "9fbde16e03f55c85ecf94cb226083fcfe2737d4e629a981e5db3ea0eb9907af4";
const B = "a87e282ae5073b3342f43b6751f51d315aacc9b76c9da692e00d582c08f6749f";
const C = "e25e6bd96e5ac7cc60b9e86081a3477b3a532922112e8950cccf9d1e05bfbdd4";
const solo: BlockWin = { height: 1, farmer: A, pool: A };
const pooled: BlockWin = { height: 2, farmer: C, pool: B };

test("solo is farmer === pool; the farm id is the farmer's first 6 hex", () => {
  expect(isSolo(solo)).toBe(true);
  expect(isSolo(pooled)).toBe(false);
  expect(farmId(pooled)).toBe("e25e6b");
});

test("the winners line", () => {
  expect(winnersLine(undefined)).toBe("");
  expect(winnersLine([])).toBe("");
  expect(winnersLine([solo])).toBe("won by 9fbde1 · solo");
  expect(winnersLine([pooled])).toBe("won by e25e6b");
  expect(winnersLine([pooled, { ...pooled, height: 3 }])).toBe("2 blocks won · 1 farm");
  expect(winnersLine([solo, pooled, { ...pooled, height: 3 }])).toBe(
    "3 blocks won · 2 farms · 1 solo"
  );
});

test("a farm's colour is stable by its pool hash, and a solo win is always gold", () => {
  expect(winColor(pooled).getHex()).toBe(winColor({ ...pooled, height: 9, farmer: A }).getHex());
  expect(winColor(pooled).getHex()).not.toBe(winColor({ ...pooled, pool: C }).getHex());
  expect(winColor(solo).getHexString()).toBe("f2c14e");
  expect(winColor({ height: 1, farmer: B, pool: B }).getHexString()).toBe("f2c14e");
});
