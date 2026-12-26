# Persistent History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hub's event history survives a server restart, and the poller resumes after the restored tip.

**Architecture:**

- A SQLite `HistoryStore` appends every published history event.
- On start, `index.ts` restores the buffer, the media entries and the current verdicts, then hands the poller a resume point.

**Tech Stack:** TypeScript, `node:sqlite`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-persistent-history-design.md`

## Global Constraints

- No wire protocol change and no client change.
- `HISTORY_DB_PATH` defaults to `./data/history.sqlite`; prod uses `/var/lib/chia-grove/history.sqlite`.
- Startup never fails because of the history file.
- Store write errors are logged and swallowed.
- Capacity is 10,000, the same as the `RingBuffer`.

## Review Focus

- **A corrupt, truncated or other-protocol file** gives an empty start, the file is renamed aside, and the next start is clean. Pinned in Task 1.
- **A reorg while the server was down** is reported with the right fork from the resumed `known`. Pinned in Task 3.
- **A long outage** (gap > `BACKFILL_BLOCKS`) clears history and backfills, so there's no hours-long hole. Pinned in Task 3.
- **A restored NFT whose verdict is now blocked or sensitive** goes out filtered, and a blocked one loses its art. Pinned in Task 2.
- **A crash mid-write** (rows without their media) still loads; art without an entry 404s as it does today. Pinned in Task 1 (each append is one transaction).

---

### Task 1: HistoryStore

**Files:** Create `server/src/web/history-store.ts`. Test `server/test/history-store.test.ts`.

**Produces:**

- `class HistoryStore`:
  - `constructor(path: string, capacity: number, opts?: { protocol?: number })`; `protocol` defaults to `PROTOCOL_VERSION`
  - `static open(path, capacity, opts?): HistoryStore | null`: never throws; a bad file is renamed `<path>.corrupt-<ms>` and a fresh store opened; null only if even that fails
  - `append(events: GroveEvent[], media: (launcherId: string) => MediaEntry | undefined): void`: one transaction, trims to capacity, swallows and logs errors
  - `load(): { events: GroveEvent[]; media: Array<[string, MediaEntry]> }`: never throws; prunes orphan media rows
  - `clear(): void`
  - `close(): void`

**Steps:**

- [ ] 1. Tests:
  - round-trip
  - trims to capacity
  - media upserted for NFT sprouts and pruned when their events are trimmed
  - a protocol mismatch gives empty
  - garbage bytes at the path: `open` returns a store, the original is renamed `.corrupt-*`, and `load` is empty
  - a bad JSON row is skipped
  - `append` after `close` doesn't throw
  - `clear` empties it
- [ ] 2. FAIL. 3. Implement. 4. PASS. 5. Commit.

### Task 2: Restore helpers, buffer clear and hub sink

**Files:**

- Create `server/src/web/history-restore.ts`.
- Modify `server/src/web/ring-buffer.ts` and `server/src/web/hub.ts`.
- Test `server/test/history-restore.test.ts`, `server/test/ring-buffer.test.ts` and `server/test/hub.test.ts`.

**Produces:**

- `resumePoint(events: GroveEvent[]): { lastHeight: number; known: Map<number, string> } | null`
- `restoreHistory(loaded, deps: { media: MediaIndex; verdict: (launcherId: string) => Disposition | undefined }): GroveEvent[]`:
  - puts the media entries back
  - for NFT sprouts: blocked → `media.delete` and `mediaFilter: "blocked"`; sensitive → `mediaFilter: "sensitive"`
  - returns the events
- `RingBuffer.clear(): void`
- `Hub` constructor option `onHistory?: (events: GroveEvent[]) => void`, called from `publish` with the non-sticky events only
- `Hub.restore(events: GroveEvent[]): void` pushes into the buffer without calling `onHistory` or sending

**Steps:**

- [ ] 1. Tests:
  - `resumePoint`: plain blocks give the last height; block 5, then reorg(4), then block 4′ gives `known` with 4 → h4′ and no 5; no blocks gives null
  - `restoreHistory`: an ok NFT keeps its media; blocked loses media and is stamped; sensitive is stamped; non-NFT events pass unchanged
  - `RingBuffer.clear` empties it
  - `Hub.onHistory` gets blocks and sprouts but not ambient or price
  - `restore` fills the snapshot without calling `onHistory`
- [ ] 2. FAIL. 3. Implement. 4. PASS. 5. Commit.

### Task 3: Poller resume and gap

**Files:** Modify `server/src/ingest/coinset-poller.ts` and `server/src/ingest/types.ts`. Test `server/test/coinset-poller.test.ts`.

**Produces:**

- `PollerOptions.resume?: { lastHeight: number; known: Map<number, string> }`
- `ChainHandlers.onGap?(): void`

**Steps:**

- [ ] 1. Tests (with the existing fake `RpcView`):
  - with resume at height 100 and peak 103: the blocks applied are 101..103, with no backfill from 103 − 150
  - with resume `known` holding 100 → "a" and the chain's 101 `prevHash` "b": `onReorg` gets the fork the existing logic computes, and no blocks above the fork are reported twice
  - with resume at 100 and peak 400 (backfill 150): `onGap` is called once, then the backfill starts at 400 − 150
- [ ] 2. FAIL. 3. Implement (the gap check happens in the first `resync`, before `walkTo`). 4. PASS. 5. Commit.

### Task 4: Wiring, deploy and docs

**Files:** Modify `server/src/index.ts`, `deploy/chia-grove.service` and `server/CLAUDE.md`.

**Steps:**

- [ ] 1. Wire it:
  - `HistoryStore.open(HISTORY_DB_PATH, 10000)`
  - `restoreHistory` → `hub.restore`
  - `resumePoint` → the poller's `resume`
  - `onHistory` → `store.append(events, id => media.get(id))`
  - `onGap` → `buffer.clear()` and `store.clear()`
  - close on SIGTERM
- [ ] 2. Deploy: `Environment=HISTORY_DB_PATH=/var/lib/chia-grove/history.sqlite`.
- [ ] 3. Docs: the `server/CLAUDE.md` Internals entry and the env table row.
- [ ] 4. By hand: `npm run dev:server` with a temp `HISTORY_DB_PATH`. Wait for the backfill and two live blocks, then stop it. Start it again: the log shows "history restored" with N events and the resume height, the first poll fetches only new heights, and a WebSocket snapshot has no duplicate block heights.
- [ ] 5. Full suite, typecheck, lint. Commit.
