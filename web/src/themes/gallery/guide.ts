import type { GuideTag } from "../types.js";
import { TOUCH } from "../shared/tags.js";

/** The gallery's tags, most important first. "browse" has no place, so it is always in words. */
export const GALLERY_GUIDE: readonly GuideTag[] = [
  { id: "piece", name: "framed piece", meaning: "NFT" },
  { id: "light", name: "light", meaning: "netspace" },
  { id: "mint", name: "new acquisition", meaning: "NFT mint" },
  { id: "sold", name: "red dot", meaning: "sold by offer" },
  { id: "collection", name: "permanent collection", meaning: "recent NFTs" },
  { id: "browse", name: TOUCH ? "swipe" : "← → or drag", meaning: "browse the wall" },
];
