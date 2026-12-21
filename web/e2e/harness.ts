import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import type { GroveStats } from "../src/themes/shared/test-hook.js";
import { padToFrameGrid } from "./clock-grid.js";

// Deterministic scene runs, driven from outside the app: Math.random is
// replaced by a seeded PRNG before any module loads, and Playwright's fake
// clock owns Date, timers, performance.now and requestAnimationFrame — so the
// demo feed, the render loop's THREE.Timer and every animation advance only
// when a test calls clock.runFor(). Waits use expect.poll from the Node side:
// in-page polling (waitForFunction's default rAF polling) would never fire on
// a paused clock.

/** Fixed wall-clock instant every scene test starts at. */
export const CLOCK_EPOCH = Date.UTC(2026, 0, 1, 12, 0, 0);
/**
 * Simulated time each scene runs before it is judged. The demo backlog drains
 * in ~20 frames; grow-in animations may still be mid-flight, which is fine —
 * the fake clock makes them land identically every run. Every simulated frame
 * is software-rendered in CI, so this is the suite's main cost (3 s took
 * >120 s per heavy desktop scene there).
 */
export const SETTLE_MS = 1000;

export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;

const seededRandom = (seed: number): void => {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export async function stats(page: Page): Promise<GroveStats> {
  const s = await page.evaluate(() => window.__groveStats);
  if (!s) throw new Error("window.__groveStats not published yet");
  return s;
}

/**
 * Open a theme in demo mode on a paused fake clock, in a fresh browser context
 * (close it with `page.context().close()`), and wait for its first frame.
 *
 * Playwright replays the clock's call log (`install`, `pauseAt`, every
 * `runFor`) into each new document, and while replaying it advances the
 * clock's ticks by the real milliseconds that passed between `install` and
 * `pauseAt` — 0 or 1, varying run to run — though Date is set exactly. Frames
 * fire on a 16 ms grid of ticks, and the demo's timers fire at load-time ticks
 * plus their delay, so that 1 ms moves timers across frame boundaries and the
 * scene drifts. Fix: load once, measure the gap at the first frame (rAF
 * timestamp vs Date), pad to the next whole frame so the replayed log lands on
 * the frame grid whatever the gap was (`padToFrameGrid`), and reload.
 */
export async function openScene(
  browser: Browser,
  themeId: string,
  opts: {
    viewport?: ViewportName;
    seed?: number;
    context?: BrowserContextOptions;
    /** Extra query string, e.g. "height=6999995", appended to `?theme=<id>&demo=1`. */
    query?: string;
    /** Let the scene's first-visit tour play; otherwise it counts as already seen. */
    tour?: boolean;
    /** Runs on the new page before its first navigation, e.g. to attach error listeners. */
    beforeLoad?: (page: Page) => void | Promise<void>;
  } = {}
): Promise<Page> {
  const context = await browser.newContext({
    ...VIEWPORTS[opts.viewport ?? "desktop"],
    // farm's light follows the local hour: pin it so a Mac and CI agree
    // (CLOCK_EPOCH is noon UTC, so farm renders its midday look)
    timezoneId: "UTC",
    ...opts.context,
  });
  const page = await context.newPage();
  await opts.beforeLoad?.(page);
  await page.addInitScript(seededRandom, opts.seed ?? 1);
  if (!opts.tour) {
    await page.addInitScript(
      (ids) => localStorage.setItem("grove.guide.seen", ids),
      THEMES.map((theme) => theme.id).join(",")
    );
  }
  await page.clock.install({ time: CLOCK_EPOCH - 1000 });
  await page.clock.pauseAt(CLOCK_EPOCH);
  // The clock replaces requestAnimationFrame after this script runs, hence the trap.
  await page.addInitScript((epoch) => {
    const w = window as unknown as { __clockGap?: number };
    let raf = window.requestAnimationFrame.bind(window);
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      get: () => (cb: FrameRequestCallback) =>
        raf((ts) => {
          w.__clockGap ??= ts - (Date.now() - epoch);
          cb(ts);
        }),
      set: (fn: typeof window.requestAnimationFrame) => (raf = fn),
    });
  }, CLOCK_EPOCH);

  const load = async (): Promise<void> => {
    await expect
      .poll(() => page.evaluate(() => window.__groveStats !== undefined), { timeout: 30_000 })
      .toBe(true);
  };
  await page.goto(`/?theme=${themeId}&demo=1${opts.query ? `&${opts.query}` : ""}`);
  await load();
  await page.clock.runFor(16); // one frame, so the gap has been measured
  const gap = await page.evaluate(() => (window as { __clockGap?: number }).__clockGap ?? NaN);
  await page.clock.runFor(padToFrameGrid(gap));
  await page.reload();
  await load();
  return page;
}

/** Run simulated time, let real-time loads (image decodes) land, then a few more frames. */
export async function settle(page: Page, ms: number = SETTLE_MS): Promise<void> {
  await page.clock.runFor(ms);
  await expect.poll(async () => (await stats(page)).pendingLoads, { timeout: 15_000 }).toBe(0);
  await page.clock.runFor(200);
}
