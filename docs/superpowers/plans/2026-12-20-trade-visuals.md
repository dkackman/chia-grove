# Trade visuals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show offer-settling spends (`SproutEvent.trade`) in every theme.

**Architecture:** A shared `themes/shared/trades.ts` holds the colour. Each theme marks the spend's own instance with it. Mine seats a marker, because a tint would multiply into the grass texture. The board splits trades out of its aggregates, the gallery's sold dot becomes trade-only, and the demo flags trades from a coinId hash.

**Tech Stack:** TypeScript, Three.js, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-trade-visuals-design.md`

## Global Constraints

- `TRADE_INK = 0xff6f4f`; `TRADE_HUE` is its HSL hue.
- The demo draws no new PRNG values. `web/test/demo-winners.test.ts` passes unchanged.
- A mint's marks win over a trade's, on the board (`★ NEW`) and in the gallery (acquisition).
- No server or shared-type change.

## Review Focus

- An XCH trade must be visible in every theme, because XCH is nearly all mainnet trades. (Tasks 3–5.)
- An NFT whose first spend in a block is the unflagged one still shows the trade (gallery upgrade path, mine coin seated before the dedupe). (Tasks 4, 5.)
- The board's `BlockLedger.rows()` equals `toDisplayRows` with trades present. (Task 2.)
- A board aggregate's detail card never says "settled an offer". (Task 1.)
- A mine lap or reorg removes the coins with the other specials. (Task 5.)

---

### Task 1: Shared colour, demo flags, detail card

**Files:**

- Create: `web/src/themes/shared/trades.ts`
- Modify: `web/src/net/demo.ts` (in `sprout()`, after the event is built)
- Modify: `web/src/ui/detail-card.ts`
- Test: `web/test/trades.test.ts`

**Interfaces:**

- Produces:
  - `TRADE_INK: number`
  - `TRADE_HUE: number` (from `new Color(TRADE_INK).getHSL`)
  - `demoTrade(e: SproutEvent): boolean`, exported from `net/demo.ts`. It is true when `parseInt(coinId.slice(0, 6), 16) % N === 0`, with N = 50 for XCH, 25 for CAT and 4 for a non-mint NFT, and false for DID or a mint.

- [ ] Tests:
  - Over 5000 random coinIds, `demoTrade` rates fall within ±50 % of 1/50 (XCH), 1/25 (CAT) and 1/4 (NFT), and are 0 for DID and mints.
  - The `demo-winners` pinned values are unchanged.
  - `trade && !aggregate` → the card text contains "settled an offer"; with `aggregate.count > 1` it doesn't.
- [ ] Implement. The detail card's line is a `div` with class `trade` and the text "settled an offer", appended after the heading. Use the existing `el()` helper.
- [ ] Run `npx vitest run web/test` → PASS. Commit.

### Task 2: Board

**Files:** `web/src/themes/board/rows.ts`, `ledger.ts`, `palette.ts`, `board.ts`; tests in `web/test/board-*.test.ts`.

- [ ] Tests:
  - `rowText` of an XCH trade has `TRADED` in the status field, and a mint trade still shows `★ NEW`.
  - `narrowRowText`: an XCH or NFT trade has the asset `TRADED`; a CAT keeps its ticker.
  - `toDisplayRows([xch, xchTrade, cat, catTrade, nft])`: the aggregates exclude the trades, and the order is XCH aggregate, CAT aggregates, then trades (arrival order, newest-first input), then NFT, then DID.
  - `BlockLedger` fed the same spends one at a time gives equal `rows()`.
- [ ] Implement. `sectionOf` gets a trade section (1.5 → renumber 0..4). An individual XCH or CAT row is a `SproutEvent` in the display rows. `amount()` already formats XCH and CAT.
  - The status column needs the word as ink: export `tradeCells(row: DisplayRow, narrow: boolean): [start, len] | null` from `rows.ts`, giving the `TRADED` field's column span (wide status at column 8+1+3+1+12+1+11+1 = 38, length 6; narrow asset at column 4, length 6). It is null when no `TRADED` is shown.
  - `board.ts` tints those cells with `TRADE_INK` wherever it inks the TYPE field.
- [ ] Board tests, then the full suite → PASS. Commit.

### Task 3: Grove, farm, timelord tint

**Files:** `web/src/themes/grove/flora.ts`, `farm/crops.ts`, `timelord/timelord.ts`; tests `web/test/trade-tint.test.ts`.

- [ ] For each theme, in its plant path: when `event.trade`, replace the hue with `TRADE_HUE` and keep the kind's own saturation and lightness draws. Draw the same `rand()` values in the same order, so an untraded spend's pose is unchanged.
  - Timelord: an XCH coin or CAT gem gets `color.setHex(TRADE_INK, SRGBColorSpace)`.
- [ ] Test. Plant a traded XCH spend through `FloraSystem` and `CropSystem` (both construct under node, as the existing tests do), read `instanceColor` at the planted index, and check that its HSL hue is within 0.02 of `TRADE_HUE`. The same spend untraded must keep its old colour. For timelord, extract a pure `spendColor(event, out: Color): Color` in `timelord/layout.ts` and test it.
- [ ] Full suite → PASS. Commit.

### Task 4: Gallery sold dot is trade-only

**Files:** `web/src/themes/gallery/select.ts`, `gallery/index.ts` (legend text); test `web/test/gallery-select.test.ts` (or the existing file that tests `hangTag`).

- [ ] Tests for `hangTag`:
  - mint → `acquisition`
  - trade → `sold`
  - plain transfer → `none`
  - permanent → `collection`
- [ ] Implement. The return type gains `"none"`. `pieces.ts` hangs no tag for `none`. Its repeat-event path already adds the dot when `hangTag(event) === "sold"`, so a later flagged spend upgrades the piece. The legend reads "red dot = sold by offer".
- [ ] Full suite → PASS. Commit.

### Task 5: Mine trade coins

**Files:**

- Modify `web/src/themes/mine/win-ore.ts`: generalize into a `SeatMarkers` class, constructed as `(scene, geometry, cap, rotation?)`. Keep `WinOre` as a thin subclass or factory, so the ore tests still pass.
- Create: `web/src/themes/mine/trade-coins.ts`
- Wire: `web/src/themes/mine/index.ts`
- Test: `web/test/mine-trade-coins.test.ts`

**Interfaces:**

- `tradeCoinFor(event: SproutEvent): { id: string; color: THREE.Color; scale: number } | null`: `trade:${coinId}`, `TRADE_INK`, scale 1; null when not a trade.
- `TradeCoins`: `place(spec, height, chunk, seat)`, `clearAbove(h)`, `clearIds(ids)`, `count`. Geometry `CylinderGeometry(0.38, 0.38, 0.1, 20)` rotated to stand on edge, unlit. Cap `MAX_BLOCK_SLOTS * 2`.

- [ ] Tests:
  - `tradeCoinFor` is null for a plain spend.
  - place, `clearAbove` and `clearIds` change `count`.
  - Capacity: placing more than the cap leaves `count` at the cap.
- [ ] Wiring in `index.ts`. At the top of the sprout handler, before the NFT dedupe return: `const coin = tradeCoinFor(event); if (coin) { const seat = seats.next(1, coin.id); if (seat) tradeCoins.place(coin, height, chunk, seat); }`. The handler's height comes from its third argument. `clearIds(stale)` runs on a lap and `clearAbove(forkHeight)` on a reorg. Add a legend line `sw-trade` "coral coin — a spend that settled an offer", with a `.sw-trade` swatch in `style.css`, and give the grove, farm and board legends a matching line.
- [ ] Full suite, typecheck and lint → PASS. Screenshot grove, farm, mine and board in demo mode at real distance, and adjust sizes if needed (ledger each as a ruling). Commit.

### Task 6: Docs

- [ ] Add a "Trades" section to `web/CLAUDE.md`, after "Block winners". Commit.
