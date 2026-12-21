import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { isNftMint } from "../src/themes/board/guide.js";

const spend = (kind: SproutEvent["kind"], mint?: boolean): SproutEvent => ({
  type: "sprout",
  kind,
  height: 1,
  coinId: "aa",
  amount: "1",
  mint,
});

test("★ NEW is only called an NFT mint on an NFT's row: a new DID wears it too", () => {
  expect(isNftMint(spend("nft", true))).toBe(true);
  expect(isNftMint(spend("nft"))).toBe(false);
  expect(isNftMint(spend("did", true))).toBe(false);
});
