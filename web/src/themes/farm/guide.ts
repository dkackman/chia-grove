import type { SproutEvent } from "@grove/shared";
import type { GuideTag } from "../types.js";
import type { TagFinder, TagLocator } from "../shared/tags.js";
import type { CropSystem } from "./crops.js";

/** Farm's tags, most important first. */
export const FARM_GUIDE: readonly GuideTag[] = [
  { id: "wheat", name: "wheat", meaning: "XCH spend" },
  { id: "tractor", name: "tractor", meaning: "new block" },
  { id: "chickens", name: "chickens", meaning: "mempool" },
  { id: "gourd", name: "gourd", meaning: "CAT transfer" },
  { id: "sunflower", name: "sunflower", meaning: "NFT" },
  { id: "scarecrow", name: "scarecrow", meaning: "DID activity" },
  { id: "bale", name: "bale", meaning: "a harvested block" },
  { id: "daylight", name: "daylight", meaning: "your local time" },
  { id: "weather", name: "clouds and rain", meaning: "fee pressure" },
  { id: "trade", name: "coral crop", meaning: "settled an offer" },
];

const plain = (e: SproutEvent) => !e.trade;

/** What each crop tag points at. */
export function cropLocators(find: TagFinder, crops: CropSystem): Record<string, TagLocator> {
  const things = crops.things();
  return {
    wheat: find.hold(things, [0.15, -0.3], (e) => e.kind === "xch" && plain(e)),
    gourd: find.hold(things, [-0.05, -0.6], (e) => e.kind === "cat" && plain(e)),
    sunflower: find.hold(things, [-0.4, -0.4], (e) => e.kind === "nft"),
    scarecrow: find.hold(things, [0.3, -0.5], (e) => e.kind === "did"),
    trade: find.hold(things, [-0.6, -0.5], (e) => e.trade === true && e.kind !== "nft"),
  };
}
