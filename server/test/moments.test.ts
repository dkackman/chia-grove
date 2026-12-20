import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { Coin, CoinSpend } from "chia-wallet-sdk";
import type { GroveEvent, SproutEvent } from "@grove/shared";
import { classifyBlock, type BlockInput } from "../src/classify/classify.js";
import { detectMoments, FEE_MOJOS, MINT_WAVE } from "../src/classify/moments.js";

// Real mainnet spends (scan of 2026-12-20): a hot wallet sending 100,000 XCH
// away (block 9,736,088), and an 11,444 XCH coin whose spend sent most of its
// value back to its own address (block 9,734,999).
interface FixtureSpend {
  height: number;
  coin: { parentCoinInfo: string; puzzleHash: string; amount: string };
  puzzleReveal: string;
  solution: string;
}
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/moments-mainnet.json", import.meta.url), "utf8")
) as Record<"whale" | "selfSend", FixtureSpend>;
const unhex = (h: string) => Buffer.from(h, "hex");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const toSpend = (f: FixtureSpend): CoinSpend =>
  new CoinSpend(
    new Coin(unhex(f.coin.parentCoinInfo), unhex(f.coin.puzzleHash), BigInt(f.coin.amount)),
    unhex(f.puzzleReveal),
    unhex(f.solution)
  );

function block(spends: CoinSpend[], fees = 0n, height = 500): BlockInput {
  return { height, headerHash: "aa".repeat(32), timestamp: 1_797_000_000, fees, spends };
}

const run = (b: BlockInput, extra: GroveEvent[] = []) =>
  detectMoments(b, [...classifyBlock(b), ...extra]);

const nftMint = (i: number, kind: SproutEvent["kind"] = "nft"): SproutEvent => ({
  type: "sprout",
  kind,
  height: 500,
  coinId: i.toString(16).padStart(64, "0"),
  amount: "1",
  mint: true,
});

test("a spend sending 100,000 XCH away is a whale", () => {
  const spend = toSpend(fixture.whale);
  const moments = run(block([spend]));
  expect(moments).toEqual([
    {
      type: "moment",
      kind: "whale",
      height: 500,
      coinId: hex(spend.coin.coinId()),
      amount: "100000000000000000",
    },
  ]);
});

test("a big coin that mostly pays itself back is not a whale", () => {
  expect(run(block([toSpend(fixture.selfSend)]))).toEqual([]);
});

test("block fees at the threshold are a fee spike; just under are not", () => {
  expect(run(block([], FEE_MOJOS))).toEqual([
    { type: "moment", kind: "fees", height: 500, amount: FEE_MOJOS.toString() },
  ]);
  expect(run(block([], FEE_MOJOS - 1n))).toEqual([]);
});

test("ten NFT mints are a mint wave; nine, or DID mints, are not", () => {
  const ten = Array.from({ length: MINT_WAVE }, (_, i) => nftMint(i));
  expect(run(block([]), ten)).toEqual([
    { type: "moment", kind: "mint-wave", height: 500, count: 10 },
  ]);
  expect(run(block([]), ten.slice(1))).toEqual([]);
  expect(run(block([]), [...ten.slice(1), nftMint(99, "did")])).toEqual([]);
});

test("a block with all three lists whale, mint-wave, fees", () => {
  const ten = Array.from({ length: MINT_WAVE }, (_, i) => nftMint(i));
  const kinds = run(block([toSpend(fixture.whale)], FEE_MOJOS), ten).map((m) => m.kind);
  expect(kinds).toEqual(["whale", "mint-wave", "fees"]);
});

test("a spend whose puzzle can't run is skipped; the fee spike still counts", () => {
  const big = new CoinSpend(
    new Coin(new Uint8Array(32), new Uint8Array(32).fill(7), 20_000n * 10n ** 12n),
    Uint8Array.from([0xff, 0x01]), // truncated program
    Uint8Array.from([0x80])
  );
  const moments = detectMoments(block([big], FEE_MOJOS), [
    {
      type: "sprout",
      kind: "xch",
      height: 500,
      coinId: hex(big.coin.coinId()),
      amount: big.coin.amount.toString(),
    },
  ]);
  expect(moments.map((m) => m.kind)).toEqual(["fees"]);
});

test("a block whose XCH spends total under the threshold runs no puzzle", () => {
  const junk = new CoinSpend(
    new Coin(new Uint8Array(32), new Uint8Array(32).fill(3), 10n ** 12n),
    Uint8Array.from([0xff]),
    Uint8Array.from([0xff])
  );
  expect(() => run(block([junk]))).not.toThrow();
  expect(run(block([junk]))).toEqual([]);
});
