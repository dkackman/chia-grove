import { expect, test } from "vitest";
import type { MomentEvent } from "@grove/shared";
import { momentLine } from "../src/moments/caption.js";

const m = (kind: string, extra: Partial<MomentEvent>): MomentEvent => ({
  type: "moment",
  kind,
  height: 1,
  ...extra,
});

test("whale, fee spike and mint wave lines", () => {
  expect(momentLine(m("whale", { amount: "100000000000000000" }))).toBe(
    "whale · 100,000 XCH moved"
  );
  expect(momentLine(m("fees", { amount: "102047009550" }))).toBe(
    "fee spike · 0.102 XCH in one block"
  );
  expect(momentLine(m("mint-wave", { count: 21 }))).toBe("mint wave · 21 NFTs minted");
});

test("a whale with a fraction keeps whole XCH; fees keep up to 3 decimals", () => {
  expect(momentLine(m("whale", { amount: "13658550000000000" }))).toBe("whale · 13,659 XCH moved");
  expect(momentLine(m("fees", { amount: "20000000000" }))).toBe(
    "fee spike · 0.02 XCH in one block"
  );
});

test("an unknown kind, or a missing field, has no line", () => {
  expect(momentLine(m("comet", {}))).toBeNull();
  expect(momentLine(m("whale", {}))).toBeNull();
  expect(momentLine(m("mint-wave", {}))).toBeNull();
});
