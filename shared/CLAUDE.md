# shared/

`@grove/shared` — TypeScript event types only. No build step; both server and web import the `.ts` source directly.

Entry point: `shared/src/index.ts`

## Event types

| Type               | When emitted                                                    |
| ------------------ | --------------------------------------------------------------- |
| `BlockEvent`       | Every new block                                                 |
| `SproutEvent`      | Every classified coin spend                                     |
| `AmbientEvent`     | Each poll cycle (mempool, netspace)                             |
| `ReorgEvent`       | Chain reorg detected                                            |
| `ContentFlagEvent` | Late SafeSearch verdict for an already-emitted NFT image spend  |
| `PriceEvent`       | XCH/USD spot + 24 h change, every ~2 min (sticky, like ambient) |
| `MomentEvent`      | A rare event the server picked out (v8; none emitted yet)       |
| `Hello`            | First message on every connection (protocol version)            |
| `Snapshot`         | Sent after `Hello` on connect (full ring buffer)                |
| `Batch`            | Live streaming: one or more events per frame                    |

`SproutEvent` carries `mediaFilter` stamped inline by the ContentFilter cheap-signals tier before the event reaches the Hub. (The per-signal `signals?: string[]` field was removed in protocol v5 — clients never consumed it.)

`BlockEvent` gains optional `mempoolIncluded` / `mempoolRemaining` (protocol v6) on live blocks only: the server's `MempoolTracker` polls coinset's `get_all_mempool_tx_ids` and counts ids that vanished since the previous live block. The timelord theme uses it to pull that share of its mempool vortex into the new block's slot.

Protocol v8 is additive over v7:

- `BlockEvent.rewards?: BlockWin[]`: who won this block and the non-transaction blocks since the previous transaction block, oldest first, this block last. Each `BlockWin` is `{ height, farmer, pool }`, the reward puzzle hashes from that block's record. Solo is `farmer === pool`; the pool hash names a farm (usually a plot NFT's singleton), never a pool operator. It is absent when unknown (a `/block` lookup whose walk back failed, history from before v8).
- `SproutEvent.trade?: true`: the spend settles an offer (its coin, or its CAT/NFT inner puzzle, is settlement payments).
- `MomentEvent { type: "moment"; kind: string; height; coinId?; amount?; count? }`: `kind` is open, and clients ignore kinds they don't know. `SeenBlocks` orphans a moment by height like a sprout.
