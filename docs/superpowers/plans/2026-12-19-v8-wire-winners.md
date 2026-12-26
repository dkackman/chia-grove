# Protocol v8 and block winners: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the v8 wire shape (`rewards`, `trade`, `MomentEvent`) and show who won each block in all six themes.

**Architecture:**

- The poller collects every block record's farmer and pool hashes, and hands each transaction block the winners since the previous one.
- `classifyBlock` flags offer settlements.
- The web app gets one shared winners helper, and each theme gets a small mark or text line.
- The demo draws winners from a second PRNG seeded from the demo's own seed.

**Tech stack:** TypeScript, chia-wallet-sdk, node:sqlite, Three.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-v8-wire-winners-design.md`. The Phase 3 overview is `2026-12-19-phase3-design.md`.

## Global constraints

- Everything new on the wire is optional. A theme must render unchanged when `rewards` is absent.
- `PROTOCOL_VERSION` = 8. The history store keeps v7 rows.
- Demo winners never draw from the demo's main `random` stream.
- The board's text is ASCII only (flap glyphs).
- Solo is `farmer === pool`; no pool is ever named.

## Review focus

- **A block whose winners are unknown** (`rewards` absent: the fallback bare block, old history, the first block after a backfill anchor) renders exactly as today in every theme. Pinned in Tasks 4–6, each with a no-rewards test.
- **A reorg between a non-transaction block and its transaction block:** the collected winners above the fork are dropped and never attached to the replacement block. Pinned in Task 2.
- **`/block/:height` agrees with the live event:** same `rewards` for the same block. Pinned in Task 2.
- **A v7 history file** loads under v8, and a file from v6 or v9 still loads empty. Pinned in Task 1.
- **A moment in a snapshot at or above an applied reorg's fork** is dropped like a sprout. Pinned in Task 1.

---

### Task 1: The v8 shape

**Files:** `shared/src/index.ts`, `server/src/web/history-store.ts`, `web/src/net/seen-blocks.ts`; tests `server/test/history-store.test.ts` and `web/test/seen-blocks.test.ts`.

**Produces:**

- `BlockEvent.rewards?: BlockWin[]`, with `export interface BlockWin { height: number; farmer: string; pool: string }`
- `SproutEvent.trade?: true`
- `export interface MomentEvent { type: "moment"; kind: string; height: number; coinId?: string; amount?: string; count?: number }`, added to `GroveEvent`
- `PROTOCOL_VERSION = 8`, with a v8 comment line

Steps:

- [ ] **Test: "a v7 file loads under v8; v6 and v9 load empty".** Open with `protocol: 7` and append a block. Reopen with `protocol: 8` and the event is still there. Do the same with 6 and with 9, and the reopened store is empty.
- [ ] **Test: "a moment at or above an applied reorg's fork is dropped, like a sprout".** Mirror the existing sprout orphan test.
- [ ] Run both and watch them fail.
- [ ] **Implement:**
  - In history-store, add `const READABLE_SINCE = 7`. The store is emptied when the stored version is below 7 or above the current one.
  - In seen-blocks, add `case "moment":` sharing the sprout branch.
- [ ] Run them and watch them pass. Then run typecheck across the workspaces. Commit.

### Task 2: Winners on the server

**Files:**

- `server/src/ingest/types.ts`: `BlockInfo.farmer: string`, `pool: string`, and `BlockData.rewards?: BlockWin[]`
- `server/src/ingest/coinset-view.ts`: `toBlockInfo` takes the hex of `farmerPuzzleHash` and `poolPuzzleHash`
- `server/src/ingest/coinset-poller.ts`
- `server/src/classify/classify.ts`: `BlockInput.rewards?` → `blockEvent` copies it when it isn't empty
- `server/src/index.ts`
- `server/src/web/block-lookup.ts`
- tests: `coinset-poller.test.ts`, `classify.test.ts`, `block-lookup.test.ts`

The poller keeps `private wins: BlockWin[]`:

- `applyBlock` pushes `{ height, farmer, pool }` after a successful apply, for every height.
- On a transaction block it passes `rewards: wins` (this block included) in `BlockData`, then empties `wins`.
- A reorg drops the wins above the fork. A reset (`lastHeight = -1`, gap or deep reorg) empties them.
- The record must be pushed before `onBlock`, so it is in the list. But if `onBlock` throws, the retry must not push it twice: build the list as `[...wins, own]` and commit only on success.

`block-lookup` walks back from `height - 1` with `getBlockInfo` while the records aren't transaction blocks, at most 32 steps. Then it builds the same list.

Steps:

- [ ] **Tests (`FakeRpc` gains farmer/pool per block):**
  - "a transaction block carries the winners since the previous one, its own last": heights 10 (tx), 11, 12, 13 (tx) → block 13's rewards are heights 11, 12, 13.
  - "a reorg drops winners above the fork".
  - "a failed onBlock retried doesn't list its own win twice".
  - classify: "blockEvent carries rewards when given, omits the field when empty".
  - block-lookup: "rewards match the poller's for the same block".
- [ ] Run them and watch them fail. Implement. Run them and watch them pass. Commit.

### Task 3: The trade flag

**Files:** `server/src/classify/classify.ts`; test `server/test/classify.test.ts`, which uses `server/test/fixtures/v8-mainnet.json` (one real XCH, CAT and NFT settlement spend each).

Rules:

- An XCH spend is a trade when `coin.puzzleHash === settlementPaymentHash`.
- A CAT or NFT spend is a trade when the parsed `p2Puzzle.puzzleHash` is.
- Set `trade: true` only then, and never set it to false.

Steps:

- [ ] **Tests:**
  - "the mainnet XCH/CAT/NFT settlement spends are flagged trade". Build each `CoinSpend` from the fixture's hex.
  - "an ordinary spend has no trade field" (the existing simulator spends).
- [ ] Run them and watch them fail. Implement. Run them and watch them pass. Commit.

### Task 4: The winners helper and the demo

**Files:** create `web/src/themes/shared/winners.ts`; modify `web/src/net/demo.ts`; tests `web/test/winners.test.ts` and `web/test/demo.test.ts` (or the existing demo tests).

**Produces (`winners.ts`, all pure):**

- `isSolo(w: BlockWin): boolean`
- `farmId(w: BlockWin): string`: the first 6 hex of the farmer hash
- `winColor(w: BlockWin): THREE.Color`: solo gives gold `#f2c14e`; otherwise HSL(hue from the pool hash's first 6 hex, 0.55, 0.6)
- `winnersLine(rewards?: BlockWin[]): string`:
  - `""` when absent or empty
  - one win: `won by 9fbde1` or `won by 9fbde1 · solo`
  - more: `3 blocks won · 2 farms · 1 solo`, where the solo part only appears when there is a solo win

Demo:

- `const seed = …; random = mulberry32(seed); winRandom = mulberry32(seed ^ 0x9e3779b9)`.
- Eight fake farms; one of them is solo (farmer === pool).
- Each demo block gets `rewards: [{ height, … }]`, with the farm picked by `winRandom`.

Steps:

- [ ] **Tests:**
  - winners: each format above, plus a colour that is stable per pool, and gold for solo.
  - demo: "rewards don't shift the main stream". The same `Math.random` seed gives the same headerHash and spend count as before the change. Pin it with a recorded expected value from the current code, captured before editing.
- [ ] Run them and watch them fail. Implement. Run them and watch them pass. Commit.

### Task 5: Text themes (board, timelord, gallery)

**Files:**

- `web/src/themes/board/header.ts`, plus its callers in `board.ts`
- `web/src/themes/timelord/hud.ts`, plus `timelord.ts` (the record keeps `rewards`)
- `web/src/themes/gallery/pieces.ts`, plus `gallery.ts` (a height → rewards map, capped at 512 heights)
- tests in the matching `web/test/*` files

**Produces:**

- `boardWinText(rewards?: BlockWin[]): string`, which gives one of `WON BY 9FBDE1`, `SOLO 9FBDE1` or `3 WON 1 SOLO`, else `""`.
- `blockLabel` / `detailBlockLabel` gain an optional `rewards` argument. The field is appended after three spaces, only if the row still fits `BOARD_COLS`.
- The narrow board puts it on the head line when it fits `NARROW_COLS`.
- Timelord: `BlockSummary.rewards?` appends `winnersLine` as one more `·` part.
- Gallery: `blockPlaque(height, line)` draws a second, smaller line when `line` isn't empty, which makes the plaque a little taller.

Steps:

- [ ] **Tests:**
  - board: the field shows when it fits, is dropped when it doesn't, and the label is unchanged with no rewards.
  - timelord: the summary has the line when rewards are present, and is unchanged without them.
  - gallery: the plaque text lines (test the pure line builder).
- [ ] Run them and watch them fail. Implement. Run them and watch them pass. Commit.

### Task 6: Visual themes (grove, farm, mine)

**Files:**

- grove: a new `web/src/themes/grove/win-motes.ts`, called from `index.ts`'s block handler
- farm: a new `web/src/themes/farm/win-pennants.ts`, called from `index.ts`'s block case
- mine: a new `web/src/themes/mine/win-ore.ts`; `mine.ts` widens `onBlockExtra` to pass the event
- tests: a pure placement or colour function per module

Each mark is one `InstancedMesh` (or `InstancedKind`) of a small fixed capacity, with instance colour from `winColor` and solo drawn larger:

- **grove:** a mote that rises and fades over about 6 s from the block's slot. Live blocks only. It is skipped under reduced motion, and the motes are hidden when idle.
- **farm:** a pennant per win on the row's end post. It stays with the row, is cleared when the row is re-plowed or reorged, and holds at most 4 per row.
- **mine:** an ore block per win, seated on the block's cell through the existing `SpecialSeats` (as a cube special), or else at the cell centre on top. It is cleared with the cell on a reorg or lap.

Steps:

- [ ] **Tests:** each module's pure parts: placement, colour, the cap, and a clear on reorg or re-plow. Each also gets "no rewards → nothing placed".
- [ ] Run them and watch them fail. Implement. Run them and watch them pass. Run the full suite, typecheck and lint. Commit.

### Task 7: Docs and baselines

**Files:** `web/CLAUDE.md`, `server/CLAUDE.md`, `shared/CLAUDE.md` (the v8 line), and the root `CLAUDE.md` only if the data flow changed.

- [ ] Docs. Run the full suite, typecheck and lint. Commit.
- [ ] Run e2e locally for budgets on the touched themes, if it is practical. Baselines are regenerated in CI with the `update-baselines` label.
