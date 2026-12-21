import type { CardNames, GuideTag } from "../types.js";

/** Mine's tags, most important first. */
export const MINE_GUIDE: readonly GuideTag[] = [
  { id: "grass", name: "grass", meaning: "XCH spend" },
  { id: "land", name: "outlined land", meaning: "newest block" },
  { id: "torches", name: "torches", meaning: "mempool" },
  { id: "block", name: "block", meaning: "CAT transfer" },
  { id: "painting", name: "painting", meaning: "NFT" },
  { id: "villager", name: "villager", meaning: "DID activity" },
  { id: "sun", name: "sunlight", meaning: "netspace" },
  { id: "weather", name: "grey sky and rain", meaning: "fee pressure" },
  { id: "beam", name: "beam of light", meaning: "a new NFT or DID" },
];

export const MINE_NAMES: CardNames = {
  xch: "grass",
  cat: "block",
  nft: "painting",
  did: "villager",
};
