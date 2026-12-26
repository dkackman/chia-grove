# web/

Three.js browser app that renders the 3D scene. Built with Vite; dev server on `:5173` proxies `/ws` to `:8080`.

Open `http://localhost:5173/?demo=1` for synthetic events without a running server. Demo mode (`src/net/demo.ts`) feeds `GroveFeed` through the same paths a socket does: a 90-block backdated backlog as a snapshot, with mainnet-shaped block sizes (`demoSpendCount`: log-normal around ~22 spends, 1–160) so farm rows and mine cells fill as they do live (via `SeenBlocks` and the `DrainQueue`), then live blocks/ambient as batches, with a 1-deep reorg every 12th live block.

## Theme system

The frontend supports multiple visualizations ("themes") behind the `Visualization` interface (`src/themes/types.ts`). The registry in `src/themes/index.ts` lists each theme as a `ThemeEntry` (`id`, `label`, `blurb` for the scene picker, `load()`) and resolves the active one from `?theme=` query param or `localStorage["grove.theme"]` (default: `grove`). `load()` is a dynamic import, so each theme is its own Vite chunk and a visitor downloads only the scene they're viewing; `main.ts` loads it, then builds the scene bar and starts the feed (a failed chunk load — a stale tab after a deploy — reloads once). An entry's `id`/`label` must match its module's `Visualization` (asserted in `themes.test.ts`). Switching from the scene bar persists the choice and reloads; the WebSocket snapshot replay repopulates the new scene. Themes own their entire Three.js scene.

Six themes ship: `grove`, `farm`, `gallery`, `mine`, `board`, `timelord`. Shared helpers (instancing, textures, CAT colors, amount scales, PRNG) live in `src/themes/shared/`.

### Render loop (`src/themes/shared/render-loop.ts`)

Every theme gets its renderer and frame loop from `createRenderLoop(canvas)`: `loop.renderer`, a live `loop.reducedMotion` (+ `onReducedMotionChange`), `loop.onFrame` (hand straight to the handle's `onFrame`), `loop.onResize` for extra resize work, and `loop.start({ camera, update(dt, t), postfx | scene })`. It owns the 60 fps frame limiter, a page-visibility-aware `THREE.Timer` (no `t` jump after a hidden tab; `dt` clamped to 0.1 s), the resize handler (re-reads `devicePixelRatio`), and the adaptive-quality `QualityGovernor` (`quality.ts`): smoothed frame time >20 ms for 2 s steps the pixel-ratio cap 1.75 → 1.25 → 1, then sets `simpleGeometry` (themes listen via `loop.onQualityChange`; farm swaps its wheat for a ~19-triangle stand-in, `CropSystem.setSimpleGeometry`), then disables bloom (`PostFx.setBloomEnabled`); 20 s of fast frames steps back up, doubling the wait after each relapse.

`createPostFx` (`shared/postfx.ts`) takes an optional `grade` (`saturation` / `contrast` / `vignette`), a small pass between bloom and output; omitted = no pass. Grove, farm, gallery and mine set one.

### Portrait framing (`src/themes/shared/portrait.ts`)

`createPortraitFraming(camera)` keeps a landscape-composed scene's width on an upright phone: below aspect 1.15 it widens the vertical FOV (capped at 80°) and returns `distance` / `height` multipliers for the camera's stand-off (height grows faster, for a steeper view). Grove, farm and mine call it each frame; board, gallery and timelord have their own fit logic. The log starts collapsed on a first visit to a phone-sized viewport, upright or on its side (`ui/small-screen.ts`: ≤ 640 px wide or ≤ 500 px tall).

### `InstancedKind` (`src/themes/shared/instanced.ts`)

Shared `THREE.InstancedMesh` wrapper used by all themes:

- Constructor accepts `THREE.Material | THREE.Material[]` (array enables per-face BoxGeometry materials).
- `mesh.count` starts at 0 and grows as `plant()` is called — large caps (e.g. 10 000 for mine terrain) are cheap until filled.
- `Pose` has an optional `y?: number` for vertical offset (used by mine for terrain elevation).
- `clearWhere(predicate)` zeroes matching slots by scale-0 matrix — used for reorg culling without a full clear.
- `boundsRadius` / `boundsCenterY` constructor params pin the bounding sphere so raycasting works before the spiral fills out.

## Themes

### grove (`src/themes/grove/`)

Bioluminescent night meadow.

- `grove.ts` owns the Three.js renderer, camera orbit, and event dispatch. Exposes setter hooks (`setSproutHandler`, `setAmbientHandler`, etc.) wired by `start()` to `FloraSystem` and `Fireflies`, plus a live `reducedMotion` getter and `onReducedMotionChange` (every grove module has a `setReducedMotion`). The block hook gets `(pos, event, live)`: `live` is false for replayed history (`isReplayed` in `blocks.ts`: block timestamp > 120 s old), which skips the ripple, aurora flare, firefly dive and gust so a connect's snapshot doesn't fire hundreds of celebrations.
- `blocks.ts` — pure `BlockSlots` (block height → spiral slot; `rewind(forkHeight)` on reorg so the replacement chain grows from the fork's slot) and `isReplayed`. On reorg grove.ts rewinds the slots, `FloraSystem.clearAbove(forkHeight)` removes the sprouts (and hides their glows/wisps).
- `lantern.ts` — a small hot core (the flame, which gutters faster than the rest: `coreLevel`), a wide faint halo and a ground pool over the newest block's cluster; `lanternLevel(age)` fades it with time since the block's timestamp, so a dim lantern is a long quiet stretch.
- `FloraSystem` (`flora.ts`) uses `InstancedKind`. Grass, mushroom and bloom each have 3 geometry variants with a per-variant slot cap: grass 1600, mushroom 300, bloom 80; wisps are one pool of 160 sprites. Slots wrap (oldest overwritten). The ringed bloom variant is reserved for mints, which also birth hotter and cool slowly (`GLOW`) to a brighter resting glow than ordinary blooms. Glow/wisp sprites stay `visible = false` until planted (no empty draw calls); the bloom ground pools are a single `InstancedMesh` whose additive instance colour is the pool's opacity.
- `fireflies.ts` — `FlySwarm` is the pure motion model (tested): orbit angles accumulate `speed × agitation × dt` (so mempool-cost changes alter the rate, never jump the position), dives use a symmetric in/hold/out `diveEnvelope`, only visible flies dive, and swarm-size changes fade flies in/out via vertex colours. A live block sends `mempoolIncluded` fireflies (capped at `MAX_DIVERS`) diving into its cluster and `mempoolRemaining` sets the swarm size.
- `layout.ts` places blocks on a phyllotaxis (sunflower-seed) spiral. Within each block's cluster, `sproutOffset` uses `mulberry32` seeded from the coin id for deterministic, stable scatter.
- `palette.ts` provides scene colors; CAT asset colors are hashed into one of 12 bioluminescent hues by `themes/shared/cat-color.ts`.
- `sky.ts` scales moonlight with the session-relative netspace trend (`NetspaceTrend`: a 10-min EMA against a 6-h EMA baseline, +1 % → +0.25 brightness, clamped 0.55–1.1 — absolute netspace barely moves within a session) and pulses on new blocks. The moon is a vertex-billboarded shader disc (maria, limb darkening, halo; premultiplied blending so it hides the stars behind it) sat low on the horizon — the orbit camera only sees ~7° above horizontal. The aurora is a shader on an open cylinder arc (ray streaks, wavy hem, soft falloff on every edge), faint at rest and flaring on each block.
- `trees.ts` — the ring of dark conifers enclosing the meadow (`treeSpecs`, seeded and tested; one merged static mesh between the block spiral's edge and the ground disc's rim). Fogged almost black, the far side is the tree-line silhouette against the horizon glow/aurora and hides the disc's hard edge. `createMist` adds a band of slow-drifting ground mist at the trees' feet (an unlit, unfogged shader cylinder at `MIST_RADIUS`, feathered at its foot and top). Grass blades shade dark root → luminous tip via an `onBeforeCompile` patch in `flora.ts`.
- `ground.ts` is a procedural `ShaderMaterial` floor (with fog chunks): dark soil, faint moss patches, a domain-warped Voronoi mycelium network that breathes slowly, and block ripples drawn in-shader from a `RipplePool` (vec4 uniform per slot) — a soft wavefront that lights the mycelium in its wake. `glsl.ts` holds the shared hash/noise snippet.

### farm (`src/themes/farm/`)

Daytime crop field with serpentine rows. Each block is the next row, plowed by a tractor in alternating directions; crops sprout behind it (wheat=XCH, gourd=CAT, sunflower=NFT, scarecrow=DID). Chickens=mempool, sun brightness=netspace.

`CropSystem` uses `InstancedKind` with 3 geometry variants each; slot caps: wheat 1600, gourd 600, sunflower 80, scarecrow 160. Slots wrap (oldest overwritten). Gourds and scarecrows have `swayAmp` 0 (static, no per-frame upload); sunflower glow sprites are `visible = false` until planted. `CropSystem` tracks each planted crop's row (`harvestRow` on re-plow). An overflowing row wraps in laps offset across the bed (`lapOffset` in `layout.ts`).

`rows.ts` (pure, tested): `RowPlanner` maps height → row; when a block re-plows a row (field wrap after 48, or a reorg rewind) its old crops are harvested, and a reorg `rewind(forkHeight)` moves the allocation back so replacement blocks reuse the invalidated rows. `isReplayBlock` (timestamp older than 120 s) marks snapshot history: those blocks skip the pass, hens and gust and appear plowed as long ago as they were made (`Tractor.startRow(row, t, instantAgo)`).

The tractor (`tractor.ts`) drives a Catmull-Rom headland route (`headlandRoute`) into each new row — a U-turn past the row ends, or along an end headland when the new row starts at the far end — and a pass still running when the next block lands is finished at 2× speed rather than jumped. `startRow` returns the pass start; `field.plow` and `hasPassed` key off it. Wheels/bob/dust only while moving; parked, it puffs idle exhaust. Static parts are merged per material (wheels separate). Hens: `mempoolIncluded` of them (capped to those out) chase behind the tractor's x; the instanced mesh draws only visible hens. Every `blobShadow` merges into one per-scene mesh (RGBA vertex colours).

**Harvest** — a re-plowed row's standing crops are not cleared at once: `CropSystem.harvestRow(row)` (called before `Tractor.startRow`) marks them, `reap` cuts each as the plow reaches its x (the same `hasPassed` test that releases the new block's crops behind it), and when the last is cut `onHarvest(row, crops)` fires — never for a row with nothing standing, and a reorged block's crops (`clearAbove`) are dropped from the harvest uncounted. `bales.ts` (`Bales`) then drops a round bale off the end the tractor leaves the row by (`baleSpot` / `BALE_X` in `layout.ts`, just past the headland turn), sized by `baleScale(crops)`; one instance per field row plus a blob shadow, the last `BALE_CAP` (14) harvests standing and older bales shrinking away. Replayed blocks harvest instantly, so a connect shows the most recent bales already in place. `propPlacements` filters solid props out of the bale strip after the seeded scatter (`nearBaleSpot`), so the rest of the layout is unchanged.

`field.ts` is the furrows and plowed soil strips; the farmstead (barn with chimney smoke and weathervane, silo, fence) is `structures.ts`.

A distant wind farm (`turbines.ts`) stands on the horizon as scenery — seeded random groupings, rotors turning idly, with a gust sweeping downwind across the ridge on each new block.

`sky.ts` draws a camera-following shader sky dome (zenith→horizon gradient ending in the fog colour `FARM.haze`, warm haze on the sun's side, fbm clouds, sun disc + glow) and owns the lights: a low warm key `DirectionalLight` shining from exactly `SUN_DIR` (where the dome paints the disc, kept inside the camera's frame) plus a cool fill from behind the camera; netspace scales both — relative to a slowly-following session baseline (`trendStrength`, 1% ≈ ±0.2 within [0.75, 1.3]), since absolute netspace barely moves. Signal loss eases `cloudUniforms.uCloudCover` to 1: more, greyer cloud in the dome and heavier ground cloud shadows (overcast), with a milder sun dim. `clouds.ts` patches every lit `MeshStandardMaterial` in the scene once, after construction (`applyCloudShadows`), with world-space drifting cloud shadows that attenuate direct light only — so they roll over the rolling ground and hills too. `soil.ts` is the plowed rows: baked albedo + normal maps (raised bed, tine grooves, clods) and an instanced `aPlow` attribute (plow start, direction, previously plowed) that the shader uses to reveal each row behind the tractor and darken freshly turned soil as wet, drying over ~`WET_SECONDS`; `plowReachedAt` mirrors both the shader and `Tractor.hasPassed` (tested).

The surroundings are static scenery, built once at scene construction and never updated per frame. `terrain.ts` owns the ground: a `groundHeight(x, z)` height field displaces the turf disc, damped to **exactly zero** over the box the farm occupies — the crops, tractor, chickens, fence, furrows, soil strips and every `blobShadow` are placed at a hard-coded `y` and none of them sample a ground height — and damped to zero again under the hills, whose lower hemispheres are buried beneath the turf and so cannot tolerate ground that rises or dips at their fringe. Anything that stands on the rolling ground (trees, hedges, bales, boulders) seats itself with `groundHeight`.

`landscape.ts` paints the parcels, mowing stripes, dirt lane and barnyard apron onto a canvas draped over a clone of that same displaced surface, and punches the field's footprint back out as its last step so nothing can be painted under the crop rows. The near side (+z, behind the camera's drift path) recedes in steps: a pond (`pond.ts`; `POND` / `pondDistance` in `layout.ts`, ground flattened to zero under it in `damp`) with reeds and lily pads just past the fence, then parcels, hedgerows and a few trees, then a tree-line band and the last three `FAR_HILLS` on that horizon. `scenery.ts` has the trees, hedgerows and far tree line; `props.ts` the boulders, tufts, bales and barnyard clutter, rejection-sampled clear of the crop rows, the tractor's headlands, the barnyard and the camera's foreground.

### gallery (`src/themes/gallery/`)

Interior art gallery showing NFT mints as framed canvases on illuminated walls. Navigate with arrow keys (desktop) or swipe (mobile). Spotlight warmth tracks netspace; lights pulse on new blocks; reorg removes pieces (hung from blocks ≥ `forkHeight`) and rewinds the hang cursor so the gap refills. Non-NFT spends become ambient dust around the camera. Arrow/Escape keys ignore form-field targets and Ctrl/Cmd/Alt chords; Escape is only consumed while a piece is focused.

- `pieces.ts` — each piece is a bevelled `ExtrudeGeometry` moulding (finish picked per index from `FRAME_FINISHES`: lacquer / walnut / gilt / silver), a passe-partout ring (`ShapeGeometry`, shared ivory or charcoal material) and the art plane (a shared unit quad scaled by `ART_SCALE` so the outer frame stays near `frameSize`). Moulding geometry is shared and refcounted per size bucket (`frameBucket` rounds the inner edge up to 5 cm; the mat absorbs the difference) and materials are shared per finish — hover/heat glow lives on the lamp, not the frame. `pickables()` is a cached list of art planes only. Wall labels under each frame: a "new acquisition" card for `event.mint`, a red sold dot for a spend that settled an offer (added on a later one too, including one that arrives while the art is loading: `noteInFlight`), and a brass block-height plaque on the first piece of each new block. Art still goes through `resolveMedia` / placeholder textures unchanged. `pendingSensitive` (flags that beat their art) is only filled while that NFT's load is in flight, is forgotten (`forgetSensitive`) when the load drops/fails/times out/is orphaned, and is capped at 512.
- **Permanent collection** — on start the gallery asks `GET /collection` (`src/net/collection.ts`, `fetchCollection`; never rejects, validates and drops anything carrying a `mediaFilter`) for up to 18 recent clean image NFTs and hangs them first with a "PERMANENT COLLECTION" tag (`hangTag(event, permanent)`; no block plaque). The feed's events are held, not dropped, until every collection piece has hung or given up (`COLLECTION_HOLD_MS` cap), so live pieces follow the collection along the wall. A collection piece that turns out filtered is not hung at all (no placeholder). Demo mode skips the fetch.
- `room.ts` — what makes the wall a room: the return wall at the corner (`CORNER_X`, `createWallMaterial(true)`), painted title lettering beside it, benches and a ceiling track of spot cans. Benches and cans are a small fixed set re-laid around the camera (`benchXs`, `firstCanColumn`, pure + tested). The track's scallops on the wall top are drawn by the wall shader (`uTrack`, `TRACK_STEP`).
- `art-loads.ts` — `InFlightArt`: per-launcher in-flight job guard. A load hangs only if its job is still live when it lands (not timed out, not cancelled by a reorg) and the NFT isn't already hung; otherwise `discardArt` (media.ts) disposes the texture and stops any video.
- `lights.ts` — `PictureLights`: per-slot brass lamp (hood, arm, bloom-lit lip) and a wall-wash quad drawing the lamp's scalloped light pool plus the frame's soft drop shadow. All instanced by slot index (four draw calls); the wash blends premultiplied (rgb adds light, alpha darkens for the shadow). Heat/hover brighten a lamp; the focused piece's lamp keeps the undimmed level. A newly placed lamp switches on over `LAMP_RAMP_S` (0.6 s, `lampRamp`: eased with a filament flicker, plain fade under reduced motion) via a per-instance `aOn` attribute / lip instance colour; the piece's scale bloom waits for it.
- `empty-state.ts` — `EmptyWall`: empty brass hooks + an "Installation in progress" placard shown while nothing is hung. `docent.ts` — after `DOCENT_QUIET_S` with no new piece and no input, the camera strolls back to the oldest piece via `manualX`/`manualUntil`, dwells, then hands back to auto-follow; any input cancels; off under reduced motion. `wall-text.ts` — canvas text textures for labels (null under node, labels fall back to flat colour).
- `wall.ts` — the floor `Reflector` renders at 512² (its sheen is UV-blurred, so 1024² bought nothing visible).
- `wall-shader.ts` — the plaster wall `ShaderMaterial` (value-noise plaster, ceiling falloff, picture rail, skirting board) and `wallUniforms` (albedo + ambient) shared by reference with the wash so lit and unlit plaster match. `floor-shader.ts` adds a polished plank floor (AA seams, warm spill near the wall) under the blurred reflection.

### mine (`src/themes/mine/`)

Minecraft-inspired voxel island: one contiguous landmass on one global integer voxel grid, growing outward as a disc. Each block raises its whole cell of land (~28 tiles) as bare dirt; XCH spends green it tile by tile; CATs become color-and-material voxel blocks (family + dye hashed from assetId); NFTs become framed paintings (clickable → MintGarden); DIDs become villager figures. Rim torches track mempool; 150 s day-night cycle scales with netspace; mints fire beacon beams. Terrain is persistent (keyed by block-slot index); only activity-layer specials churn.

- `layout.ts` — the island's geometry, computed once at module load and pure (tested in `mine-layout.test.ts`): `spiralPoint()` is the continuous phyllotaxis spiral (200 slots), `chunkPosition()` the same point snapped to the integer grid (every tile and special of a block is an integer `(col, row)` offset from it). Every integer tile belongs to the slot with the nearest spiral point (`TILE_OWNER` / `tileOwner`; `SEA` past 4 tiles from any point or beyond `spiralRadius(200)`), so the Voronoi cells tile the disc with no gaps or overlaps and the first N cells are always one connected island. `cellTiles(slot)` lists a cell's tiles center-first. `slotLevel()` / `chunkElevation()` is the cell's terrace level (0..3) from `terraceLevels`: touching cells never share a level (the step is what delineates blocks), with one-block steps preferred.
- `terrain.ts` — `Terrain`: the pure terrain state machine (tested in `mine-terrain.test.ts`), which reports changes to a `TerrainView`. `startBlock` raises a slot's whole cell as bare land (a block with no spends stays a brown patch); `greenNext` turns the cell's next bare tile to grass per XCH spend, center-first; `greenAt` greens the tile a special is seated on. A level-0 tile with sea on any side shows as beach (sand) instead, re-derived as neighbors rise and sink. A cell whose every tile is green grows `TREES_PER_CELL` trees on its outermost spend-greened tiles (the ones seating reaches last); a special seated there fells the tree. Lapping back onto a slot keeps its terrain. `clearAbove(forkHeight)` sinks every cell raised by an invalidated block and un-greens invalidated spends on older land. `metaAt` is the spend that greened a tile — null for bare land.
- `island.ts` — `Island`: the `TerrainView`. Five `TileLayer`s (bare dirt column, dirt pillar, grass block, sand block, tree), each one `InstancedKind` holding at most one instance per tile, capped past the island's ~6 000 land tiles. `TileLayer` puts/removes single tiles and mirrors `InstancedKind`'s ring cursor so that when the ring wraps onto a live tile that tile is moved along rather than overwritten. A bare tile is a single column from the waterline (rises as one); a green tile is a grass block on a pillar. Column side faces repeat the 16px texture once per block (`columnMaterial`, an `onBeforeCompile` UV patch) and turn to stone more than two blocks below the surface. Cells rise over `InstancedKind`'s grow-in; grass laid on settled land pops in place. Feeds the water's shore mask for every column. Hover/pick: grass, its pillar, a tree and spent-on beach report the greening spend; bare land reports nothing.
- `cats.ts` — `CatBlocks`: 3 `InstancedKind` families (opaque wool, transparent glass, emissive glowstone); slot caps opaque 2000 / transparent 600 / emissive 400; 600-per-block budget caps airdrop bursts. Uses `resolveCatBlock()` from `material.ts` for family + dye assignment.
- `material.ts` — `resolveCatBlock()`: maps a CAT `assetId` hash to a `CatFamily`, material name, and dye color. Separated from `cats.ts` so material logic is independently testable.
- `water.ts` — flat translucent ocean (`WATER_LEVEL` aligns the terrain) with a pixel-quantized animated ripple pattern and shallows/foam in the fragment shader. The shallows come from a 512² R8 shore mask (4 texels/block, Chebyshev distance to the nearest ground column) that `Island` paints via `markLand` as cells are raised and rebuilds on reorg; uploads are throttled to 4/s.
- `structures.ts` — `Villagers` (80-cap, one `InstancedMesh`; pop-in, then an idle hop + slow turn toward the camera with a wandering glance — reduced motion just faces the camera) + `Paintings` (40-cap, launcher-id–proxied NFT art via `gallery/media.ts` + `ui/media.ts` (`mediaSrc`)). Every replace/clear path (recycle, stale load, `markSensitive`, `clearWhere`/`clearAbove`) disposes the slot's own texture and pauses + unloads any `<video>` (VideoTexture image or the lazy poster element) — `ownsMap` guards the shared `sensitivePlaceholderTexture`, which is never disposed. Both highlight on hover (instance tint / brightened art + slight scale).
- Seating: `layout.ts` `SpecialSeats` / `ChunkSeats` seat every special kind (cube 1 layer, villager 2, painting 3 — `SEAT_HEIGHT`) on the block's own cell tiles — lowest column top first, center-first — so nothing shares a voxel and everything stands on the global grid; a stacked painting stands on its column with its post stretched to the ground. Seating is per block slot: when the 200-slot spiral laps back onto a slot, `startChunk` returns the previous lap's coin ids and `index.ts` clears those still-alive specials first.
- `layout.ts` `BlockCursor` maps heights → slots; a reorg rewinds it to the fork's slot (so the replacement chain rebuilds there) and shrinks the fill on the first lap.
- `vfx.ts` — `Vfx`: beacon columns, rim torches (one `InstancedMesh` of vertex-coloured stick + ember head on a plank float, `count` = lit; ring at `torchRadius(filledBlocks)` just outside the island, re-placed as it grows; flame sprites hidden unless lit and night), a build cursor (outline + faint fill of the current block's cell — `cursorGeometry` — flashing on each XCH spend so lapped, already-green cells still respond). Blocks older than 120 s (snapshot replay / catch-up) skip the beacon and cursor flash.
- `sky.ts` — pure functions for 150 s day-night cycle (`moonPhase`, `horizonGlow`); `createMineSky()` drives sun + moon `DirectionalLight`, `FogExp2`, a camera-centered gradient sky dome (dawn/dusk glow, hashed square pixel stars) and the square pixel sun + phased moon sprites. The camera only ever sees a few degrees above the horizon, so the painted sun/moon ride a low tilted arc (~12° peak) while the lights keep a steep arc for block shading.
- `clouds.ts` — Minecraft's blocky cloud layer: a deterministic tiling cloud mask (12×4-block cells) merged into row runs, one instanced box per run, wrapped around the camera and drifted in the vertex shader (fixed face shading, manual fog, edge fade). The layer rides a fixed height above the camera so it crosses the visible sky band; its tint comes from `MineSky.cloudColor`.
- `textures.ts` — procedural 16×16 `NearestFilter` pixel textures (wool weave, glass pane, glowstone cells, grass top/side, dirt, sand, stone, oak log/leaves, square sun, 8-phase moon atlas).
- `layout.ts` also holds the pure `SpecialSeats`, `BlockCursor` and `torchRadius` above (tested in `mine-seating.test.ts`). The camera (`mine.ts`) stands 1.6 island radii out and 0.7 up so the whole disc stays in frame as it grows.

### board (`src/themes/board/`)

"The Big Board" — a Solari split-flap departure board rendering the chain as a live spend ledger. Each spend flips in as a new row (per-character riffle via `FlapGrid`, an instanced cell grid with a per-instance glyph attribute); a header strip shows block (fees in XCH)/mempool/netspace/clock and, when live, `LAST BLOCK m:ss AGO`; the wheel or a vertical pointer drag (8 px threshold, so taps still pick) scrolls back through history (newest-first, with a LIVE/HISTORY header marker), and reorg riffles rows back to the fork height. A block's first row carries a `▸` in the gutter's last column. A row's TYPE field is inked by kind (`KIND_INK` in `palette.ts`: XCH green, CAT sky, NFT rose, DID violet) through `FlapGrid.tintCells`, a per-cell multiplier on the amber ink that hover brightening scales. Pure formatting (`rows.ts`, `glyphs.ts`, `header.ts` labels, `palette.ts`) is unit-tested.

- **Narrow board (upright phones).** Below aspect 0.8 (`isNarrowAspect`) `board.ts` builds a different board: `NARROW_COLS` (24) × 34 ledger rows under a 7-row header (the wide header's fields stacked: block / spends / fees / mempool / netspace / clock + status / price — `narrowBlockLines`, `narrowStatusText`). With no room for a height gutter, each block gets a line of its own (`blockRowText`: `7000001▸ … 22 SPENDS`) above its spend lines (`narrowRowText`: type, asset 8, amount 11; a mint's `★ NEW` takes the amount field; no status column). `toViewRows` maps display rows to these ledger lines (1:1 on the wide board) and scrolling, rendering and picking all index the view; `viewRowAt` makes the narrow board's top row sticky (the block being scrolled through). Tapping a block line opens its block detail (`pickHeight`); a spend line opens the detail card. The grids are sized at construction, so a resize that crosses the threshold (rotating the phone) reloads the page after a 400 ms settle.
- `glyphs.ts` — the flap table plus `nextGlyph`: digit/blank → digit/blank transitions riffle a short 0–9 drum (blank → 0, 9 → blank side door), like a real board's numeric columns, so the clock's 9→0 is one flip and any number change is ≤ 10; everything else steps the full 76-card table.
- `ledger.ts` — `BlockLedger`: the live scrollback as per-block display rows (last 300 blocks), folding XCH/CAT spends into their block's aggregates as they arrive; `rows()` equals `toDisplayRows` over the same spends (tested). The cap counts blocks, so a huge block can't wipe history.
- `flood.ts` — `FloodDetector`: a mid-riffle board snaps instead of riffling only after a sustained flood (10 of the last 12 frames carrying ≥ 48 sprouts — the connect-snapshot replay); a big live block arrives as a short burst and still riffles.
- Block detail: prev/next never step past the newest live block (`stepHeight`); next is disabled at the tip. Board has no window key handlers of its own (global theme keys already ignore the find-block input via `isFormFieldTarget`).

- `cabinet.ts` — the physical hardware around the flaps, all procedural SDF shaders (crisp at any size, not pickable): the tiled station wall with an overhead light pool and the cabinet's drop shadow, the enamel cabinet with a brushed-aluminum lip, screws and a bezel status lamp (green LIVE, amber HISTORY, blue BLOCK DETAIL), painted column captions on a rail between header and ledger (a small canvas texture), and an additive glass-cover sheen that drifts with the camera sway. Pure `cabinetLayout()` derives the window/bezel/rail geometry from the grids' placement; the camera fits the cabinet's outer size.
- `FlapGrid` — two-leaf flip composited in the fragment shader: each instance carries `aFlap` = (from glyph, to glyph, phase); the quads never move. Behind the moving leaf the top half shows the new glyph and the bottom the old; for phase < 0.5 the old upper leaf hinges down on the seam (`FLAP_FOLD`, shared with the atlas), then its back (the new glyph's bottom) settles over the lower half. A flip completes when phase reaches 1 (dt clamped to `FLIP_TIME`, so at most one card per frame — low fps slows the riffle, never stalls it). It lights itself from a shared `light` window (by reference, so header and ledger light as one board): overhead falloff top→bottom and toward the sides, applied fully to the card but only ~30% to the ink; the moving leaf darkens as it turns edge-on and glints along its free edge.

### timelord (`src/themes/timelord/`)

The chain as verifiable time: a rising helix of blocks threaded on a braid of three light strands (Chia's challenge, reward and infused-challenge VDF chains). Each block is a crystal (size = spend count, teal→amber = fees) infused as its thread segment grows from the previous one; its spends erupt out of it into inclined Keplerian orbits — XCH coins (silver→green→gold by amount), CAT gems (`catColor`), DID halos. NFTs are holo-foil cards floating outside the helix, tethered to their crystal (gold foil = mint, deduped by launcher, art via `resolveMedia`). The mempool is a vortex funnelling into the next empty slot; a clock dial at the focus height has one tick per slot and a sweep hand for time since the last block (52 s mean); star density tracks netspace. History fades into the abyss below the focus — the wheel / vertical drag / ↑↓ PgUp PgDn travel back through time (the HUD shows LIVE, HISTORY, or REPLAY while the last hour plays back; Esc/End, double-click or the HUD button return live — Esc first closes an open detail card; keys are ignored in form fields or with Ctrl/Cmd/Alt), clicking a crystal jumps to it and hovering one shows a block summary in the HUD (spends, fees, age, "+N not drawn" past the per-block budgets). The pinned block is mirrored in `?height=` (`deep-link.ts`, `history.replaceState`, throttled); opening such a link travels there once the replay delivers that block, if it's still within the ~240 retained.

- `layout.ts` — pure helix/orbit math (`blockPosition`, `orbitFor`, `orbitPoint`, `reachAt`/`scaleAt`, amount/fee scales). `orbitPoint`/`reachAt`/`scaleAt` mirror the orbit vertex shader (`ORBIT_VERTEX` in `orbiters.ts`) exactly. `timelord-orbiters.test.ts` pins the shader lines and checks the mirror against a transcription of them, so a shader edit fails the test until the mirror is updated too.
- `orbiters.ts` — `Orbiters<T>`: instanced bodies whose whole motion lives in the vertex shader (the CPU writes attributes only on birth/death, one contiguous upload per frame). `raycast` is overridden to run the CPU mirror, so picking hits what is drawn. Used for coins, gems, halos and the block crystals (radius-0 orbit).
- `shading.ts` — `SceneUniforms` shared by reference across every material (focus height, head light, pulse) plus the GLSL history fade and hand-rolled lighting (no PMREM).
- `thread.ts` — one braided segment geometry, instanced per block and rotated into place; slots are `seq % MAX_BLOCKS`; a reorg clears the orphaned ones (`remove`).
- `particles.ts` (crystal `Glows`, mempool `Vortex`), `cards.ts`, `fx.ts` (shockwaves/flares; block fanfare is throttled so catch-up bursts don't white out, and skipped — like NFT mint flares — under reduced motion), `stage.ts` (nebula, stars, spindle, dial), `controls.ts` (pure `TimeTravel` / `timeKeyFor` + input on the shared `createOrbitControl` with its `onDragY` / `onWheel` hooks), `hud.ts`.
- Life attributes everywhere use `dieAt <= 0` = alive, so every death stamp goes through `deathTime()` (clamped positive) — a backdated kill early in a session would otherwise leave zombies.
- `held.ts` — `HoldQueue`: a live block that pulls mempool motes is held ~1.8 s while they migrate, with everything behind it; release is head-indexed and budgeted (240 events/frame). No hold starts in a hidden tab (the frame clock is frozen), and a hidden tab drains immediately.
- Blocks are addressed by a local, monotonically increasing `seq` (not height). The feed's snapshot dedupe means no block arrives twice; a block not above the head is still dropped as a guard on the seq ↔ height ordering, and spends attach only to a block they find by height. A reorg rewinds `seq` to the first removed block so the replacement chain grows from the fork; crystal and glow rings carry `REORG_SLACK` spare slots so the orphans can implode without the newcomers overwriting the oldest live block.

## Shell style (`src/style.css`)

The shell is one neutral layer, so the scenes stay the loud part. `:root` holds its tokens (`--ink`, `--ink-dim`, `--plate`, `--line`, `--wash`, radii); use them rather than new colours.

- **Plates:** anything over the canvas sits on `--plate`. A scene can be a white sky, so bare text is never safe, and nor is fading a plate with `opacity`: quiet things use `--ink-dim`.
- **Accent:** a scene gives the shell one colour, `--accent`, through `[data-scene="<id>"]` (`main.ts` sets it on `<html>`). It is for links, focus, and what is switched on. A new theme needs one. `web/test/shell-style.test.ts` checks that each theme has its own and that text reads on a plate over white.
- **Type:** Atkinson Hyperlegible Next (self-hosted through `@fontsource-variable`), set once on `body` with tabular figures. Signs inside a scene keep their own lettering.
- **Log:** fees are rounded (`roundedXch`) so a block stays on one line. A theme that is itself a list of blocks sets `ownLog` in `themes/index.ts` and gets no log (board).

## Scene bar and guide

`ui/scene-bar.ts` is the shell's only standing UI besides the log: `‹ farm ▾ ›  🔈 ? ⋯`, top left on every scene. The scene control stays at full strength because finding the other scenes matters most; the tools beside it are dim until hovered or focused.

- **`ui/storage.ts`** `storage` is localStorage that never throws (site data blocked); use it for every preference.
- **Panels:** the scene picker (picture and `blurb` per scene), the `⋯` menu (share, replay, `ui/tip-jar.ts`, credits) and the guide. One at a time (`nextPanel`); Esc is handled in the capture phase and stopped, so it closes only the panel; a click outside closes, a drag does not. The picker's pictures (`public/scenes/*.webp`) are requested only when it opens; `web/scripts/scene-pictures.mjs` rebuilds them from a running dev server.
- **On phones** the bar has the top edge to itself: `anchorTop` hangs grove's and mine's price signs below it, the board's search box drops under it, and the status line moves to the bottom left. Between 641 and 1080 px the board's search box and timelord's HUD drop below the bar, which reaches them there.

The **guide** (`?` button, `?` or `L`) puts a label on each thing in the scene, such as "chickens: mempool".

- **A theme provides** `Visualization.guide` (tags, most important first), `names` (what each spend kind is, which heads the detail card: "wheat: XCH spend") and `VisualizationHandle.locateTag(id, out)`, the world position of something for that tag to point at, or false. Tags and names live in each theme's `guide.ts`. A tag the scene never locates ("drag ↕: travel through time") is only ever listed in the strip.
- **`themes/shared/tags.ts`** (tested) builds `locateTag` from one locator per tag id (`locateFrom`). A pool of like things (crops, coins, paintings) exposes `things()`, and `tagFinder(...).hold(things, near, match)` stays on one of them until it goes or leaves the view, then picks the biggest one near the tag's preferred part of the screen. Mine also passes `blockers`, so a tag prefers something not hidden behind a tree or a block. `screen(x, y, when)` is for what fills the sky.
- **`guide/layout.ts`** (pure, tested): `TagLayout` places labels in order with no overlaps, keeps each on its side while it fits, and leaves out what has no room, retrying after 1 s. `project` returns null behind the camera.
- **`guide/guide.ts`** `Guide` draws them as HTML over the canvas, clear of the bar, log, card and pills. What isn't placed is listed in `#guide-strip` along the bottom.
- **`guide/tour.ts`** (pure, tested): a first visit to a scene shows its main tags 3, 2 and 2 at a time over 15 s, once per scene (`localStorage["grove.guide.seen"]`). Input ends it (before the first tag shows, input or an open panel only puts it off); it is skipped for `?replay` and `?height`. After a visitor's very first tour the scene control pulses with "5 more scenes".

## Block winners

`themes/shared/winners.ts` (pure, tested) turns a `BlockEvent`'s `rewards` into what the themes show:

- `isSolo` (farmer === pool)
- `farmId`: the farmer hash's first 6 hex
- `winColor`: a hue stable per farm by its pool hash; gold `SOLO_GOLD` for solo
- `winnersLine`: `won by 9fbde1 · solo` / `3 blocks won · 2 farms · 1 solo`

A block without `rewards` renders as before.

Per theme:

- **Board:** each block's `▸` marker is inked in the farm's colour (`blockMarkInk`), from live blocks and detail fetches. The narrow header's spends line adds `BY E25E6B` / `SOLO 9FBDE1` / `3 WON 1 SOLO` (`boardWinText`) when it fits. The wide header row has no room for it.
- **Timelord:** the hovered-block HUD summary ends with the winners line.
- **Gallery:** the block plaque gains the winners line (`plaqueLines`), so it is a little taller.
- **Grove:** `win-motes.ts` releases a rising, fading mote per win (at most 4) from a live block's cluster. It is off under reduced motion and cleared on reorg.
- **Farm and mine** show no winners: their per-win pennants and gems stood out too much and were removed.

The demo names each block's winner from 8 fake farms, one of them solo. It draws from `winRandom`, a second stream seeded from the demo's seed, so the demo's other data is unchanged.

## Trades

A spend that settled an offer carries `SproutEvent.trade` (set by the server). `themes/shared/trades.ts` holds its colour, `TRADE_INK` (coral, `0xff6f4f`), and `TRADE_HUE`. A trade is drawn as a property of its own spend. The two legs of an offer are never linked, because the wire carries no offer id. XCH carries the design: nearly all mainnet trades are XCH.

- **Grove:** a traded XCH blade or CAT mushroom takes `TRADE_HUE`. The grass shader glows a blade in its own colour when red outweighs green, which plain grass (hue 0.33–0.42) never does.
- **Farm:** traded wheat is a saturated coral; a traded gourd takes `TRADE_HUE`.
- **Timelord:** a traded coin or gem is `TRADE_INK` (`spend-color.ts`).
- **Mine** shows no trades: a tint would turn the grass texture muddy, and the coral coin it used to seat on the cell stood out too much.
- **Board:** traded XCH and CAT spends are not folded into the block's aggregates. Each gets its own line, between the aggregates and the NFT rows, in both `toDisplayRows` and `BlockLedger`.
  - **Wide board:** the status column reads `TRADED`.
  - **Narrow board:** the asset field reads `TRADED` for XCH and NFT; a CAT keeps its ticker.
  - The word is inked coral (`tradeShown`, `tradeSpan`); a mint's `★ NEW` wins.
- **Gallery:** the red "sold" dot means sold through an offer. `hangTag` gives it only to a trade, at hang time or through `ping` when the flagged spend follows the piece's first. A plain transfer hangs with no tag.
- **Detail card:** a single traded spend shows "settled an offer" (`tradeLine`); a board aggregate never does.

The demo flags trades from a hash of the coin id (`demoTrade`: 1 in 50 XCH, 1 in 25 CAT, 1 in 4 non-mint NFT), so it draws no PRNG value and the seeded demo data is unchanged.

## Moments

The server sends a `MomentEvent` after a block's sprouts when the block does something rare: `whale` (one spend sends at least 10,000 XCH away), `fees` (at least 0.02 XCH of fees) or `mint-wave` (at least 10 NFT mints). That is about 20 a day. A live one gets a caption and a short camera beat.

- **`moments/director.ts`** `MomentDirector` (pure, tested) decides what plays:
  - a known kind, straight after its own block, and that block is live (under 120 s; not `replay.ts`'s 5 s `LIVE_AGE_S`)
  - nothing dispatched while a snapshot is still draining (`GroveFeed.catchingUp`), so a connect, a reconnect or a replay's backdrop never beats; a replay's window does
  - one per block, 60 s between any two beats, 600 s between two of the same kind
- **`moments/caption.ts`**: `momentLine` (`whale · 100,000 XCH moved`, `fee spike · 0.102 XCH in one block`, `mint wave · 21 NFTs minted`) and `MomentCaption`, the `#moment` pill above `#replay`, shown for `BEAT_SECONDS` even when the theme declines the beat.
- **`themes/shared/camera-beat.ts`** `CameraBeat` (pure, tested): ease in 1.5 s, hold, ease out 2 s, 9 s in all.
  - `request` is declined within 10 s of input (`INPUT_QUIET_S`); input during a beat eases it out in 0.6 s (`beatInputs`).
  - A beat parks until the theme can place its block (`update(t, placed)`), because timelord holds a live block ~1.8 s; it is dropped after 5 s unplaced, and eases out if its block goes away (a reorg).
  - `orbitBeatPose`, `blendPose` and `applyBeatPose` mix the theme's usual pose toward the beat pose by the weight.
- **`VisualizationHandle.playMoment`**: each theme returns false under reduced motion, while a deep-link focus shows, or in its own busy state. The beat's kind is in `window.__groveStats.beat` (`noteBeat`).

| Theme    | Beat                                                    | Declines when                |
| -------- | ------------------------------------------------------- | ---------------------------- |
| Grove    | 12 from the block's cluster, 6 up, on the camera's side | focus marker                 |
| Farm     | low over the block's row, looking along it              | focus pennant                |
| Mine     | 14 from the block's cell, 9 up                          | focus beacon                 |
| Timelord | dollies to 55% of the distance, aimed at the crystal    | pinned in history            |
| Gallery  | steps back 3 and up 0.6 for the wall; lamps flare       | a piece zoomed or link focus |
| Board    | pushes in 8% toward the newest rows                     | history or block detail      |

The demo puts a moment on every 5th live block (rotating kinds, fixed values, no PRNG). `?moment=whale|fees|mint-wave` puts that kind on the first live block and lands it at 1 s instead of 8 s. Without it no moment reaches the screenshot window.

## XCH price

`ui/price.ts` holds the latest `PriceEvent` (main.ts feeds it before any theme sees the event) plus the formatters (`formatUsd`, `formatChange`, `trendOf`); the detail card uses it for an XCH spend's "≈ $" line. Each theme shows the quote in its own idiom: board — a riffling field at the right end of header row 2 (`priceFieldText`, `PRICE_COLS`; ▲▼ are flap glyphs); timelord — a HUD pill; farm — a chalkboard market sign past the far headland (`market-sign.ts`); mine — a Minecraft-style nametag with a hand-drawn 5×7 pixel font (`nametag.ts`); grove — glowing bioluminescent glyphs (`price-glyphs.ts`). Those two are pinned to the top-right corner by `themes/shared/screen-anchor.ts` (`anchorTopRight`: held just in front of the camera at a fixed pixel size, so they still get the scene's bloom); gallery — a museum "valuation" plaque hung from the picture rail that follows the camera (`price-plaque.ts`). The canvas-backed ones share `themes/shared/price-sign.ts`, which repaints on each quote.

## Deep links and sharing

`?height=N` names a block in any theme (the board also reads its older `?block=N`). `ui/deep-link.ts` `BlockLinkTracker` holds the link until the feed's snapshot replay has drained (`GroveFeed.onCaughtUp`, from `DrainQueue.onIdle`) — themes may overwrite a block later in the replay, so marking waits — then main.ts calls `VisualizationHandle.focusHeight(N)`; false (or a link older than the replay) flashes "block N isn't in this scene" on the status line. A block not yet mined is marked when it arrives. Themes with `readsHeightLink` (timelord, board) read the URL themselves.

- Timelord travels to the block; the board opens its detail view. Grove (a soft light column, `grove/focus-marker.ts`), farm (a pennant at the row's left end, `farm/focus-flag.ts`), mine (a gold beacon, `Vfx.focusBeacon`) and gallery (the tap zoom + placard on a piece hung by, or re-traded in, that block; a piece still loading is focused when it hangs) mark it for `FOCUS_SECONDS` (20 s) via the shared `FocusTimer` (`themes/shared/focus.ts`): input on the scene or a reorg past the block ends it early. Each publishes `focusedHeight` in `window.__groveStats`.
- Detail cards carry "link to block N" (`ui/links.ts` `blockLink`, `setBlockLinkHandler`): it writes `?height=N` with `replaceState` and marks the block.
- A shared link's preview (Open Graph tags in `index.html`) is the same for every scene: `public/share.jpg`, a slice of each, rebuilt by `web/scripts/share-picture.mjs`.
- "share this scene" in the `⋯` menu (`ui/share.ts`): the system share sheet with the URL and a PNG where `navigator.canShare({ files })`, otherwise copy the link and download the PNG. The canvas is captured in `afterNextDraw` (`themes/shared/after-draw.ts`), flushed by the render loop right after a drawn frame, so no `preserveDrawingBuffer` is needed.

## Replay

"replay the last hour" in the `⋯` menu (or `?replay=1`) plays the snapshot's last hour back at about 40×, so each block lands as a live one would, then hands back to the live chain. Starting a replay reloads the page, so the snapshot rebuilds the scene. Themes have no replay code.

`net/replay.ts` (pure, tested):

- **`planReplay(events)`** splits the first snapshot (after `SeenBlocks`) into:
  - a **backdrop**, drained as usual (`onCaughtUp` fires once it has): blocks older than the newest block − `REPLAY_WINDOW_S` (3600), plus the sticky ambient and price
  - one **step** per block in the window. Each step's offset is the previous one plus the block gap / `REPLAY_SPEED` (40), clamped to 0.4–3 s, so a reorg's older replacement block still moves forward.
  - A content flag in the window stamps `mediaFilter` onto every held sprout of its NFT and still dispatches with the backdrop (another sprout of that NFT may already be on screen).
- **`ReplayGate`** releases due steps (`asReplayed`):
  - a released block's `timestamp` becomes `max(own, now − 5 s)`, so every theme's 120 s live gate plays its arrival; the final block keeps its real time if that is under `REAL_TIME_MAX_AGE_S` (90 s) old
  - `mempoolIncluded` and `mempoolRemaining` are removed, so stale mempool numbers drive no hens, dives or timelord hold
- **Live events during a replay:**
  - ambient, price and content flags pass at once; a flag also stamps any matching sprout still held
  - other events queue behind the replay as further steps, released through the same rewrite (a held live block is as stale as a replayed one)

`GroveFeed`:

- **Clock.** It ticks the gate from an injectable `FrameLoop` (rAF by default; dt capped at 0.25 s) and reports through `onReplay({ playing, blockTime, remaining })`.
- **Ending it early.** `skipReplay()` releases the rest unrewritten, as quiet history. A tab that becomes visible again also skips, once the replay has had a frame; a link opened in a background tab plays when first shown, unless it waited over a minute. A lost socket cancels the replay; unreleased blocks were never recorded as seen, so the reconnect snapshot delivers them.
- **UI (main.ts).** The `#replay` pill ("replay · HH:MM" in the block's own local time, plus `#replay-skip`) sits bottom centre, raised on phones above timelord's HUD, because the top corners and centre hold price signs and theme HUDs. When the replay ends, `?replay` leaves the URL and the status flashes "back to live".

## Sound

An opt-in soundscape on the Web Audio API: each theme plays short recorded or composed clips. It is off by default. The bar's speaker button (`#bar-sound`) or the `M` key toggles it, and the choice persists in `localStorage["grove.sound"]`. A remembered "on" reads "tap" until the visitor's first press anywhere, because browsers only start audio from a gesture. Themes have no sound code: `main.ts` hands every feed event to a `Soundscape` (`sound/soundscape.ts`), which plays the theme's `SceneSound`.

- **`sound/scenes.ts`** (pure, tested) holds `SCENE_SOUNDS[themeId]`:
  - looping beds, `ambient` groups (each on its own timer), a block call and per-kind sprout calls, per phase; a room (reverb); optional rain and thunder; the menu's credits
  - `SceneScore` turns events into `Trigger`s (clip, time, gain, rate, pan). At most `PER_BLOCK` (4) sprout calls per block, `MIN_GAP_S` apart within `BLOCK_WINDOW_S`, so a big block is a few calls, not a chorus. A scene can override both (`perBlock`, `minGapS`): board's flaps are meant to clatter.
  - Calls vary ±10% in pitch, except `tuned` clips (piano, space tones), which would go off key.
  - Phases: only farm has two; `dayAmount(hour)` crossfades them (dawn 4.5–6.5, dusk 18.5–20.5) from the visitor's hour (`?hour=` overrides). Every other scene is `clock: "night"`: just its `night` phase.
- **The scenes:** farm has birds by day, crickets and poorwill by night. Grove has crickets, treefrogs and an owl. Gallery is a muffled cocktail party with clinking glasses, half as loud as the rest. Mine is sparse original piano phrases with long silences, cave drips and a pick (rain in weather). Board is split-flap clatter over a faint bus station. Timelord is a low drone with far-off tones.
- **`sound/score.ts`** `LiveGate`: a block under 120 s old is heard, the same rule as the themes' own live gate, so the snapshot drain is silent and replay is heard. Sprouts follow their block; a reorg makes no sound.
- **`sound/engine.ts`** `SoundEngine`:
  - works on any `BaseAudioContext`, with every time relative to `ctx.currentTime` (no timers), so `?soundcheck=1` renders the same code offline
  - `playClip` plays a trigger as a voice; `setLoops` starts and eases the beds; both → a generated reverb → master → `DynamicsCompressor`
  - at most 32 voices; the oldest is cut
- `Soundscape` ticks once a second while on, for beds, ambient calls and thunder, once the clips have loaded. A block or sprout trigger counts as a note even if its clip has not loaded, so `__groveSound.notes` still measures activity.
- **Failures are silent:** no `AudioContext`, or one that throws, leaves the state "off" with nothing thrown or logged. A clip that fails to load (`sound/clips.ts`) is skipped.
- **A hidden tab keeps playing:** hearing the chain while looking elsewhere is the point.
- **Clips** live in `web/public/sounds/` (mono 80 kbps MP3, ~4 MB in all; a scene loads only its own, on first start). Sources and licences are in its `CREDITS.md`: National Park Service (public domain), Freesound (CC0 only), and our own. `web/scripts/build-sounds.sh [nature|scenes]` downloads and rebuilds them with ffmpeg: one-shots to −20 LUFS, knocks too short to measure to a −6 dB peak, loops (`*-loop.mp3`) to −24 LUFS with a 1.5 s crossfaded seam (timelord's fade to silence instead). `web/scripts/compose-sounds.mjs` composes mine's piano (from single recorded notes) and timelord's space.

Tests: unit tests use a fake `BaseAudioContext` (`web/test/fake-audio.ts`). `e2e/sound.spec.ts` counts notes (`window.__groveSound.notes`), not voices, because CI has no audio device. It also renders a busy minute of every scene through `?soundcheck=1` (`sound/level-check.ts`, its own chunk), measured before the compressor: each peak must be under −1 dBFS and the RMS spread across scenes at most 6 dB (gallery is allowed 12 dB more: it is quiet on purpose).

## Conditions (weather and day/night)

`themes/shared/conditions.ts` (pure, tested):

- **Weather** comes from mempool _fee pressure_, `weatherLevel(fees, cost)`. The fee rate (mojo per unit of CLVM cost) maps on a log scale to 0 (clear) .. 1 (storm), where a rate of 5 is a full storm.
- **Why fees, not fill.** Mainnet's mempool routinely sits near its cost cap with zero-fee spends, so "full" is not "contested". On 2026-12-19 it held 102B of 110B cost with a minimum fee of 0, which reads as clear.
- **Easing.** `SceneWeather` applies the first reading at once (a page opened mid-storm shows the storm), then eases with τ = 20 s.
- **Overrides.** `?weather=0..1` and `?hour=0..24` pin the weather and farm's hour, for testing, demos and device checks.
- **Clock and moon.** `localHour` gives the visitor's hour; `moonPhase` gives the mean lunar phase.

Per scene:

- **Farm:**
  - cloud cover is `max(signal lost, 0.85·w)`, so signal loss still means a full overcast
  - the sun dims by up to 40%, and a storm (`stormAmount`) adds a slate sky, a veiled disc, and greyer, denser fog
  - rain from `rainAmount(w)` (0.5 → 0.9)
  - **daylight follows the visitor's local hour** (`daylightAt`): keyframes for night, dawn, day (9–16, exactly the farm's own palette) and dusk, with a moonlit night with stars and a readable light floor
  - `SUN_DIR` never moves; only colours and intensities do
- **Mine:** `mineStorm(w)` dims daylight and greys the sky, fog and clouds, plus blue rain. Its own 150 s day/night cycle is unchanged.
- **Grove:**
  - mist and fog thicken (`groveFog`) and the moon is veiled
  - the disc shows the real lunar phase (`setMoonPhase`)
  - moon brightness and the moon light still mean netspace
- Gallery, board and timelord have no conditions.

`themes/shared/rain.ts` `Rain`:

- one instanced streak per drop in a box that follows the camera sideways but stands on the ground (`floor`), falling in the vertex shader; time wraps every fall period so a day-long session keeps float precision
- built whole at construction and hidden while dry
- halved by the quality governor's simple-geometry step (`setSimple`)
- off under reduced motion
- dimmed with the light (`setBrightness`)

Demo mode has its own seeded PRNG (`net/demo.ts`). Its fee rate rises with its mempool walk, so the demo passes through clear, cloud and rain.

## Network

`GroveFeed` (`src/net/feed.ts`) connects to the WebSocket server, handles `Hello`/`Snapshot`/`Batch` messages, and dispatches `GroveEvent`s to the active theme. The `DrainQueue` drains the snapshot at 120 events/frame (~1.5 s at 60 fps) to avoid a single-frame spike.

- Reconnect: a socket silent for 2 min (the server sends no ping, but ambient arrives every poll) is torn down and retried with exponential backoff (1 s → 30 s). Going `online`, or the tab becoming visible, skips the wait (and replaces an open socket quiet for >30 s). Status is `connecting` only for the first attempt; after any loss it stays `stale` until a message arrives, with `info.retryAt` for the HUD countdown.
- Snapshot dedupe: every snapshot (the reconnect one included) goes through `SeenBlocks` (`src/net/seen-blocks.ts`), which drops blocks already dispatched (by height + headerHash), their sprouts, and reorgs whose replacement chain was already seen — while a reorg that happened during the disconnect still passes with its replacement blocks. Ambient and content-flag always pass. Themes never see the same block twice and need no snapshot guards of their own.
- `ReorgEvent.forkHeight` is the first invalidated height: drop everything with `height >= forkHeight`.

## Scene regression tests (`web/e2e/`, Playwright)

`npm run test:e2e` builds the web app and runs it under `vite preview` (:4173), one page at a time. CI splits the tests across four machines (`--shard=N/4`, `fullyParallel` so the split is by test, each machine still one worker) and skips e2e on a PR that touches nothing under `web/`, `shared/`, the root package files or the CI workflow.

- `harness.ts` makes a demo-mode run deterministic from outside the app: a seeded `Math.random` (mulberry32) and Playwright's paused fake clock, advanced with `clock.runFor`. `openScene` gives each scene its own browser context and loads it twice: Playwright's clock replay adds the real 0–1 ms between `install` and `pauseAt` to the ticks, which moves demo timers against the 16 ms frame grid, so the first load measures that gap and the reload cancels it. Waits poll from Node (`expect.poll`), because in-page rAF polling never fires on a paused clock.
- `shared/test-hook.ts` publishes `window.__groveStats` each frame: whole-frame `renderer.info` counts (`autoReset` is off and `drawFrame` resets once per frame, so every postfx pass counts) and `pendingLoads` from `LoadPool`.
- `scenes.spec.ts`: each theme × desktop 1280×800 / phone 390×844 checks render counts against `render-budgets.json` everywhere and compares a screenshot on Linux only. `interaction.spec.ts`: a phone tap opens `#card` (gallery skipped, it has its own input), and every theme renders with reduced motion and no console errors. `replay.spec.ts`: grove `?replay=1` shows the pill, and "skip to live" hides it and drops `?replay`; the menu's replay button reloads into a replay. `sound.spec.ts`: the palettes' measured levels, and the sound button and `M` key. `scene-bar.spec.ts`: the picker, one panel at a time, Esc. `guide.spec.ts`: every scene's tags, none overlapping, and the first-visit tour (`openScene` marks tours as seen unless `tour: true`). `moments.spec.ts`: every theme with `?moment=whale` captions the moment and reports `beat: "whale"`; a key press in grove hands the camera back.
- The harness pins `timezoneId: "UTC"`; `CLOCK_EPOCH` is noon UTC, so farm renders its midday look. `scenes.spec.ts` also covers `farm-storm`, `farm-night`, `mine-storm` and `grove-storm` (desktop) through the URL overrides.
- Demo mode draws from its own PRNG, seeded once from `Math.random` when `net/demo.ts` loads, before any scene is built. three.js's `generateUUID` also draws on `Math.random`, so this keeps a scene's object count from shifting the demo data. Older theme code (chickens, fireflies, flora, textures…) still draws `Math.random`, which is safe now that the demo has its own stream; new randomness should use a seeded `mulberry32`.
- **Baselines** (screenshots and budgets) are made only in CI's `mcr.microsoft.com/playwright:v1.66.1-noble` container, because software WebGL differs between arm64 Macs and amd64 CI. After an intended visual change, add the `update-baselines` label to the PR (or `gh workflow run update-baselines.yml --ref <branch>` once it is on main). That commits the new baselines to the branch; the CI run for that bot commit is held for approval (approve it in the Actions tab, or push a commit of your own). To run it again on the same PR, remove the label and add it again. In CI a missing baseline fails (`updateSnapshots: "none"`). Keep `@playwright/test` pinned to the image's version.
