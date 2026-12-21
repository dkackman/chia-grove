import type { GuideTag } from "../types.js";
import { TRADED, type DisplayRow } from "./rows.js";

/** The board's tags, most important first. */
export const BOARD_GUIDE: readonly GuideTag[] = [
  { id: "row", name: "row", meaning: "spends in a block, newest on top" },
  { id: "kind", name: "type", meaning: "XCH, CAT, NFT or DID" },
  { id: "mempool", name: "bar", meaning: "how full the mempool is" },
  { id: "mint", name: "★ NEW", meaning: "NFT mint" },
  { id: "trade", name: TRADED, meaning: "settled an offer" },
];

/** Whether a row's ★ NEW is an NFT's (a new DID gets one too). */
export function isNftMint(row: DisplayRow): boolean {
  return row.type === "sprout" && row.kind === "nft" && row.mint === true;
}
