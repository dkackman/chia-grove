export type SproutKind = "xch" | "cat" | "nft" | "did";

export type MediaKind = "image" | "video" | "audio";

// Bumped only when the WebSocket wire format changes (independent of app
// semver). The server announces it in the frozen `Hello` handshake; the client
// reloads when its baked-in value differs. See docs/superpowers/specs.
// v4: added ContentFlagEvent to GroveEvent union; SproutEvent gains signals[].
// v5: removed signals[] from SproutEvent and ContentFlagEvent (never consumed by clients).
// v6: BlockEvent gains optional mempoolIncluded/mempoolRemaining.
// v7: added PriceEvent (XCH/USD spot) to the GroveEvent union.
// v8: BlockEvent gains optional rewards (block winners); SproutEvent gains
//     optional trade; added MomentEvent to the GroveEvent union. Additive over v7.
export const PROTOCOL_VERSION = 8;

const VIDEO_EXT = new Set([".mp4", ".webm", ".ogv", ".mov"]);
const AUDIO_EXT = new Set([".mp3", ".wav", ".ogg", ".oga", ".flac", ".aac"]);

/** Classify a media URL by file extension (query/fragment ignored). */
export function mediaKind(url: string): MediaKind {
  const ext = url.match(/\.[a-z0-9]+(?=[?#]|$)/i)?.[0]?.toLowerCase() ?? "";
  if (VIDEO_EXT.has(ext)) return "video";
  if (AUDIO_EXT.has(ext)) return "audio";
  return "image";
}

export interface BlockEvent {
  type: "block";
  height: number;
  headerHash: string; // hex, no 0x
  timestamp: number; // unix seconds
  spendCount: number; // all coin spends in the block, including singleton launchers
  fees: string; // mojos
  // Live blocks only: mempool items that left the mempool with this block
  // (estimated from tx-id snapshots) and how many are still waiting.
  mempoolIncluded?: number;
  mempoolRemaining?: number;
  // The blocks won since the previous transaction block, oldest first, ending
  // with this one. Absent when unknown (a /block lookup whose walk back
  // failed, history from before v8).
  rewards?: BlockWin[];
}

/** Who won a block: the farmer's and the pool's reward puzzle hashes (hex, no
 *  0x). Solo when they are equal. The pool hash names a farm (usually a plot
 *  NFT's own singleton), never a pool operator. */
export interface BlockWin {
  height: number;
  farmer: string;
  pool: string;
}

export interface SproutEvent {
  type: "sprout";
  kind: SproutKind;
  height: number;
  coinId: string; // hex, no 0x
  amount: string; // mojos
  mint?: boolean; // spent coin's parent was a singleton launcher
  trade?: true; // the spend settles an offer (its coin, or its CAT/NFT inner puzzle, is settlement payments)
  assetId?: string; // CAT only, hex
  catName?: string; // CAT only, from Dexie registry
  catTicker?: string; // CAT only, from Dexie registry
  catIconUrl?: string; // CAT only, from Dexie registry
  launcherId?: string; // NFT only, hex
  nftId?: string; // NFT only, bech32m launcher ID e.g. "nft1..."
  dataUri?: string; // NFT only, inline data: URI for demo/offline art; live art is fetched via /img?nft=launcherId
  mediaKind?: MediaKind; // NFT only, set when proxiable art exists (URL held server-side, keyed by launcherId)
  mediaFilter?: "blocked" | "sensitive"; // NFT only; absent = ok. Set server-side from MintGarden — blocked hides art (bytes made unreachable), sensitive blurs it.
}

export interface AmbientEvent {
  type: "ambient";
  peakHeight: number;
  mempoolSize: number;
  mempoolCost: string;
  mempoolFees: string;
  netspace: string; // bytes
}

export interface ReorgEvent {
  type: "reorg";
  /** First invalidated height: clients drop everything with `height >= forkHeight`
   *  (replacement blocks arrive next, starting at this height). 0 means a reorg
   *  deeper than the server's hash memory — everything is invalidated. */
  forkHeight: number;
}

/**
 * XCH spot price in USD. Not chain data: the server polls a market API and
 * publishes a fresh quote every few minutes. Like AmbientEvent it is sticky
 * (the latest one rides along in every Snapshot) rather than buffered.
 */
/** A quote older than this (seconds, by its `at`) is not shown as current. */
export const PRICE_STALE_SECONDS = 60 * 60;

export interface PriceEvent {
  type: "price";
  usd: number;
  change24h: number | null; // percent over the last 24 h, when the source reports it
  at: number; // unix seconds the quote was taken
}

export interface ContentFlagEvent {
  type: "content-flag";
  launcherId: string;
  mediaFilter: "sensitive" | "blocked";
}

/**
 * A rare chain event the server picked out (a whale transfer, a high-fee
 * block, a big mint wave). Kept in the buffer like a sprout, so history and
 * replay hold it. `kind` is open: a client ignores kinds it doesn't know, so
 * new kinds need no protocol bump.
 */
export interface MomentEvent {
  type: "moment";
  kind: string;
  height: number;
  coinId?: string;
  amount?: string; // mojos
  count?: number;
}

// Frozen handshake — sent first on every connection. Its shape MUST NOT change
// so that an old client can always parse it and detect a protocol mismatch.
export interface Hello {
  type: "hello";
  protocolVersion: number;
  appVersion: string;
}

export type GroveEvent =
  | BlockEvent
  | SproutEvent
  | AmbientEvent
  | ReorgEvent
  | ContentFlagEvent
  | PriceEvent
  | MomentEvent;

export interface Snapshot {
  type: "snapshot";
  events: GroveEvent[];
}

// One framed message carrying a publish call's events (a block plus its
// sprouts, or a standalone ambient/reorg). Sent in place of per-event messages
// to cut WebSocket framing overhead; the client drains it across frames.
export interface Batch {
  type: "batch";
  events: GroveEvent[];
}

export type WireMessage = Snapshot | Hello | Batch;

/**
 * `GET /collection` — the gallery's permanent collection: recently seen image
 * NFTs whose content verdict is clean, newest first. Plain HTTP (not part of
 * the WebSocket wire format, so no protocol bump). Each piece is shaped like
 * the NFT `SproutEvent` it was collected from and never carries `mediaFilter`:
 * anything marked sensitive or blocked is excluded server-side.
 */
export interface CollectionResponse {
  pieces: SproutEvent[];
}
