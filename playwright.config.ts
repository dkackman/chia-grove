import { defineConfig, devices } from "@playwright/test";

// End-to-end browser tests (the board's hover/thumbnail behaviour needs a real
// renderer + real image loads, which jsdom can't provide). Kept separate from
// the vitest unit suite (`web/test`, `server/test`); run with `npm run test:e2e`.
export default defineConfig({
  testDir: "./web/e2e",
  // lets CI's --shard split by test rather than by file (scenes.spec alone is
  // half the suite); within a machine it is still one page at a time:
  fullyParallel: true,
  // parallel software-rendered WebGL pages starve each other into timeouts
  workers: 1,
  // scene tests software-render ~200 faked frames while the demo backlog builds
  timeout: 120_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "line",
  // no platform suffix: screenshots are only compared on linux (see web/e2e/scenes.spec.ts)
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFilePath}/{arg}{ext}",
  // Runs are pixel-identical on one platform (seeded random + fake clock), so
  // the tolerance can stay tight: a small missing object or a modest colour
  // shift must fail. Loosen only with a comment saying which scene and why.
  // (timeout: capturing timelord's ~1.6M triangles in CI's software renderer can exceed the default 5 s)
  expect: { toHaveScreenshot: { threshold: 0.05, maxDiffPixels: 200, timeout: 30_000 } },
  // In CI a missing baseline must fail, not be written and then "pass" on retry.
  updateSnapshots: process.env.CI ? "none" : "missing",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
    timezoneId: "UTC",
    locale: "en-US",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The production build under `vite preview`, not the dev server: on a cold
  // cache Vite's dev server optimises deps on first visit and reloads the page
  // mid-test, which broke screenshot determinism in the Phase 1 spike.
  webServer: {
    command: "npm run build -w web && npm run preview -w web -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
