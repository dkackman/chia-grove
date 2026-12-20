import type { SproutEvent } from "@grove/shared";

/**
 * Any NFT that carries a usable image can hang. Duplicates are prevented by
 * deduping on launcherId in the piece pool (a repeat event pings the existing
 * frame instead of hanging again), so the mint flag is no longer the filter.
 */
export function shouldHang(event: SproutEvent): boolean {
  return event.kind === "nft" && !!event.mediaKind;
}

/**
 * The wall label a hung piece wears: a piece from the permanent collection says
 * so; otherwise a fresh mint is a "new acquisition", a spend that settled an
 * offer (`trade`) gets the gallery's red "sold" dot, and a plain transfer
 * hangs with no tag.
 */
export function hangTag(
  event: SproutEvent,
  permanent = false
): "collection" | "acquisition" | "sold" | "none" {
  if (permanent) return "collection";
  if (event.mint) return "acquisition";
  return event.trade ? "sold" : "none";
}
