import type { GroveEvent } from "@grove/shared";
import type { Disposition } from "../content-filter/types.js";
import type { MediaEntry, MediaIndex } from "./media-index.js";
import { log } from "../logger.js";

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
 * sensitive goes out blurred. No verdict yet means ok, as for live ingest,
 * except that art once saved as blocked stays blocked: the stronger of the
 * saved and current verdicts wins, so filtered art is never resurrected.
 */
export function restoreHistory(
  loaded: { events: GroveEvent[]; media: Array<[string, MediaEntry]> },
  deps: { media: MediaIndex; verdict: (launcherId: string) => Disposition | undefined }
): GroveEvent[] {
  const savedBlocked = new Set<string>();
  for (const e of loaded.events) {
    if (e.type === "sprout" && e.launcherId && e.mediaFilter === "blocked") {
      savedBlocked.add(e.launcherId);
    }
  }
  const isBlocked = (launcherId: string) =>
    savedBlocked.has(launcherId) || deps.verdict(launcherId) === "blocked";
  for (const [launcherId, entry] of loaded.media) {
    if (!isBlocked(launcherId)) deps.media.set(launcherId, entry);
  }
  return loaded.events.map((e) => {
    if (e.type !== "sprout" || e.kind !== "nft" || !e.launcherId) return e;
    if (isBlocked(e.launcherId)) {
      deps.media.delete(e.launcherId);
      return { ...e, mediaFilter: "blocked" };
    }
    if (deps.verdict(e.launcherId) === "sensitive") return { ...e, mediaFilter: "sensitive" };
    return e;
  });
}

/**
 * Load, restore and find the resume point in one step. A restore that throws
 * (a verdict lookup failing, say) starts empty and clears the store too: the
 * backfill that follows would otherwise land on top of the old rows and the
 * next start would restore the same heights twice.
 */
export function restoreFromStore(
  store: {
    load(): { events: GroveEvent[]; media: Array<[string, MediaEntry]> };
    clear(): void;
  },
  deps: { media: MediaIndex; verdict: (launcherId: string) => Disposition | undefined }
): {
  events: GroveEvent[];
  media: number;
  resume: ReturnType<typeof resumePoint>;
} {
  try {
    const loaded = store.load();
    const events = restoreHistory(loaded, deps);
    return { events, media: loaded.media.length, resume: resumePoint(events) };
  } catch (err) {
    log.warn({ err }, "history restore failed; starting empty");
    store.clear();
    return { events: [], media: 0, resume: null };
  }
}
