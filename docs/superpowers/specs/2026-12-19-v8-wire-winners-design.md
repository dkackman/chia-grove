# Phase 3, step 2: protocol v8 and block winners

The user said "merge it and start the v8 wire step" and earlier "just dive in, use your judgment". Every call below is mine, recorded so it can be corrected.

## Intent

Put the whole v8 wire shape in place in one protocol bump (so steps 3 and 4 don't bump again), and give every theme a visual for _who won the block_. Today a block is anonymous; on chain, every block names the farmer who won it.

## Verified on mainnet (this step's probes, blocks ~9736800–9737450)

- **Winners.** Every block record, transaction block or not, carries its winner: `farmerPuzzleHash` and `poolPuzzleHash`.
  - **Correction to the Phase 3 overview.** It planned to read winners from `rewardClaimsIncorporated`. That list lags. A transaction block's claims cover the _previous_ transaction block and the non-transaction blocks before it, not the block itself: block 9737351's claims are heights 9737342–9737346. Built on it, "who won this block" would show the wrong block's winner.
  - **So:** the poller already fetches every height. It collects each record's two hashes and hands the transaction block the winners of itself and of the non-transaction blocks since the previous one.
- **Solo vs pooled.** `farmer === pool` means the farmer keeps both rewards (solo). Otherwise the pool reward goes elsewhere, usually a plot NFT's per-farmer singleton. That hash identifies a farm, not a pool, so the scene never names a pool.
- **Trades.** A spend settles an offer when the spent coin's puzzle hash is `settlementPaymentHash` (XCH), or when its parsed CAT or NFT inner puzzle (`p2Puzzle.puzzleHash`) is.
  - In 600 blocks: 52 XCH, 1 CAT, 1 NFT. A dump of whole settlement blocks showed that the CAT and NFT spends there aren't settlement-held, so the rule isn't missing a layer.
  - One real spend of each kind is pinned in `server/test/fixtures/v8-mainnet.json`.

## The v8 shape (all additive, all optional)

- `BlockEvent.rewards?: Array<{ height: number; farmer: string; pool: string }>`
  - It lists the blocks won since the previous transaction block, oldest first, ending with this block's own height.
  - Puzzle hashes are hex with no `0x`.
  - It is absent when unknown: a `/block` lookup whose walk back failed, or history from before v8. (A backfill anchor that isn't a transaction block seeds the list by walking back, so the first block after it matches `/block`; review fix.)
- `SproutEvent.trade?: true`
  - The spend settles an offer.
  - It is a flag, like `mint`, never a new `kind`.
  - Step 3 draws it.
- `MomentEvent { type: "moment"; kind: string; height: number; coinId?: string; amount?: string; count?: number }`
  - The type is defined now and nothing emits it yet; step 4 does that.
  - `kind` stays an open string, so step 4 can add kinds without a bump. Clients ignore kinds they don't know.
  - `SeenBlocks.filterSnapshot` treats a moment like a sprout, so a moment at or above an applied reorg's fork is dropped.
- `PROTOCOL_VERSION` becomes 8.
  - **History:** the store keeps v7 rows (v8 is a superset), so the first v8 deploy doesn't empty the saved history. It still drops rows from any other version.

## Winners on screen

There is one shared helper, `web/src/themes/shared/winners.ts`, with four parts:

- **Solo test:** `farmer === pool`.
- **Colour per farm:** a hue from the pool hash. Solo wins are always gold, so the rare one stands out.
- **Short id:** the first 6 hex of the farmer hash. It's ASCII, so the board's flap glyphs can show it.
- **Line of text**, which comes in two forms:
  - `won by 9fbde1 · solo`
  - `3 blocks won · 2 farms · 1 solo`

| Theme    | Winner visual                                                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| board    | The block header row (live and detail) ends with a short winners field, `WON BY 9FBDE1` / `SOLO 9FBDE1` / `3 WON 1 SOLO`, dropped when the row has no room. Both the field and the board's flap glyphs are ASCII. |
| timelord | The HUD's hovered-block summary gains the winners line.                                                                                                                                                           |
| gallery  | The brass block plaque gains the winners line, kept per height from block events.                                                                                                                                 |
| grove    | A mote of light per win rises from the block's slot, in the farm's colour; a solo win is a larger gold one.                                                                                                       |
| farm     | A small pennant per win on the row's end post, in the farm's colour; solo is gold.                                                                                                                                |
| mine     | A small ore block per win on the block's island chunk, in the farm's colour; solo is gold. This widens `onBlockExtra` to receive the event.                                                                       |

- **Demo:** the demo emits one win per block at its own height. They are drawn from a second PRNG seeded from the demo's seed, so the demo's existing data (and baselines) don't shift; only the new visuals change screenshots.

## Approaches considered

- **Winners from `rewardClaimsIncorporated`**: rejected because the list lags (above).
- **Per block `/block` lookups for winners in the client**: rejected. It costs extra fetches and doesn't work for history.
- **A full per-theme art pass with named pools**: rejected. There is no honest pool name to show, and the visuals stay small and consistent instead.

## Goals, non-goals, anti-goals

- **Goal:** one bump that steps 3 and 4 build on; winners visible in every theme.
- **Non-goals:**
  - trade visuals (step 3);
  - moments and their detection (step 4);
  - sound for wins (deferred);
  - pool names.
- **Anti-goals:**
  - shifting the demo's seeded data;
  - a theme that breaks when `rewards` is absent (old history, fallback blocks);
  - claiming to know a pool.

## Left to the builder

The exact geometry, sizes and fade timings of the grove, farm and mine marks, within each theme's existing style and draw budgets.
