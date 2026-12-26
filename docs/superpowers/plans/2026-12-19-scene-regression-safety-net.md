# Scene Regression Safety Net Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CI catches a scene that visibly changed or got heavier to render, for all six themes, using demo mode.

**Architecture:** Playwright makes each run deterministic from the outside: an init script seeds `Math.random` and `page.clock` fakes time. The only app change is a small stats hook (`window.__groveStats`) that the shared render loop and `LoadPool` update. Baselines live in Linux/amd64 only: a CI job checks them, and a manually triggered workflow regenerates them.

**Tech Stack:** Playwright 1.66.1 (`@playwright/test`), three.js `renderer.info`, Vitest for the hook, GitHub Actions with `mcr.microsoft.com/playwright:v1.66.1-noble`.

**Spec:** `docs/superpowers/specs/2026-12-19-scene-regression-safety-net-design.md`

## Global Constraints

- Demo mode only: `/?theme=<id>&demo=1`. No server, no network.
- Viewports: desktop 1280×800; phone portrait 390×844 (`hasTouch: true`, `isMobile: true`).
- Fixed clock epoch: `Date.UTC(2026, 0, 1, 12, 0, 0)`. `timezoneId: 'UTC'`, `locale: 'en-US'`.
- Starting screenshot tolerance: `maxDiffPixelRatio: 0.01`. Any per-theme override or mask gets a comment saying why.
- Budget headroom: 20% above measured, rounded up to an integer.
- Screenshot comparison runs only when `process.platform === 'linux'`. Everything else in the specs runs on any platform.
- The container image tag must equal the installed `@playwright/test` version. Pin the devDependency to exactly `1.66.1` to keep them in step.
- No test-only branches inside theme code; the hook lives in `web/src/themes/shared/`.

## Review Focus

- **Fake clock and rAF:** `page.clock.runFor` must actually drive `requestAnimationFrame` and the frame limiter. If it doesn't, every frame is the first frame. Task 2's spike asserts `frames` grows by roughly `ms/16.7`.
- **Composer counting:** with EffectComposer, `renderer.info` resets per `render()` call, so stats show only the last pass. Task 1 tests that counts accumulate across several `render()` calls within a frame.
- **Async loads outside the fake clock:** data-URI image decodes and chunk loads finish in real time. A screenshot taken before they land is flaky. Task 2 waits for `pendingLoads === 0` in real time before the final frames.
- **Price sign and other text that depends on time:** demo price and console timestamps may read `Date.now()` and are fine under the fixed epoch. Anything still unstable across the two spike runs gets masked, with a comment.
- **Running on macOS:** `npm run test:e2e` on the dev machine must pass (screenshots skipped, budgets/tap/reduced-motion run), so local use isn't broken by Linux-only baselines. Task 3 checks this explicitly.

---

### Task 1: Stats hook

**Files:**

- Create: `web/src/themes/shared/test-hook.ts`
- Modify: `web/src/themes/shared/render-loop.ts` (in `start`: set `renderer.info.autoReset = false`; in `frame()`: call `renderer.info.reset()` right before the draw, and `publishStats(renderer)` right after it)
- Modify: `web/src/themes/shared/load-pool.ts` (one counter: `noteLoadStart()` in `submit`, `noteLoadEnd()` when the job settles, is dropped, or times out, so it counts jobs submitted and not yet finished)
- Test: `web/test/test-hook.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export interface GroveStats {
    frames: number;
    calls: number;
    triangles: number;
    geometries: number;
    textures: number;
    pendingLoads: number;
  }
  export function publishStats(renderer: Pick<THREE.WebGLRenderer, "info">): void; // frames++, copies info, writes window.__groveStats
  export function noteLoadStart(): void;
  export function noteLoadEnd(): void;
  export function readStats(): GroveStats | undefined; // returns window.__groveStats
  ```

  `window.__groveStats` is the contract the e2e specs read. Declare it in a `declare global` block in `test-hook.ts`.

- [ ] **Step 1: Write the failing tests** in `web/test/test-hook.test.ts`:
  - `publishStats increments frames and copies render counts`: fake `info` `{render:{calls:7,triangles:900}, memory:{geometries:12,textures:4}}`. After two calls, `readStats()` deep-equals `{frames:2, calls:7, triangles:900, geometries:12, textures:4, pendingLoads:0}`.
  - `pendingLoads tracks start/end and never goes negative`: start, start, end → 1; end, end → 0.
  - `counts accumulate across passes when autoReset is off`: a real `THREE.WebGLRenderer` can't run in Node, so test the render-loop wiring through a unit test of whatever small helper you extract (e.g. `drawFrame(renderer, draw)` that resets, draws, publishes). Use a fake renderer whose `draw` adds to `info.render.calls` twice. Expect `calls` equal to the sum, not the last pass.
  - In `web/test/load-pool.test.ts` (add to the existing file if there is one): a job that is submitted, started and `done()` leaves `pendingLoads` at 0; a dropped (`stillWanted:false`) job also leaves 0; a timed-out job also leaves 0.
- [ ] **Step 2:** `npx vitest run web/test/test-hook.test.ts web/test/load-pool.test.ts`. Expect FAIL (module missing).
- [ ] **Step 3:** Implement `test-hook.ts` and wire `render-loop.ts` and `load-pool.ts` as listed above. Guard `window` access (`typeof window !== "undefined"`) so the server-side vitest environment works.
- [ ] **Step 4:** Rerun those tests and then `npm test && npm run typecheck && npm run lint`. Expect all pass.
- [ ] **Step 5:** Commit `feat(web): expose render stats hook for e2e budgets`.

### Task 2: Deterministic scene harness and spike (gate)

**Files:**

- Create: `web/e2e/harness.ts`
- Create: `web/e2e/spike.spec.ts` (deleted in Task 3)
- Modify: `playwright.config.ts` (`use.timezoneId: 'UTC'`, `use.locale: 'en-US'`)
- Modify: `package.json` (pin `@playwright/test` to `1.66.1`; add `"test:e2e:linux": "docker run --rm --platform linux/amd64 -v \"$PWD\":/work -w /work mcr.microsoft.com/playwright:v1.66.1-noble bash -c 'npm ci && npx playwright test'"`, used only for the spike and local debugging, never for baselines)

**Interfaces:**

- Consumes: `window.__groveStats` (Task 1).
- Produces (in `harness.ts`):

  ```ts
  export const CLOCK_EPOCH: number; // Date.UTC(2026,0,1,12,0,0)
  export const SETTLE_MS: number; // chosen by the spike; start at 3000
  export async function openScene(
    page: Page,
    themeId: string,
    opts?: { seed?: number }
  ): Promise<void>;
  //   addInitScript(seeded Math.random, mulberry32, default seed 1) → clock.install({time: CLOCK_EPOCH})
  //   → clock.pauseAt(CLOCK_EPOCH) → goto(`/?theme=${themeId}&demo=1`)
  //   → wait (real time) until window.__groveStats is defined
  export async function settle(page: Page, ms?: number): Promise<void>;
  //   clock.runFor(ms ?? SETTLE_MS) → expect.poll(pendingLoads === 0, real time, 15 s)
  //   → clock.runFor(200) (≈12 frames so loaded textures reach the screen)
  export async function stats(page: Page): Promise<GroveStats>;
  ```

  mulberry32, injected as the init script body:

  ```js
  let a = SEED >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  ```

- [ ] **Step 1: Write `spike.spec.ts`:**
  - `clock drives frames`: `openScene(page,'grove')`. Record `frames` f0, `clock.runFor(1000)`, then expect `frames - f0` to be between 50 and 70.
  - `grove renders identically twice`: two fresh pages (`browser.newPage()` each), each `openScene` + `settle`, `canvas.screenshot()` buffers. `expect(Buffer.compare(a,b)).toBe(0)`. Log wall time with `console.log`.
- [ ] **Step 2:** Run `npx playwright test web/e2e/spike.spec.ts` on the host. Expect PASS. If `clock drives frames` fails, rAF isn't faked: switch `settle` to `runFor` in 16 ms steps and retest.
- [ ] **Step 3:** Run the same spec in the amd64 container (`npm run test:e2e:linux -- web/e2e/spike.spec.ts`, or a narrowed docker command). Expect PASS and note the wall time.
- [ ] **Step 4 (gate):** If the screenshots differ, find the source (diff the images and mask or fix it). Run Step 3 three times; it must pass every time. If wall time per theme × viewport is above ~20 s under emulation, lower `SETTLE_MS` before moving on. If determinism can't be reached, stop and report back instead of continuing.
- [ ] **Step 5:** Commit `test(e2e): deterministic scene harness (seeded random, fake clock)`.

### Task 3: Screenshot matrix

**Files:**

- Create: `web/e2e/scenes.spec.ts`
- Delete: `web/e2e/spike.spec.ts`
- Modify: `playwright.config.ts` (`expect.toHaveScreenshot: { maxDiffPixelRatio: 0.01 }`; `snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}'`, no platform suffix since only Linux compares)

**Interfaces:**

- Consumes: `openScene`, `settle` (Task 2); `THEMES` from `web/src/themes/index.ts`.
- Produces: screenshot names `<themeId>-desktop.png`, `<themeId>-phone.png`; a `VIEWPORTS` const exported from `harness.ts` (`{ desktop: {width:1280,height:800}, phone: {width:390,height:844, hasTouch:true, isMobile:true} }`) for Task 5.

- [ ] **Step 1:** Write `scenes.spec.ts`: for each theme × viewport, `test.use` the viewport, `openScene`, `settle`, then `if (process.platform !== 'linux') test.skip(true, 'baselines are linux/amd64 only')` placed **after** settle (so on macOS the scene still loads and settles without error), then `await expect(page).toHaveScreenshot(\`${id}-${vp}.png\`)`.
- [ ] **Step 2:** On the host, `npx playwright test web/e2e/scenes.spec.ts`. Expect 12 skipped and 0 failed.
- [ ] **Step 3:** In the container, `--update-snapshots` once, then run twice without it. Both runs pass. Add masks for any region that differs between runs, with a comment. These container-made PNGs are for local checking only: don't commit them (Task 6's workflow makes the real ones).
- [ ] **Step 4:** Commit `test(e2e): per-theme screenshot matrix` (spec and config only; add `web/e2e/__screenshots__/` to the commit only once CI produces it).

### Task 4: Render budgets

**Files:**

- Modify: `web/e2e/scenes.spec.ts` (budget check in the same test, before the platform skip)
- Create: `web/e2e/render-budgets.json` (shape: `{ "<themeId>": { "<viewport>": { "calls": n, "triangles": n, "geometries": n, "textures": n } } }`)

**Interfaces:**

- Consumes: `stats` (Task 2).
- Produces: `render-budgets.json` (Task 6 refreshes it).

- [ ] **Step 1:** In each scene test, after `settle`: `const s = await stats(page)`. If `test.info().config.updateSnapshots` is `'all'` or `'changed'`, record `ceil(s[k] * 1.2)` for that theme/viewport into a module-level map and write the merged JSON in `test.afterAll` (read, merge, write sorted, 2-space indent). Otherwise, for each of the four keys, `expect.soft(s[k], \`${id}/${vp} ${k}\`).toBeLessThanOrEqual(budget[k])`. A missing budget entry fails with a message telling the developer to run the update workflow.
- [ ] **Step 2:** Generate the initial JSON on the host with `npx playwright test web/e2e/scenes.spec.ts --update-snapshots`. Budgets are counts, not pixels, so the host is fine. Then check that `calls` is well above 2 for every theme. If it's ~1–2, the composer counting from Task 1 isn't working.
- [ ] **Step 3:** Rerun without the flag. Expect pass. Lower one budget by hand to below its measured value, confirm a soft failure that names the theme/viewport/key, then revert.
- [ ] **Step 4:** Commit `test(e2e): per-theme render budgets` with the JSON.

### Task 5: Tap-to-card and reduced-motion checks

**Files:**

- Create: `web/e2e/interaction.spec.ts`

**Interfaces:**

- Consumes: `openScene`, `settle`, `VIEWPORTS.phone`.

- [ ] **Step 1:** `tap opens the detail card` per theme, phone viewport: after `settle`, tap a 6×10 grid of points over the canvas, and after each tap `clock.runFor(100)` and check `#card.visible`. Expect at least one tap to open it. Themes whose input isn't the shared picker (`selfManagedInput`) get `test.skip` with the reason, unless their own tap path also shows `#card`; check each one rather than assuming.
- [ ] **Step 2:** `renders with reduced motion` per theme: `page.emulateMedia({ reducedMotion: 'reduce' })` before `openScene`; collect `pageerror` and `console` errors; after `settle` expect no errors, `frames > 0`, and a canvas screenshot that isn't one flat colour (decode the PNG with `pngjs` if it's already a dependency, otherwise compare the screenshot against `page.evaluate` that samples `getImageData` from a 2D copy of the canvas; pick whichever needs no new dependency).
- [ ] **Step 3:** Run on the host. Expect pass (or skips with reasons).
- [ ] **Step 4:** Commit `test(e2e): phone tap and reduced-motion checks`.

### Task 6: CI wiring

**Files:**

- Modify: `.github/workflows/ci.yml` (new job `e2e`: `runs-on: ubuntu-latest`, `container: mcr.microsoft.com/playwright:v1.66.1-noble`, steps `npm ci`, `npx playwright test`; upload `test-results/` as an artifact on failure)
- Create: `.github/workflows/update-baselines.yml` (`workflow_dispatch`; `permissions: contents: write`; same container; checkout `${{ github.ref }}`; `npx playwright test web/e2e/scenes.spec.ts --update-snapshots`; commit `web/e2e/__screenshots__` and `web/e2e/render-budgets.json` as `chore(e2e): update baselines [skip ci]`, only if changed; push to the same branch. The container needs `git config --global --add safe.directory "$GITHUB_WORKSPACE"`.)
- Modify: `web/CLAUDE.md` (a short "Scene regression tests" section: what runs where, how to refresh baselines: run the workflow on your branch, then pull)

- [ ] **Step 1:** Write both workflows. Lint them locally if `actionlint` is available; otherwise check them by reading.
- [ ] **Step 2:** Push the branch, run `update-baselines` on it (`gh workflow run update-baselines.yml --ref phase1/safety-net`), wait for it, then pull. Expect 12 PNGs committed and the budgets possibly refreshed.
- [ ] **Step 3:** Confirm the next CI run's `e2e` job is green. Then rerun it once (`gh run rerun`) to show stability.
- [ ] **Step 4:** Commit the docs change. (The baselines were committed by the workflow.)

### Task 7: Local perf report

**Files:**

- Create: `scripts/perf-report.ts` (run with `tsx`, already used by the server)
- Modify: `package.json` (`"perf": "tsx scripts/perf-report.ts"`)

**Interfaces:**

- Consumes: `window.__groveStats` (Task 1). Starts the Vite dev server itself if :5173 isn't up, and stops it at the end.

- [ ] **Step 1:** Implement: `chromium.launch({ headless: false })`, real clock, desktop viewport. For each theme, open demo, wait 3 s, then sample `frames` over 10 s while collecting per-frame intervals from a `requestAnimationFrame` probe injected via `page.evaluate`. Print a table: theme, median ms, p95 ms, calls, triangles. It always exits 0.
- [ ] **Step 2:** Run `npm run perf` and check that the table prints for all six themes with plausible values (median ≈16.7 ms on a capable Mac).
- [ ] **Step 3:** Commit `chore: local per-theme perf report`.
