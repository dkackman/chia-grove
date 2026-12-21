import type { SproutEvent } from "@grove/shared";
import type { CardNames, GuideTag } from "../types.js";
import type { TagFinder, TagLocator } from "../shared/tags.js";
import type { FloraSystem } from "./flora.js";

/** Grove's tags, most important first. */
export const GROVE_GUIDE: readonly GuideTag[] = [
  { id: "grass", name: "grass", meaning: "XCH spend" },
  { id: "lantern", name: "lantern", meaning: "newest block" },
  { id: "fireflies", name: "fireflies", meaning: "mempool" },
  { id: "mushroom", name: "mushroom", meaning: "CAT transfer" },
  { id: "bloom", name: "bloom", meaning: "NFT" },
  { id: "wisp", name: "wisp", meaning: "DID activity" },
  { id: "moon", name: "moon", meaning: "netspace" },
  { id: "mist", name: "mist", meaning: "fee pressure" },
  { id: "trade", name: "coral plant", meaning: "settled an offer" },
  { id: "win", name: "rising light", meaning: "who won the block" },
];

export const GROVE_NAMES: CardNames = {
  xch: "grass",
  cat: "mushroom",
  nft: "bloom",
  did: "wisp",
};

const plain = (e: SproutEvent) => !e.trade;

/** What each plant tag points at. */
export function floraLocators(find: TagFinder, flora: FloraSystem): Record<string, TagLocator> {
  const plants = flora.things();
  return {
    grass: find.hold(plants, [0.2, -0.35], (e) => e.kind === "xch" && plain(e)),
    mushroom: find.hold(plants, [0.2, -0.75], (e) => e.kind === "cat" && plain(e)),
    bloom: find.hold(plants, [-0.45, -0.35], (e) => e.kind === "nft"),
    wisp: find.hold(flora.wispThings(), [0.45, -0.1]),
    trade: find.hold(plants, [-0.65, -0.65], (e) => e.trade === true && e.kind !== "nft"),
  };
}
