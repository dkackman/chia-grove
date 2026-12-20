import type { GroveEvent } from "@grove/shared";
import type { Disposition } from "../content-filter/types.js";
import type { MediaEntry, MediaIndex } from "./media-index.js";

/**
 * Where the poller picks up after a restart: the last block the restored
 * history still holds (reorgs applied in order), and the hashes it needs to
 * notice a reorg that happened while the server was down.
 */
export function resumePoint(
  events: GroveEvent[]
): { lastHeight: number; known: Map<number, string> } | null {
  const known = new Map<number, string>();
  for (const e of events) {
    if (e.type === "block") known.set(e.height, e.headerHash);
    else if (e.type === "reorg") {
      for (const h of [...known.keys()]) if (h >= e.forkHeight) known.delete(h);
    }
  }
  if (known.size === 0) return null;
  return { lastHeight: Math.max(...known.keys()), known };
}

/**
 * Put restored NFT art back in the media index, with today's verdicts: art
 * blocked since it was saved stays unreachable and goes out blocked; art now
 * sensitive goes out blurred. No verdict yet means ok, as for live ingest.
 */
export function restoreHistory(
  loaded: { events: GroveEvent[]; media: Array<[string, MediaEntry]> },
  deps: { media: MediaIndex; verdict: (launcherId: string) => Disposition | undefined }
): GroveEvent[] {
  for (const [launcherId, entry] of loaded.media) {
    if (deps.verdict(launcherId) !== "blocked") deps.media.set(launcherId, entry);
  }
  return loaded.events.map((e) => {
    if (e.type !== "sprout" || e.kind !== "nft" || !e.launcherId) return e;
    const verdict = deps.verdict(e.launcherId);
    if (verdict === "blocked") {
      deps.media.delete(e.launcherId);
      return { ...e, mediaFilter: "blocked" };
    }
    if (verdict === "sensitive") return { ...e, mediaFilter: "sensitive" };
    return e;
  });
}
