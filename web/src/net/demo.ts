import type { BlockWin, GroveEvent, MomentEvent, SproutEvent, SproutKind } from "@grove/shared";
import { demoNftImage } from "./demo-art.js";
import { mulberry32 } from "../themes/shared/util.js";

// The demo's own PRNG, seeded once when this module loads (before any scene is
// built). three.js draws Math.random for every object's uuid, so sharing it
// would make a scene's object count change the demo's data.
const seed = Math.floor(Math.random() * 2 ** 32);
const random = mulberry32(seed);
// Block winners draw from a stream of their own, so adding them didn't shift
// any of the demo's other data (or every scene's baseline screenshot).
const winRandom = mulberry32(seed ^ 0x9e3779b9);

const hexFrom = (rand: () => number, bytes: number): string =>
  Array.from({ length: bytes * 2 }, () => "0123456789abcdef"[Math.floor(rand() * 16)]).join("");
const randomHex = (bytes: number): string => hexFrom(random, bytes);

// a handful of farms, weighted like a few big farms and a long tail; the last
// one farms solo (it keeps the pool reward: farmer === pool)
const DEMO_FARMS = Array.from({ length: 8 }, (_, i) => {
  const farmer = hexFrom(winRandom, 32);
  return { farmer, pool: i === 7 ? farmer : hexFrom(winRandom, 32), weight: 8 - i };
});
const FARM_WEIGHT = DEMO_FARMS.reduce((sum, f) => sum + f.weight, 0);

/** Who won a demo block. Demo heights are contiguous, so each block wins only itself. */
function demoWinner(height: number): BlockWin {
  let pick = winRandom() * FARM_WEIGHT;
  const farm = DEMO_FARMS.find((f) => (pick -= f.weight) < 0) ?? DEMO_FARMS[0]!;
  return { height, farmer: farm.farmer, pool: farm.pool };
}

// a few stable fake CAT asset ids so colonies form by color
const DEMO_ASSET_IDS = Array.from({ length: 6 }, () => randomHex(32));

const DEMO_CATS: Array<{ name: string; ticker: string } | undefined> = [
  { name: "Spacebucks", ticker: "SBX" },
  { name: "Marmot", ticker: "MRMT" },
  { name: "Stably USD", ticker: "USDS" },
  { name: "Chia Holiday 2021", ticker: "CH21" },
  undefined, // unknown CAT — no registry entry
  undefined,
];

const DEMO_NFT_IDS = [
  "nft14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4skd8c6g",
  "nft1ehxumnwdehxumnwdehxumnwdehxumnwdehxumnwdehxumnwdehxscu9kvc",
  "nft1zgfpyysjzgfpyysjzgfpyysjzgfpyysjzgfpyysjzgfpyysjzgfq682z48",
  "nft1xs6rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs6qwu3rh2",
  "nft12et9v4jk2et9v4jk2et9v4jk2et9v4jk2et9v4jk2et9v4jk2etquh65s4",
  "nft10pu8s7rc0pu8s7rc0pu8s7rc0pu8s7rc0pu8s7rc0pu8s7rc0puqpqmyv9",
];

// a pool of stable demo NFTs (each a fixed launcher id) so the gallery can dedup
// by launcher and replay repeat activity as pings instead of every event being a
// brand-new piece — and so the wall shows a fuller mix than the 6 nft ids alone
const DEMO_LAUNCHERS = Array.from(
  { length: 20 },
  (_, i) => "ee" + i.toString(16).padStart(62, "0")
);

function randomKind(): SproutKind {
  const roll = random();
  if (roll < 0.85) return "xch";
  if (roll < 0.94) return "cat";
  if (roll < 0.98) return "nft";
  return "did";
}

function sprout(height: number, sink?: DemoSink): SproutEvent {
  const kind = randomKind();
  const event: SproutEvent = {
    type: "sprout",
    kind,
    height,
    coinId: randomHex(32),
    // log-uniform mojo amounts from 1000 to ~100 XCH
    amount: String(Math.floor(10 ** (3 + random() * 11))),
  };
  if (kind === "cat") {
    const idx = Math.floor(random() * DEMO_ASSET_IDS.length);
    event.assetId = DEMO_ASSET_IDS[idx];
    const cat = DEMO_CATS[idx];
    if (cat) {
      event.catName = cat.name;
      event.catTicker = cat.ticker;
    }
  }
  if (kind === "nft") {
    const i = Math.floor(random() * DEMO_LAUNCHERS.length);
    event.launcherId = DEMO_LAUNCHERS[i];
    event.nftId = DEMO_NFT_IDS[i % DEMO_NFT_IDS.length];
    event.dataUri = demoNftImage(event.launcherId); // same launcher → same art
    event.mediaKind = "image";
    if (random() < 0.25) event.mint = true;
    // exercise the content filter offline: ~12% sensitive (blur), ~6% blocked (hidden)
    const filterRoll = random();
    if (filterRoll < 0.06) event.mediaFilter = "blocked";
    else if (filterRoll < 0.18) event.mediaFilter = "sensitive";
    // exercise the async content-flag patch path offline
    if (event.kind === "nft" && event.launcherId && filterRoll >= 0.18 && filterRoll < 0.21) {
      const launcher = event.launcherId;
      setTimeout(
        () =>
          sink?.batch([
            {
              type: "content-flag",
              launcherId: launcher,
              mediaFilter: "sensitive",
            },
          ]),
        4000
      );
    }
  }
  // a hash of the coin id, not a PRNG draw, so the seeded demo data is unchanged
  if (demoTrade(event)) event.trade = true;
  return event;
}

const TRADE_ODDS: Record<SproutEvent["kind"], number> = { xch: 50, cat: 25, nft: 4, did: 0 };

/** Whether the demo makes this spend an offer settlement (about 1 in 50 XCH, 1 in 25 CAT, 1 in 4 non-mint NFT). */
export function demoTrade(e: SproutEvent): boolean {
  const odds = TRADE_ODDS[e.kind];
  if (odds === 0 || e.mint) return false;
  return parseInt(e.coinId.slice(0, 6), 16) % odds === 0;
}

/**
 * Where the demo delivers its events: the same two paths a real socket's
 * messages take in `GroveFeed` (a `snapshot` goes through `SeenBlocks` dedupe,
 * then both through the `DrainQueue`), so `?demo=1` exercises the real pacing
 * and dedupe rather than dispatching straight to the theme.
 */
export interface DemoSink {
  snapshot(events: GroveEvent[]): void;
  batch(events: GroveEvent[]): void;
}

// Mean Chia block interval; the backlog is spaced at this so its blocks look
// like real history: all but the newest couple are past themes' 120 s replay
// cutoff, so the backlog appears without per-block celebrations, as a real
// connect's snapshot does.
const BLOCK_INTERVAL_S = 52;
const BACKLOG_BLOCKS = 90;
const LIVE_BLOCK_MS = 8000;
// One live block in this many replaces the previous block (a 1-deep reorg), so
// every theme's reorg path gets exercised offline too.
const REORG_EVERY = 12;

/**
 * Spends in a demo block, shaped like mainnet's: most blocks carry a few
 * dozen, some are nearly empty, and now and then one is several times the
 * median (log-normal around ~22, clamped to 1..160). Uniformly small blocks
 * left the farm's rows and the mine's cells four-fifths bare, which is not
 * what the live scenes look like.
 */
export function demoSpendCount(rand: () => number = random): number {
  // Box–Muller: one standard normal from two uniforms
  const n = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  return Math.max(1, Math.min(160, Math.round(22 * Math.exp(0.75 * n))));
}

export function blockWithSprouts(
  height: number,
  sink?: DemoSink,
  mempool?: { included: number; remaining: number },
  timestamp = Math.floor(Date.now() / 1000)
): GroveEvent[] {
  const count = demoSpendCount();
  return [
    {
      type: "block",
      height,
      headerHash: randomHex(32),
      timestamp,
      spendCount: count,
      fees: String(Math.floor(random() * 1e9)),
      mempoolIncluded: mempool?.included,
      mempoolRemaining: mempool?.remaining,
      rewards: [demoWinner(height)],
    },
    ...Array.from({ length: count }, () => sprout(height, sink)),
  ];
}

/** The synthetic connect snapshot: `BACKLOG_BLOCKS` past blocks ending just before `tip`. */
export function demoBacklog(tip: number, nowS: number, sink?: DemoSink): GroveEvent[] {
  const events: GroveEvent[] = [];
  for (let i = 0; i < BACKLOG_BLOCKS; i++) {
    const age = (BACKLOG_BLOCKS - i) * BLOCK_INTERVAL_S;
    events.push(...blockWithSprouts(tip - BACKLOG_BLOCKS + i, sink, undefined, nowS - age));
  }
  return events;
}

const DEMO_MOMENTS = ["whale", "fees", "mint-wave"] as const;
/** One live block in this many carries a moment. */
const MOMENT_EVERY = 5;
/** With `?moment=`, the first live block (carrying it) lands this soon instead of at 8 s. */
const FORCED_MOMENT_MS = 1000;

/**
 * The moment the `liveBlock`-th live block carries, if any: every 5th rotates
 * through the kinds, and `?moment=<kind>` puts that kind on the first (which
 * then lands at 1 s). Fixed values, no PRNG draw, so the seeded demo data is
 * unchanged. (Without `?moment=` the first live block lands at 8 s, after the
 * scene tests' screenshots.)
 */
export function demoMoment(
  liveBlock: number,
  height: number,
  forced: string | null
): MomentEvent | null {
  let kind: string | undefined;
  if (forced !== null) {
    if (liveBlock === 1 && (DEMO_MOMENTS as readonly string[]).includes(forced)) kind = forced;
  } else if (liveBlock % MOMENT_EVERY === 0) {
    kind = DEMO_MOMENTS[(liveBlock / MOMENT_EVERY - 1) % DEMO_MOMENTS.length];
  }
  switch (kind) {
    case "whale":
      return { type: "moment", kind, height, amount: "25000000000000000" };
    case "fees":
      return { type: "moment", kind, height, amount: "52000000000" };
    case "mint-wave":
      return { type: "moment", kind, height, count: 14 };
    default:
      return null;
  }
}

export function startDemo(sink: DemoSink): void {
  let height = 7_000_000;
  let mempool = 60;
  let liveBlocks = 0;
  const forcedMoment =
    typeof location === "undefined" ? null : new URLSearchParams(location.search).get("moment");

  sink.snapshot(demoBacklog(height, Math.floor(Date.now() / 1000), sink));

  const liveBlock = (): void => {
    // a live block takes a random share of the mempool (the backlog above doesn't)
    const included = Math.floor(mempool * (0.2 + random() * 0.6));
    mempool -= included;
    const inclusion = { included, remaining: Math.floor(mempool) };
    liveBlocks += 1;
    if (liveBlocks % REORG_EVERY === 0) {
      // the previous block is orphaned: its replacement arrives at the same height
      height -= 1;
      sink.batch([{ type: "reorg", forkHeight: height }]);
    }
    const moment = demoMoment(liveBlocks, height, forcedMoment);
    sink.batch([...blockWithSprouts(height++, sink, inclusion), ...(moment ? [moment] : [])]);
  };
  setInterval(liveBlock, LIVE_BLOCK_MS);
  // `?moment=`: the moment's block comes at once (1 s), so a check needs little simulated time
  if (forcedMoment !== null) setTimeout(liveBlock, FORCED_MOMENT_MS);

  // a synthetic quote random-walking around a plausible spot, so every
  // scene's price readout has something to show (and to tick) offline
  let usd = 0.86;
  const open = usd;
  const quote = () => {
    usd = Math.max(0.05, usd * (1 + (random() - 0.5) * 0.02));
    sink.batch([
      {
        type: "price",
        usd,
        change24h: ((usd - open) / open) * 100 - 1.2,
        at: Math.floor(Date.now() / 1000),
      },
    ]);
  };
  quote();
  setInterval(quote, 15_000);

  setInterval(() => {
    mempool = Math.max(5, Math.min(400, mempool + (random() - 0.5) * 40));
    sink.batch([
      {
        type: "ambient",
        peakHeight: height,
        mempoolSize: Math.floor(mempool),
        mempoolCost: String(Math.floor(mempool * 5e9)),
        // fee pressure rises with the backlog: clear at the low end, storms near 400
        mempoolFees: String(Math.floor(mempool * 5e9 * 4 * (mempool / 400) ** 2)),
        netspace: String(33n * 2n ** 60n),
      },
    ]);
  }, 2000);
}
