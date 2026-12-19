# Scene regression safety net — design (Phase 1)

## Why

Every later phase on the roadmap (`2026-12-19-improvement-roadmap.md`) touches
all six scenes. Today the only guard is 900+ unit tests, which can't see
the rendered result, plus checking each scene by eye. This phase lets CI
catch (a) a scene that visibly changed or broke and (b) a scene that got much
heavier to render.

## Goals

- A screenshot per theme × two viewports (desktop 1280×800, phone portrait
  390×844) in demo mode, compared against committed baselines in CI.
- Per-theme render budgets (draw calls, triangles, geometries, textures) read
  from three.js `renderer.info`, checked in CI.
- One command to refresh baselines and budgets after an intended change.

## Non-goals

- Frame-time measurement in CI: CI renders WebGL in software (SwiftShader), so
  its timings say nothing about real devices. An optional local
  `npm run perf` report on the developer's real GPU is in scope; enforcing it
  is not.
- Live-data runs. Tests use `?demo=1` only (no server, no network).
- Gating the release workflow. CI on PRs/main is enough for now.

## Anti-goals

- Flaky tests. A screenshot test that fails randomly gets ignored, which is
  worse than having none. If a scene can't be made deterministic, mask the
  unstable region or leave that theme out and say why. Don't loosen the
  tolerance until the test stops catching anything.
- Test-only branches spread through scene code.

## Constraints

- Playwright 1.66 is already set up (`playwright.config.ts`,
  `web/e2e/board-hover.spec.ts`, `npm run test:e2e`); the dev server is Vite on
  :5173.
- About 80 `Math.random` calls across 17 web files, plus animation driven by
  `performance.now()`/rAF (`web/src/themes/shared/render-loop.ts`), and demo
  blocks arrive on timers (`web/src/net/demo.ts`).
- WebGL output varies by GPU and OS, so baselines must be produced and checked
  in the same environment.

## Approaches

1. **Determinism from outside the app (chosen).** Playwright `addInitScript`
   swaps `Math.random` for a seeded PRNG (mulberry32) before any module
   loads. `page.clock.install()` fakes Date, timers, `performance.now` and rAF.
   The test advances simulated time a fixed amount (enough for the demo
   backlog to drain and the scene to settle), then screenshots. The app
   needs no changes for screenshots.
2. **App-level test mode** (`?seed=&freeze=`), with the render loop exposing
   a step function. More control, but test code would spread through
   the app. It's the fallback if approach 1 can't give stable frames for a theme.
3. **Per-object unit snapshots** (serialise scene graphs in vitest). Cheap
   but blind to how a scene actually looks, which is the thing that keeps
   breaking.

## Design

- **Environment:** CI gets a new `e2e` job in `.github/workflows/ci.yml` that
  runs in the `mcr.microsoft.com/playwright:v1.66.1-noble` container. Baselines
  are generated in the same image locally via an npm script that runs it with
  Docker (`npm run test:visual:update`). Running the specs on the host (macOS)
  skips the screenshot comparison but still runs the budget checks and the
  existing board-hover spec.
- **Hook:** the shared render loop sets one small read-only global,
  `window.__groveStats`, holding `renderer.info` counts and a frame counter.
  This is the only app change. Exposing it unconditionally is fine (it's
  harmless); the builder may limit it to `?demo=1`.
- **Specs:** `web/e2e/scenes.spec.ts` loops over `THEMES` × the two viewports:
  seed, install the clock, open `/?theme=<id>&demo=1`, advance simulated time,
  `toHaveScreenshot()` with a small pixel tolerance (start at
  `maxDiffPixelRatio: 0.01`). Mask the price sign and any other overlay text
  that depends on wall-clock time if it isn't stable.
- **Budgets:** `web/e2e/render-budgets.json` holds per-theme maxima set at
  about 20% above the measured values. The same spec fails if any count goes
  over. Refreshing the budgets uses the same update script.
- **Local perf report:** `npm run perf` opens each theme in headed Chromium on
  the real GPU with a real clock for ~10 s and prints median/p95 frame time
  and the render counts. It reports only and fails nothing.

## Left to the builder

- How much simulated time each theme needs before it is stable.
- Whether `page.clock` drives rAF smoothly enough for the render loop's frame
  limiter; if not, try `clock.runFor` in frame-sized steps before falling back
  to approach 2 for that theme.
- Exact masks and per-theme tolerance overrides, each with a comment saying
  why.
