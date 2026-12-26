# Deep Links and Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `?height=N` marks block N in every theme, detail cards link to their block, and a share control sends the link plus a picture of the scene.

**Architecture:** The feed gains a "caught up" signal (the snapshot replay has drained). A shared `ui/deep-link.ts` holds the linked height until then, and calls a new optional `focusHeight(h)` on the theme's handle. Timelord and the board map `focusHeight` onto their existing block views. Grove, farm, mine and gallery draw a temporary marker, using a shared fade timer. Sharing captures the canvas right after a drawn frame via a new render-loop hook.

**Tech Stack:** TypeScript, three.js, Vitest, Playwright (existing `web/e2e` harness).

**Spec:** `docs/superpowers/specs/2026-12-19-deep-links-design.md`

## Global Constraints

- One URL param, `height`; the board also still reads and writes `block` (old links and its own detail view keep working).
- A marker fades out over about 20 s (`FOCUS_SECONDS = 20`, the last 3 s fading), and clears on viewer input (pointerdown, wheel or keydown on the canvas/window) or on a reorg at or below its height.
- The "not here" message goes through the existing status line (`#status`) for 4 s: `block N isn't in this scene`.
- Unchanged: the existing `web/e2e` screenshot baselines (no `?height=` there means no marker) and `render-budgets.json`.
- Every new pure function has a vitest test in `web/test/`; every theme's marker is proven by e2e through `window.__groveStats.focusedHeight`.

## Review Focus

- **A link to a block that is replayed and then overwritten** (farm wraps after 48 rows, gallery recycles pieces): focus waits for caught-up, and `focusHeight` must return false for a block the theme no longer holds. Each theme task tests a too-old height.
- **A link to a future height** (not yet mined): it stays pending and marks the block when it arrives live, without an error. Task 2 tests it.
- **A reorg removes the marked block:** the marker clears. Each theme's clear path is called from its existing reorg handler.
- **Share on a 120 Hz display**, where the frame limiter skips draws: capture must run right after a real draw, never on a skipped frame. Task 8 tests that `afterNextDraw` callbacks run only on drawn frames.
- **Sharing where the Web Share API or clipboard is refused** (desktop Firefox, insecure origin, permission denied): fall back to download only, and say so on the status line. Task 8 tests each branch with stubbed `navigator`.

---

### Task 1: Feed "caught up" signal

**Files:**

- Modify: `web/src/net/drain-queue.ts` (`onIdle(fn: () => void): void` — called each time a drain empties the queue)
- Modify: `web/src/net/feed.ts` (`onCaughtUp(fn: () => void): void` — fires once per snapshot, when the queue has drained it, demo included; fires again after a reconnect's snapshot)
- Test: `web/test/drain-queue.test.ts` (existing file if present), `web/test/feed-caught-up.test.ts`

**Interfaces:**

- Produces: `DrainQueue.onIdle(fn)`, `GroveFeed.onCaughtUp(fn)`.

- [ ] **Step 1:** Tests: `onIdle fires once after the last item of a batch drains, not per frame` (manual scheduler, 250 items at budget 120 → fires after the 3rd frame exactly once); `onIdle does not fire for a cleared queue`. Feed: in demo mode (`?demo=1` via a stubbed `location`, or by calling the demo sink path the feed uses), `onCaughtUp` fires once after the backlog drains and is not called by later live batches.
- [ ] **Step 2:** `npx vitest run web/test/drain-queue.test.ts web/test/feed-caught-up.test.ts`. Expect FAIL.
- [ ] **Step 3:** Implement. The feed marks "awaiting caught-up" when it enqueues a snapshot and fires on the next `onIdle`.
- [ ] **Step 4:** Rerun those tests, then `npm test`. Expect PASS.
- [ ] **Step 5:** Commit `feat(web): feed signals when a snapshot replay has drained`.

### Task 2: Shared deep-link handling, timelord and board

**Files:**

- Create: `web/src/ui/deep-link.ts`. Move `readHeightParam`, `withHeightParam` and `HeightUrl` here from `web/src/themes/timelord/deep-link.ts`, and re-point timelord's imports. Delete the old file and move its tests along with it.
- Modify: `web/src/themes/types.ts` (`VisualizationHandle.focusHeight?(height: number): boolean`; `readsHeightLink?: boolean`, meaning the theme already reads the URL at start: timelord and the board)
- Modify: `web/src/themes/shared/test-hook.ts` (`noteFocus(height: number | null)`; `GroveStats.focusedHeight: number | null`)
- Modify: `web/src/main.ts` (wire it all together; status message helper `flashStatus(text, ms)`)
- Modify: `web/src/themes/timelord/timelord.ts` (`focusHeight(h)`: if h is held, travel there and return true via the existing `deepLink` path; otherwise false; `noteFocus` while pinned to a link)
- Modify: `web/src/themes/board/board.ts` and `web/src/themes/board/url-state.ts` (`readBlockParam` also accepts `height`; `focusHeight(h)` → `enterDetail(h)`, returns true; `noteFocus(h)` in detail mode, `noteFocus(null)` on return to live)
- Test: `web/test/deep-link.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export function readLinkHeight(search: string): number | null; // `height`, else `block`, else null
  export type LinkOutcome =
    { kind: "focus"; height: number } | { kind: "missing"; height: number } | null;
  export class BlockLinkTracker {
    constructor(height: number | null);
    noteBlock(height: number): LinkOutcome; // after caught up: the pending height arriving → focus
    caughtUp(): LinkOutcome; // pending seen → focus; a later height seen → missing; else null (future: keep waiting)
    clear(): void;
  }
  ```

  In main.ts: when the outcome is `focus`, `handle.focusHeight?.(h)`; false → `missing`. When it's `missing`, `flashStatus(\`block ${h} isn't in this scene\`, 4000)`. Skip the initial URL for themes with `readsHeightLink`.

- [ ] **Step 1:** Tests: `readLinkHeight` prefers `height`, falls back to `block`, rejects `-1`, `1.5`, `""` and `abc`. `BlockLinkTracker`: (a) pending seen before caught-up → `caughtUp()` returns focus; (b) only higher heights seen → missing; (c) nothing at or above seen (future) → null, then `noteBlock(pending)` → focus; (d) `noteBlock` before caught-up returns null (it defers); (e) null height → always null. The existing timelord deep-link tests pass from their new location.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement, and wire timelord, the board and main.ts.
- [ ] **Step 4:** `npm test && npm run typecheck`. Expect PASS.
- [ ] **Step 5:** Commit `feat(web): shared ?height= deep links (timelord, board)`.

### Task 3: Detail card "link to block N"

**Files:**

- Modify: `web/src/ui/detail-card.ts` (`setBlockLinkHandler(fn: (height: number) => void): void`; when a handler is set, the card shows a `link to block N` anchor whose `href` is `withHeightParam(location.href, N)`; a click calls `preventDefault`, then the handler)
- Modify: `web/src/main.ts` (handler: `history.replaceState` to that href, then `handle.focusHeight?.(N)`; false → the "isn't in this scene" message)
- Test: `web/test/detail-card-link.test.ts` (jsdom, as the existing card tests do)

- [ ] **Step 1:** Tests: with a handler, `showCard({...height: 6999995})` renders an anchor with text `link to block 6999995` and an `href` containing `height=6999995`; clicking it calls the handler with 6999995 and does not navigate; without a handler, there's no anchor.
- [ ] **Step 2–4:** Fail, implement, pass, then `npm test`.
- [ ] **Step 5:** Commit `feat(web): detail card links to its block`.

### Task 4: Shared focus timer and the grove marker

**Files:**

- Create: `web/src/themes/shared/focus.ts`
- Create: `web/src/themes/grove/focus-marker.ts` (a soft additive column of light at the cluster, scaled by `level`)
- Modify: `web/src/themes/grove/grove.ts` (+ `blocks.ts` if `BlockSlots` needs `slotOfHeight(height): number | undefined`)
- Test: `web/test/focus.test.ts`, `web/test/grove-blocks.test.ts` (extend the existing grove blocks test if present)

**Interfaces:**

- Produces:

  ```ts
  export const FOCUS_SECONDS = 20;
  export class FocusTimer {
    start(height: number, t: number): void;
    level(t: number): number; // 1 until FOCUS_SECONDS-3, linear to 0 at FOCUS_SECONDS; 0 when idle
    get height(): number | null; // null once level reaches 0 or after cancel()
    cancel(): void;
    cancelIfAtOrAbove(forkHeight: number): void;
  }
  export function cancelOnInput(target: EventTarget, timer: FocusTimer): void; // pointerdown, wheel, keydown
  ```

  Each theme calls `noteFocus(timer.height)` every frame (cheap) so `__groveStats.focusedHeight` tracks it.

- [ ] **Step 1:** Tests: `FocusTimer.level` at t0, t0+16.9, t0+18.5 (≈0.5), t0+20 → 0, and `height` null after; `cancel()` → 0; `cancelIfAtOrAbove` cancels at ≥ and keeps below. Grove: `slotOfHeight` returns the slot for a placed height, undefined for one never placed, and undefined after `rewind` past it.
- [ ] **Step 2–3:** Fail, then implement. Grove `focusHeight(h)`: if a slot is held, start the timer and place the marker at that slot's cluster position (the same `pos` the block hook uses), then return true; otherwise false. The reorg handler calls `cancelIfAtOrAbove(forkHeight)`.
- [ ] **Step 4:** `npm test`. Expect PASS.
- [ ] **Step 5:** Commit `feat(grove): mark a linked block`.

### Task 5: Farm marker

**Files:**

- Create: `web/src/themes/farm/focus-flag.ts` (a pennant on a post at the row's start, swaying gently; still under reduced motion)
- Modify: `web/src/themes/farm/index.ts` or the farm module that owns `RowPlanner`
- Test: `web/test/farm-rows.test.ts` (extend): `rowOfHeight` is undefined for a height whose row has been re-plowed by a later block.

- [ ] **Step 1–4:** Test first (the re-plow case may already hold; if it passes first time, check the existing coverage and record that), then implement `focusHeight` (row held → flag at the row's end, true; otherwise false), cancel on reorg, then `npm test`.
- [ ] **Step 5:** Commit `feat(farm): mark a linked block`.

### Task 6: Mine marker

**Files:**

- Modify: `web/src/themes/mine/vfx.ts` (`focusBeacon(position, color)` / `clearFocusBeacon()`: reuse the beacon column, tinted with the cell's colour, separate from mint beacons)
- Modify: `web/src/themes/mine/index.ts` (height → slot: keep a `Map<height, slot>` updated in the block handler and dropped when the slot is lapped or rewound)
- Test: `web/test/mine-focus.test.ts` (the map's lap/rewind behaviour, as a small pure class `HeightSlots` if it can't live in an existing tested one)

- [ ] **Steps 1–5** as in Task 5. Commit `feat(mine): mark a linked block`.

### Task 7: Gallery: pan to the block and brighten its lamp

**Files:**

- Modify: `web/src/themes/gallery/gallery.ts` (`focusHeight(h)`: find the first hung piece with that height; pan with `manualX` as the docent does, brighten that lamp with the existing hover/heat path while `FocusTimer` is active; return false when no piece from that block is hung)
- Test: `web/test/gallery-focus.test.ts`, on whatever pure lookup is added (`firstPieceOfHeight(pieces, h)`)

- [ ] **Steps 1–5** as above. Commit `feat(gallery): pan to a linked block`.

### Task 8: Share control

**Files:**

- Modify: `web/src/themes/shared/render-loop.ts` (`export function afterNextDraw(fn: () => void): void`: a module-level one-shot queue flushed inside `drawFrame`'s callback right after the draw; a frame the limiter skips flushes nothing)
- Create: `web/src/ui/share.ts`
- Modify: `web/src/ui/legend.ts` (a `share` button beside "tip the grove", and on the collapsed phone header)
- Test: `web/test/share.test.ts`, `web/test/render-loop-after-draw.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export type ShareResult = "shared" | "copied+downloaded" | "downloaded" | "cancelled";
  export async function shareScene(opts: {
    url: string;
    title: string;
    capture: () => Promise<Blob | null>;
    nav?: Pick<Navigator, "share" | "canShare" | "clipboard">;
    download?: (blob: Blob, name: string) => void;
  }): Promise<ShareResult>;
  export function captureCanvas(canvas: HTMLCanvasElement): Promise<Blob | null>; // afterNextDraw → canvas.toBlob
  ```

  File name: `chia-<theme>-<height or "live">.png`. Status line: "link copied, picture saved" / "picture saved".

- [ ] **Step 1:** Tests: `canShare({files})` true → `share` called with url, title and one PNG file → "shared"; share rejects with `AbortError` → "cancelled", no fallback; no `canShare` → clipboard `writeText(url)` + download → "copied+downloaded"; clipboard rejects → download only → "downloaded"; capture returns null → share/copy the URL without a file. `afterNextDraw`: a callback registered before a skipped frame doesn't run until the next drawn one, and runs exactly once.
- [ ] **Step 2–4:** Fail, implement, pass, then `npm test && npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(web): share the scene (link + picture)`.

### Task 9: End-to-end deep links

**Files:**

- Create: `web/e2e/deep-link.spec.ts`
- Modify: `web/CLAUDE.md` (a short "Deep links and sharing" section)

- [ ] **Step 1:** For each theme: `openScene` with `/?theme=<id>&height=6999995&demo=1`. The harness `openScene` takes the theme id only, so add an optional `query` param to it. Then `settle`, and expect `focusedHeight === 6999995` (the board and timelord included). A too-old height, `6000000`: `#status` contains `block 6000000 isn't in this scene`, and `focusedHeight` is null. Board: `?block=6999995` still opens the detail view. First confirm 6999995 is inside the demo backlog (`demoBacklog` in `web/src/net/demo.ts`); if not, pick one that is.
- [ ] **Step 2:** `npx playwright test web/e2e/deep-link.spec.ts`. Expect PASS, plus `npx playwright test` with the existing suite unchanged.
- [ ] **Step 3:** Commit `test(e2e): deep links in every theme`.
