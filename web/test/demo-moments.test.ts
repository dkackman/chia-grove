import { expect, test } from "vitest";
import { demoMoment } from "../src/net/demo.js";

test("every 5th live block carries a moment, rotating whale, fees, mint-wave", () => {
  expect([1, 2, 3, 4].map((n) => demoMoment(n, 100 + n, null))).toEqual([null, null, null, null]);
  expect(demoMoment(5, 105, null)).toEqual({
    type: "moment",
    kind: "whale",
    height: 105,
    amount: "25000000000000000",
  });
  expect(demoMoment(10, 110, null)).toEqual({
    type: "moment",
    kind: "fees",
    height: 110,
    amount: "52000000000",
  });
  expect(demoMoment(15, 115, null)).toEqual({
    type: "moment",
    kind: "mint-wave",
    height: 115,
    count: 14,
  });
  expect(demoMoment(20, 120, null)?.kind).toBe("whale");
});

test("?moment= puts that kind on the first live block", () => {
  expect(demoMoment(1, 101, "mint-wave")?.kind).toBe("mint-wave");
  expect(demoMoment(2, 102, "mint-wave")).toBeNull();
  expect(demoMoment(1, 101, "comet")).toBeNull();
});
