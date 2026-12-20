# Moments (Phase 3, step 4)

## Intent

Now and then the chain does something big: a whale coin moves, a block pays
unusual fees, a collection mints in a wave. Each theme should notice. The
camera eases toward the block for a few seconds, a caption names what
happened, and then the scene goes back to its usual drift. It is the first
thing that turns a passive scene into one with events worth watching, and
the Phase 4 kiosk builds on it.

## Thresholds, from a measured day

All 4,608 mainnet blocks from 9,734,981 to 9,739,588 (1,652 transaction
blocks, 23.5 h, ending 2026-12-20) went through the server's own
`classifyBlock`:

| Measure (per transaction block) | p50     | p99   | p99.8  | max     |
| ------------------------------- | ------- | ----- | ------ | ------- |
| Largest XCH coin spent          | 0.875   | 6,553 | 45,470 | 100,000 |
| Block fees (XCH)                | 0.00009 | 0.011 | 0.023  | 0.102   |
| Mints (NFT and DID)             | 0       | 1     | 20     | 21      |

The thresholds:

| Kind        | Rule                                                                                 | Count that day |
| ----------- | ------------------------------------------------------------------------------------ | -------------- |
| `whale`     | one XCH spend sends at least 10,000 XCH to addresses outside the block's spent coins | 9              |
| `fees`      | the block's fees are at least 0.02 XCH                                               | 6              |
| `mint-wave` | at least 10 NFT mints in one block                                                   | 5              |

That is about 20 a day, a little under one an hour.

- The five mint waves came about 12 minutes apart over 75 minutes (20 to 22
  NFT mints each), which looks like one minting run. The script did not record
  collections.
- **Why the whale rule is about outputs.** Twelve blocks spent a coin of 10,000
  XCH or more. Three of them only sent most of the value back to the
  spender's own address: a hot wallet re-spending its balance. "A big coin
  was spent" would caption those as transfers.
  - The rule runs the spend's puzzle and sums its `CREATE_COIN` outputs to
    puzzle hashes that are not among the block's spent coins.
  - It looks at every XCH spend, not only the big coin, because a standard
    wallet can create all of a transaction's outputs from one of its coins.
  - It only runs in a block whose XCH spends total at least 10,000 XCH: 12
    blocks that day, about 50 ms each.
  - The day's largest was 100,000 XCH sent from a 100,000 XCH coin.
- A trade surge (10 or more trades in a block happened 17 times) and big blocks
  were considered and left out. The roadmap names three kinds, and `kind` is
  open, so more can come later without a protocol bump.

## Approaches

1. **Server detects, client directs (chosen).** The server emits a
   `MomentEvent` after a block's sprouts. It is in the ring buffer and in
   history, so replay and reconnect see it. The client's director decides
   whether it plays.
2. **The client detects from sprouts.** No server change, but each client
   would recompute thresholds. Moments would also be lost from history for
   any client the buffer has already evicted sprouts for. The v8 wire already
   has `MomentEvent` for this reason.
3. **Each theme reacts in its own event handler.** This duplicates the gating
   (liveness, snapshot, cooldown, input yield) six times.

## Server

`server/src/classify/moments.ts`: `detectMoments(block, events):
MomentEvent[]` (pure).

- `whale`: `amount` is the most one spend sent outside the block's spent
  addresses; `coinId` is that spend's coin. Puzzles run (`Program.run`, cost
  cap 11 billion) only when the block's XCH spends total at least
  `WHALE_MOJOS`. A spend that fails to run is skipped.
- `fees`: `amount` is the block's fees.
- `mint-wave`: `count` is the number of NFT mints (`kind === "nft" && mint`).
- The constants `WHALE_MOJOS`, `FEE_MOJOS` and `MINT_WAVE` hold the thresholds.
- Moments are in priority order: `whale`, `mint-wave`, `fees`. A block can
  carry more than one.
- `server/src/index.ts` appends them after `classifyBlock`'s events. The
  fallback path, used when classification failed, emits none.

## Client

`web/src/moments/director.ts`: `MomentDirector` (pure).

- **It plays a moment only when:**
  - its kind is known
  - its block is the last block seen, and that block was live (under
    `LIVE_AGE_S`, 120 s, the sound's rule)
  - it is the first moment for that block
  - at least `COOLDOWN_S` (60 s) has passed since the last beat, and
    `KIND_COOLDOWN_S` (600 s) since the last beat of the same kind, so a
    sustained fee storm does not beat every minute
  - The live age is the themes' 120 s, not `replay.ts`'s own 5 s
    `LIVE_AGE_S`.
- **Snapshots:** `main.ts` passes `feed.catchingUp`. Anything dispatched while
  a snapshot is still draining never plays. That covers a fresh connect, a
  reconnect, and a replay's backdrop.
- **Replay:** a replay's window steps come after catch-up with rewritten
  timestamps, so their beats play, like the sound does.
- **Reorgs:** `SeenBlocks` already drops a moment at or above a fork.

`web/src/moments/caption.ts`:

- `momentLine(m)` (pure) gives the caption text:
  - `whale · 100,000 XCH moved`
  - `fee spike · 0.102 XCH in one block`
  - `mint wave · 21 NFTs minted`
- `MomentCaption` is a DOM pill (`#moment`), bottom centre, above the replay
  pill. It shows for `BEAT_SECONDS` and is shown even when the theme declines
  its beat.

`Visualization.playMoment?(m): boolean`: the theme starts its beat, or
declines it. It declines when:

- reduced motion is on
- a deep-link focus is showing
- the viewer used the scene in the last `INPUT_QUIET_S` (10 s)
- the theme's own busy state applies: a gallery piece is zoomed, the board is
  in history or block detail, or timelord is pinned in history

Input during a beat cancels it with a quick ease-out.

`web/src/themes/shared/camera-beat.ts`: `CameraBeat` (pure).

- An envelope `weight(t)`: ease in over 1.5 s, hold, ease out over 2 s, for
  `BEAT_SECONDS` (9) in all.
- `cancel()` eases out over 0.6 s from wherever it is.
- `noteInput()` records the input time for `INPUT_QUIET_S`.
- **Parked targets.** `request(height, t)` parks the beat until the theme can
  place its block. Timelord's `HoldQueue` holds a live block for about 1.8 s
  after the director has seen it. A beat whose block has not appeared within
  `PARK_S` (5 s) is dropped. Each frame the theme resolves the block's
  position; while it can't, the weight stays 0.
- The theme publishes the beat's kind in `window.__groveStats.beat` (null when
  idle) via `noteBeat`, as `focusedHeight` is published.
- `blend(base, beat, w)` mixes two camera poses (position and look-at), which
  the themes apply.

## Per theme

| Theme    | Beat                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------- |
| Grove    | eases to 12 units from the block's cluster, on the camera's side, 6 up, looking at the cluster |
| Farm     | eases over the block's row, 9 out from it and 6 up, looking along the row                      |
| Mine     | eases to 14 units from the block's cell, on the camera's side, 9 up                            |
| Timelord | dollies in to 55% of its distance and aims at the block's crystal                              |
| Gallery  | steps back and up for a wide view of the wall, and the lamps flare                             |
| Board    | pushes in 8% toward the ledger's top rows, the newest (15% cropped the block column)           |

The board and gallery have no block position worth flying to, so their beats
are about the whole display.

## Demo and tests

- **Demo:** every 5th live block carries one moment, rotating through the
  kinds. The values are fixed, not drawn from a PRNG, so the seeded data and
  every baseline stay as they are.
  - The first live block is at 8 s and screenshots settle at 1 s, so no moment
    reaches the screenshot window.
  - `?moment=whale|fees|mint-wave` makes the first live demo block carry that
    kind, and lands it at 1 s instead of 8 s, for checking by hand and for e2e.
    Simulated frames are costly in CI's software renderer.
- **e2e:** `moments.spec.ts`, for every theme with `?moment=whale`:
  - after the first live block, `#moment` shows the whale line
  - `__groveStats.beat` is `"whale"`
  - there are no console errors

  One more case: a key press during grove's beat sets `beat` back to null.

- **Sound:** none for now (deferred).

## Non-goals

- Pool or exchange names for whales.
- Thresholds that adapt over time.
- A moment history list.
- Sound.
- Kiosk mode (Phase 4).

## Anti-goals

- A beat that fights the viewer's drag or a deep link.
- Beats for history on a connect.
- Shifting the seeded demo data.

## Left to the builder

Exact offsets, within each theme's framing, and the caption's styling, which
should match `#replay`.
