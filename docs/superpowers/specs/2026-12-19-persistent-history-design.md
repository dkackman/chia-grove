# Persistent history (Phase 3, step 1)

The user said "start phase 3". Every choice below is my call.

## Intent

A restart (every deploy, any crash) empties the hub's 10,000-event history. Then the server backfills only the last 150 blocks (about 50 minutes), so replay has less to show and every visitor sees a thinner scene. Keep the history across restarts.

## Goals, non-goals, anti-goals

**Goals**

- After a restart, a client's snapshot holds the same history as before it, plus the blocks mined while the server was down.
- Art for restored NFT sprouts still resolves through `/img`.
- No change to the wire protocol or to any client.

**Non-goals**

- A longer history than the 10,000-event buffer.
- Persisting the sticky ambient and price state; the first poll refreshes both within seconds.

**Anti-goals**

- **Never fail startup because of the history file.** A missing, corrupt or foreign-version file means "start empty and backfill as today". A failed start would put systemd into a restart loop.
- **Never resurrect filtered art.** A restored NFT whose verdict is now blocked or sensitive goes out filtered.
- **Never duplicate blocks.** The poller resumes after the restored tip; it doesn't backfill on top of it.

## Approach

Three options:

1. **Snapshot the whole buffer** to a file on a timer and on SIGTERM. It is simple, but a crash loses up to a timer's worth, and each write is a large burst.
2. **Append each published event to SQLite** (chosen). It is crash-safe, each write is small, and it uses `node:sqlite` the way the content filter and collection already do.
3. **Replay from the chain on start** (re-fetch the 10,000 events' blocks). It needs no storage, but means thousands of RPC calls on each start, which coinset.org shouldn't carry.

### `HistoryStore` (`server/src/web/history-store.ts`)

- SQLite at `HISTORY_DB_PATH` (default `./data/history.sqlite`; prod `/var/lib/chia-grove/history.sqlite`), in WAL mode.
- Tables:
  - `events(seq INTEGER PRIMARY KEY, json TEXT)`
  - `media(launcher_id TEXT PRIMARY KEY, url TEXT, kind TEXT)`
  - `meta(key TEXT PRIMARY KEY, value TEXT)`, holding `protocol`, the `PROTOCOL_VERSION` that wrote it
- `append(events)` runs in one transaction. It inserts the events, upserts the media entry for each NFT sprout (from `MediaIndex`, at append time), and deletes `seq <= max − capacity`. Media rows for launchers that no longer appear are pruned on load.
- `load()` returns `{ events, media }` and never throws. A missing file, a schema error, a `protocol` that isn't the current one, or a JSON row that won't parse all give an empty result plus one warning log. A bad file is renamed `*.corrupt-<time>` so the next start is clean.
- Write errors are logged once per kind and swallowed: history is best effort, and serving the live chain must never stop.

### Restore (`server/src/index.ts`)

- **Before the poller starts:** load, put each media entry into `MediaIndex`, then re-stamp every NFT sprout from `ContentStore.get(launcherId)`. Blocked deletes the media entry, as live ingest does. A blocked or sensitive verdict sets `mediaFilter`.
- **Fill the buffer** by pushing the restored events into the `RingBuffer` directly, not through `publish`, so the store doesn't write them again.
- **`resumePoint(events)`** (pure, tested) walks the events in order, applying each reorg (drop heights ≥ `forkHeight`). It returns `{ lastHeight, known: Map<height, headerHash> }` for the surviving block events, or null if there are none.

### Poller resume (`CoinsetPoller`)

- A new option, `resume?: { lastHeight; known }`. It seeds `lastHeight` and `known`, so the first tick's fast-forward probes `lastHeight + 1`.
  - **A reorg while the server was down** shows up as a `prevHash` mismatch against `known`. The existing `findFork` → `onReorg` path handles it, and clients drop the orphaned blocks as usual.
- **A gap too large to fill:** the restored tip is more than `BACKFILL_BLOCKS` behind the peak (a long outage). The poller calls a new `onGap()` handler, then resets to the normal backfill.
  - `index.ts` empties the hub buffer and the store, so clients never see hours of hole.
  - That makes `RingBuffer.clear()` and `HistoryStore.clear()` new methods.

### Deploy

- `deploy/chia-grove.service` gains `Environment=HISTORY_DB_PATH=/var/lib/chia-grove/history.sqlite`, next to the other two databases.
- Merging doesn't deploy. The PR says the next `deploy.sh` run picks it up, and that the first start after it begins empty.

## Testing

- **`HistoryStore`** (temp directory):
  - append then load round-trips
  - capacity trimming
  - media upsert and prune
  - a protocol mismatch gives an empty result
  - a corrupt file gives an empty result, gets renamed, and the next open is clean
  - a write error doesn't throw
- **`resumePoint`:** plain blocks, a reorg in the middle, and no blocks.
- **Poller:**
  - resume probes `lastHeight + 1` and doesn't backfill
  - a reorg against the resumed `known` reports the right fork
  - a gap over `BACKFILL_BLOCKS` calls `onGap` and backfills
- **Restore:** a restored NFT whose verdict is now blocked loses its media entry and goes out with `mediaFilter: "blocked"`.
- **By hand:** run the server, let a few blocks arrive, restart it, and the snapshot holds them, with no duplicate heights.
