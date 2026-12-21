# Scene Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the legend panel with a small scene bar on every scene, and with tags on the things themselves on farm.

**Architecture:** `ui/scene-bar.ts` owns the bar and which one of picker / menu / guide is open. A theme with tags lists their text statically (`Visualization.guide`) and finds their world positions at run time (`VisualizationHandle.locateTag`). `guide/` projects those points, places labels with a pure layout, and draws them as HTML over the canvas.

**Tech Stack:** TypeScript, Three.js, Vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-21-scene-guide-design.md. This plan covers its steps 1–3 and stops at farm.

## Global Constraints

- The bar is `‹ name ▾ ›  ♪  ?  ⋯`, top left, on every scene and screen size. The scene control stays at full strength; the rest are dimmer until hovered or focused.
- Only one of picker, menu and guide is open at a time. Esc or a click outside closes it.
- Buttons are at least 40 px on touch screens and have accessible names.
- Tags never overlap each other or the bar.
- The code that takes invalidated blocks out of each scene stays, as does the log's reorg line.
- No new dependencies.

## Review Focus

- Esc with a menu open must close only the menu, not also release a pinned card or send timelord back to live.
- A tagged crop that is harvested, or a camera that drifts away from it: the tag moves to another crop or to the strip, never points at nothing.
- A point behind the camera projects to plausible screen coordinates: it must count as not in view.
- `localStorage` that throws or holds junk: the bar still works and the tour just plays.
- 390 px wide phone: the bar, price signs, status line and HUDs do not cover each other.

---

### Task 1: Remove the reorg effects

**Files:** delete `web/src/themes/farm/crows.ts`; modify `farm/{index,crops,rows,palette}.ts`, `mine/{index,mine,vfx}.ts`, `grove/{index,grove,ground,fireflies,palette}.ts`, `timelord/{timelord,thread,fx}.ts`, `gallery/index.ts`, `sound/{score,soundscape,palettes}.ts`, `style.css`, and their tests.

**Produces:** `VeilThread.remove(fromSeq)` in place of `burn(fromSeq, t)` (same class, clears the segments at once); `ground.ripple(x, z)` without a tint.

- [ ] Write the failing test: `sound-soundscape.test.ts` "a reorg makes no sound" (a live block, then a reorg: `notes` unchanged).
- [ ] Remove `Crows`, `wilt`, `contiguousBand`, `creeper` and its burst, the ripple tint, `scatter`, the thread burn slots, the reorg flares, `reorgNote` and `low`, and every reorg legend line and swatch.
- [ ] Existing clear/rewind tests (`crops`, `farm-rows`, `mine-terrain`, `mine-seating`, `gallery-pieces`, `board-ledger`) still pass unchanged apart from the removed effects.
- [ ] Typecheck, lint, vitest; commit.

### Task 2: The scene bar

**Files:** create `web/src/ui/scene-bar.ts`, `web/scripts/scene-pictures.mjs`, `web/public/scenes/<id>.webp`, `web/test/scene-bar.test.ts`; delete `web/src/ui/legend.ts`; modify `main.ts`, `themes/index.ts`, `ui/shortcuts.ts`, `index.html`, `style.css`, `e2e/{sound,replay,deep-link}.spec.ts`.

**Produces:**

- `ThemeEntry.blurb: string`; `stepTheme(id: string, by: 1 | -1): string` (wraps)
- `type Panel = "picker" | "menu" | "guide"`; `nextPanel(open: Panel | null, pressed: Panel): Panel | null`
- `initSceneBar(active, opts): SceneBar` with `toggleGuide()`, `setSound(state: SoundState)`, `pulse()`, `onGuide(fn: (open: boolean) => void)`, `close()`
- `Shortcut` `{ type: "guide" }` for `?`, `l`, `L`
- ids: `#bar`, `#bar-prev`, `#bar-scene`, `#bar-next`, `#bar-sound`, `#bar-guide`, `#bar-menu`, `#bar-panel`, `#menu-share`, `#menu-replay`

- [ ] Failing tests: `stepTheme("grove", -1) === "timelord"`, `stepTheme("timelord", 1) === "grove"`; `nextPanel` toggles and swaps; every `THEMES` entry has a blurb and a picture on disk; `?`, `l`, `L` map to `guide`.
- [ ] Implement. Picker pictures get their `src` only when the picker opens. Scenes without tags show their `legend` lines in the panel for `?`.
- [ ] e2e `scene-bar.spec.ts`: the picker lists six scenes and picking one loads it; opening the menu closes the picker; in timelord's history view, Esc with the menu open closes the menu and stays in history.
- [ ] Screenshots of all six scenes at 1280×800 and 390×844, looked at; fix overlaps. Commit.

### Task 3: Tag layout and tour, pure

**Files:** create `web/src/guide/layout.ts`, `web/src/guide/tour.ts`, `web/test/guide-layout.test.ts`, `web/test/guide-tour.test.ts`.

**Produces:**

- `interface Rect { x: number; y: number; w: number; h: number }`
- `class TagLayout { update(tags: { id: string; w: number; h: number; at: { x: number; y: number } | null }[], view: { w: number; h: number }, blocked: Rect[], nowS: number): Map<string, Rect> }`. Tags come most important first. A tag missing from the result belongs in the strip. A tag keeps its side while it still fits; one that lost its place tries again after 1 s.
- `tourTags(ids: string[], elapsedS: number): string[] | null`: groups of 3, 2, 2, five seconds each; null when over.
- `readSeen(storage): Set<string>`, `markSeen(storage, id): void` on key `grove.guide.seen`, never throwing.

- [ ] Failing tests: no two placed rects overlap for 12 tags in a 390×844 view; none overlaps a blocked rect or leaves the view; the most important of two competing tags wins; a tag keeps its side across a 1 px move; a null `at` is never placed; a dropped tag is not retried before 1 s; tour groups and end; junk and throwing storage.
- [ ] Implement; run; commit.

### Task 4: The guide on farm

**Files:** create `web/src/guide/guide.ts`, `web/src/themes/farm/guide.ts`, `web/test/farm-guide.test.ts`, `web/e2e/guide.spec.ts`; modify `themes/types.ts`, `farm/index.ts`, `farm/{crops,chickens,bales}.ts`, `ui/detail-card.ts`, `main.ts`, `e2e/harness.ts`, `style.css`.

**Produces:**

- `interface GuideTag { id: string; name: string; meaning: string }`
- `Visualization.guide?: readonly GuideTag[]`, `Visualization.names?: Partial<Record<SproutEvent["kind"], string>>`; `legend` becomes optional. A theme has one of `guide` or `legend`.
- `VisualizationHandle.locateTag?(id: string, out: THREE.Vector3): boolean`
- `CropSystem.find(kind, want: (meta, at: THREE.Vector3) => number | null): CropRef | null` (lowest score wins), `CropSystem.stands(ref): boolean`
- `class Guide { show(); hide(); startTour(onDone: () => void); update(dt: number) }`
- `setCardNames(names)` in `detail-card.ts`

- [ ] Failing tests: `find` returns a standing crop and skips cleared ones; `stands` is false after `clearAbove`; every spec tag is present in spec order; card title line reads `wheat: XCH spend`; a point behind the camera is not in view.
- [ ] Implement. A tag holds its crop until the crop goes or leaves the view. The tour waits for `feed.onCaughtUp`, and is skipped with `?replay` or `?height`.
- [ ] The harness marks tours as seen unless a test asks for one. e2e `guide.spec.ts`: `?` shows at least 5 tags on farm, desktop and phone, with no overlapping rects; `?` again hides them; the first-visit tour appears, ends on a key press, and does not return after a reload.
- [ ] Screenshots at noon, night, storm and phone, looked at. Commit.

### Task 5: Docs and final checks

- [ ] `web/CLAUDE.md`: replace the legend and reorg-effect passages; add a "Scene bar and guide" section.
- [ ] Full vitest, typecheck, lint, e2e; whole-branch review; push; PR with the `update-baselines` label.
