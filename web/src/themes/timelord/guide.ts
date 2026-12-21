import type { CardNames, GuideTag } from "../types.js";
import { TOUCH } from "../shared/tags.js";

/** Timelord's tags, most important first. The last two have no place, so they are always in words. */
export const TIMELORD_GUIDE: readonly GuideTag[] = [
  { id: "crystal", name: "crystal", meaning: "a block" },
  { id: "vortex", name: "vortex", meaning: "mempool" },
  { id: "coin", name: "coin", meaning: "XCH spend" },
  { id: "gem", name: "gem", meaning: "CAT transfer" },
  { id: "card", name: "holo card", meaning: "NFT" },
  { id: "halo", name: "halo", meaning: "DID activity" },
  { id: "thread", name: "thread", meaning: "the three VDF chains" },
  { id: "dial", name: "dial", meaning: "time since the last block" },
  { id: "stars", name: "stars", meaning: "netspace" },
  { id: "trade", name: "coral coin or gem", meaning: "settled an offer" },
  { id: "travel", name: TOUCH ? "drag ↕" : "scroll or ↑ ↓", meaning: "travel through time" },
  { id: "jump", name: TOUCH ? "tap a crystal" : "click a crystal", meaning: "go to its block" },
];

export const TIMELORD_NAMES: CardNames = {
  xch: "coin",
  cat: "gem",
  nft: "holo card",
  did: "halo",
};
