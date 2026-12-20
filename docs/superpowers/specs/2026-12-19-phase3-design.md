# Phase 3: new chain data — overview

The user said "start phase 3". Every choice below is my call, recorded so it can be corrected.

## Order (one protocol bump)

1. **Persistent history** (server only, no protocol change). A restart or deploy keeps the last few hours instead of showing a 150-block backfill. It comes first because it changes no wire format and no screenshots.
2. **Protocol v8 on the wire, and block winners.** The whole v8 shape lands here, all additive and optional, so later steps don't bump again. Winners get their visuals.
3. **Trades.** The server already sends the flag (step 2); this step adds the visuals.
4. **Moments**, with a camera beat per theme. They come last because that work is per-theme and has to yield to input, focus and travel.

## Verified on mainnet (2026-12-19, blocks 9737398–9737423)

- **Reward coins.** A transaction block's record lists `rewardClaimsIncorporated`: a pair of coins for each block since the previous transaction block. One coin pays 0.875 XCH to the pool puzzle hash. The other pays 0.125 XCH plus that block's fees to the farmer puzzle hash. Pool puzzle hashes repeat across blocks (big pools), and a solo farmer gets both coins.
- **Non-transaction blocks** (18 of 28 scanned) produce no `BlockEvent`, but their rewards are claimed in the next transaction block's list. So a transaction block's claims cover every block won since the last one.
- **Offer settlements.** Spends whose coin puzzle hash is `Constants.settlementPaymentHash()` (XCH), or whose CAT or NFT inner `p2PuzzleHash` is, appeared in 2 of 10 transaction blocks. The SDK's `CatInfo.p2PuzzleHash` and `NftInfo.p2PuzzleHash` exist. No CAT or NFT settlement showed up in that small sample; step 2 pins a fixture of each from a longer scan.

## The v8 wire shape (added in step 2)

- **`SproutEvent.trade?: true`**: the spend settles an offer. It is a flag, like `mint`, and not a new `kind`. A traded coin is still an XCH, CAT or NFT spend, and every client switch on `kind` (themes, sound's `DEGREE`) stays exhaustive.
- **`BlockEvent.rewards?: Array<{ height: number; farmer: string; pool: string }>`**: the blocks won since the previous transaction block, this one included. `farmer` and `pool` are puzzle hashes (hex). Solo is `farmer === pool`. (Correction from step 2: `rewardClaimsIncorporated` lags one transaction block, so the winners come from each block record's own `farmerPuzzleHash`/`poolPuzzleHash`; see `2026-12-19-v8-wire-winners-design.md`.)
- **`MomentEvent { type: "moment"; kind; height; ... }`**: a server-detected rare event, kept in the buffer so replay and history hold it. Its thresholds are set in step 4 from a day of measured blocks, not guessed. `SeenBlocks` and `ReplayGate` get explicit handling so a moment in a snapshot never fires its camera beat again.

## Constraints that run through the phase

- Demo additions draw from their own PRNG stream, so they don't shift the seeded demo data or every baseline.
- Moments stay out of the screenshot window, or are pinned with a URL override.
- Merging is not deploying. Anything the droplet needs (an env var, a directory) is in `deploy/` and called out in the PR.
