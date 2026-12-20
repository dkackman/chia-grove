# Trade visuals (Phase 3, step 3)

The server flags a spend that settles an offer with `SproutEvent.trade` (protocol v8, step 2). This step makes those spends visible in every theme. Only the web app changes.

## Intent

A trade is the chain doing commerce, and it looks like any other spend today. A visitor should be able to tell, at a glance and in the idiom of the scene, that "this coin changed hands through an offer".

## What the data allows

- Over 600 mainnet blocks, settlements numbered XCH 52, CAT 1 and NFT 1. **XCH carries the design.** A cue that reads only on NFTs or CATs would almost never be seen live.
- The two legs of an offer can't be paired, because the wire carries no offer id. So a trade is drawn as a property of its own spend. Nothing links one leg to another.
- An offered NFT is usually spent twice in a block, and only the spend out of the settlement puzzle carries the flag. Where a theme dedupes by launcher, the flag must be able to upgrade a piece already shown.

## Approaches considered

1. **Arcs between a block's traded spends.** Rejected, because the pairing would be a guess, and a parallel pool needs its own reorg, wrap and replay handling.
2. **A separate marker object per trade in every theme.** Rejected as the default for the same pooling cost (the step 2 findings on caps and pruning). Mine uses it only because tinting doesn't work there; see below.
3. **Chosen: the spend's own instance wears a trade colour.** A tint on the instance it already has inherits reorg clearing, slot wrap, harvest, laps, replay and reduced motion for free.

## The colour

`TRADE_INK = 0xff6f4f` (coral) and `TRADE_HUE` live in `themes/shared/trades.ts`. It is distinct from:

- the board's `KIND_INK` (green, sky, rose, violet)
- the mint gold and `SOLO_GOLD` (yellow)

## Per theme

- **Grove, farm:** a traded spend's instance colour takes `TRADE_HUE`, with the kind's own lightness and saturation ranges kept. A traded spend is a coral blade of grass, coral wheat, a coral mushroom or gourd, or a coral bloom or sunflower. The kind's shape still tells what was traded; the colour says it was a trade.
- **Timelord:** a traded XCH coin or CAT gem is coral instead of its amount or asset colour. NFT cards are unchanged (deduped by launcher).
- **Mine:** an instance tint multiplies the grass texture and turns muddy, so mine seats a **coral coin lying flat** (the review found a coin on edge goes to a sliver as the camera orbits) on the block's cell for each traded spend. The coin is unlit, so it holds through night and storm, and its shape keeps it apart from the winner gems, whose hue can be anything. It goes through the existing `SpecialSeats` with the id `trade:<coinId>`, and is cleared like the winner gems: on a reorg, and on a lap through `clearIds`. It is seated before the NFT painting dedupe, so a traded NFT whose painting already hangs still gets its coin. The winner-gem class is generalized to take its geometry, so both share one implementation.
- **Board:**
  - Traded XCH and CAT spends are not folded into their block's aggregate. Each gets a ledger line of its own, between the aggregates and the NFT rows, in arrival order. `toDisplayRows` and `BlockLedger` change together (a test pins them equal).
  - **Wide board:** the status column says `TRADED`; a mint's `★ NEW` still wins.
  - **Narrow board:** the asset field says `TRADED` for XCH and NFT. A CAT keeps its ticker.
  - The word is inked `TRADE_INK` through `tintCells`.
- **Gallery:** the red "sold" dot now means sold: only a spend flagged `trade` earns it, whether at hang time or later through the repeat-event path. A plain transfer hangs with no tag. History restored from before v8 carries no flags, so its pieces lose their dots. That's accepted: the history rolls over within hours, and the dot would otherwise be a claim the gallery can't back.
- **Detail card (all themes):** a single traded spend shows a line, "settled an offer". Board aggregates no longer contain trades, so an aggregate never claims one.

## Demo

A spend is a trade when a hash of its `coinId` says so:

- XCH: 1 in 50
- CAT: 1 in 25
- non-mint NFT: 1 in 4

This draws no PRNG value, so the seeded demo data and `demo-winners.test.ts` are unchanged, and a 90-block backlog holds dozens of trades.

## Non-goals

- Sound (rulings: no new note; it would move the sound e2e counts for a rare event).
- Pairing offer legs.
- Trade counts in any header or HUD.

## Testing

- Pure tests for each theme's colour choice, the board's row text and folding, `hangTag`, the demo flag rate and the mine coin seating.
- The e2e baselines are regenerated in CI.
- Each theme is screenshotted at real camera distance before sizes are pinned.
