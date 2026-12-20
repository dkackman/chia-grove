import { Clvm, type CoinSpend } from "chia-wallet-sdk";
import type { GroveEvent, MomentEvent } from "@grove/shared";
import type { BlockInput } from "./classify.js";

// Thresholds from a measured day of mainnet (2026-12-20, 1,652 transaction
// blocks): about 9 whales, 6 fee spikes and 5 mint waves a day. See
// docs/superpowers/specs/2026-12-20-moments-design.md.
/** One spend sending at least this much XCH away from the block's spent addresses. */
export const WHALE_MOJOS = 10_000n * 10n ** 12n;
/** Block fees of at least 0.02 XCH. */
export const FEE_MOJOS = 20_000_000_000n;
/** At least this many NFT mints in one block. */
export const MINT_WAVE = 10;

const MAX_COST = 11_000_000_000n;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/**
 * The XCH a spend's `CREATE_COIN`s send to puzzle hashes outside `own` (the
 * addresses of every coin spent in the block), so a wallet paying its change
 * back to itself, or to another of its spent addresses, counts nothing.
 * Throws if the puzzle can't run.
 */
export function sentAway(clvm: Clvm, spend: CoinSpend, own: Set<string>): bigint {
  const output = clvm
    .deserializeWithBackrefs(spend.puzzleReveal)
    .run(clvm.deserializeWithBackrefs(spend.solution), MAX_COST, false);
  let sent = 0n;
  for (const condition of output.value.toList() ?? []) {
    const create = condition.parseCreateCoin();
    if (create && !own.has(hex(create.puzzleHash))) sent += create.amount;
  }
  return sent;
}

/**
 * The block's rare moments, in priority order (whale, mint-wave, fees). Pure
 * apart from running puzzles, which happens only in a block whose XCH spends
 * total at least `WHALE_MOJOS` (about a dozen blocks a day).
 */
export function detectMoments(block: BlockInput, events: GroveEvent[]): MomentEvent[] {
  const moments: MomentEvent[] = [];
  const xch = new Set<string>();
  let xchTotal = 0n;
  let mints = 0;
  for (const e of events) {
    if (e.type !== "sprout") continue;
    if (e.kind === "xch") {
      xch.add(e.coinId);
      xchTotal += BigInt(e.amount);
    }
    if (e.kind === "nft" && e.mint) mints++;
  }

  if (xchTotal >= WHALE_MOJOS) {
    const own = new Set(block.spends.map((s) => hex(s.coin.puzzleHash)));
    const clvm = new Clvm();
    let best: { coinId: string; sent: bigint } | null = null;
    for (const spend of block.spends) {
      const coinId = hex(spend.coin.coinId());
      if (!xch.has(coinId)) continue;
      let sent: bigint;
      try {
        sent = sentAway(clvm, spend, own);
      } catch {
        continue; // a puzzle that won't run can't be a whale
      }
      if (sent >= WHALE_MOJOS && (!best || sent > best.sent)) best = { coinId, sent };
    }
    if (best) {
      moments.push({
        type: "moment",
        kind: "whale",
        height: block.height,
        coinId: best.coinId,
        amount: best.sent.toString(),
      });
    }
  }
  if (mints >= MINT_WAVE) {
    moments.push({ type: "moment", kind: "mint-wave", height: block.height, count: mints });
  }
  if (block.fees >= FEE_MOJOS) {
    moments.push({
      type: "moment",
      kind: "fees",
      height: block.height,
      amount: block.fees.toString(),
    });
  }
  return moments;
}
