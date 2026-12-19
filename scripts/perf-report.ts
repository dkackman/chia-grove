/**
 * Local per-theme frame-time report on this machine's real GPU (headed
 * Chromium, real clock, demo mode). Report only: it never fails. CI can't
 * measure this — it renders WebGL in software — so this is the number to
 * look at before and after a change that might make a scene heavier.
 *
 *   npm run perf
 */
import { spawn, type ChildProcess } from "node:child_process";
import { chromium } from "@playwright/test";
import { THEMES } from "../web/src/themes/index.js";

const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const WARMUP_MS = 3000;
const SAMPLE_MS = 10_000;

async function up(): Promise<boolean> {
  try {
    return (await fetch(BASE)).ok;
  } catch {
    return false;
  }
}

async function startServer(): Promise<ChildProcess | null> {
  if (await up()) return null;
  const child = spawn(
    "sh",
    ["-c", `npm run build -w web && npm run preview -w web -- --port ${PORT} --strictPort`],
    { stdio: "ignore", detached: true }
  );
  for (let i = 0; i < 240 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
  return child;
}

const pct = (sorted: number[], p: number): number =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN;

async function main(): Promise<void> {
  const server = await startServer();
  const browser = await chromium.launch({ headless: false });
  const rows: string[][] = [["theme", "median ms", "p95 ms", "calls", "triangles"]];
  try {
    for (const theme of THEMES) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`${BASE}/?theme=${theme.id}&demo=1`);
      await page.waitForFunction(() => window.__groveStats !== undefined);
      await page.waitForTimeout(WARMUP_MS);
      // a string, not a function: tsx's keepNames would inject a `__name`
      // helper into a serialised function, and the page has no such global
      const intervals = (await page.evaluate(`new Promise((resolve) => {
        const out = [];
        let last = performance.now();
        const end = last + ${SAMPLE_MS};
        requestAnimationFrame(function tick(now) {
          out.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else resolve(out);
        });
      })`)) as number[];
      const s = await page.evaluate(() => window.__groveStats!);
      const sorted = [...intervals].sort((a, b) => a - b);
      rows.push([
        theme.id,
        pct(sorted, 0.5).toFixed(1),
        pct(sorted, 0.95).toFixed(1),
        String(s.calls),
        String(s.triangles),
      ]);
      await page.close();
    }
  } finally {
    await browser.close();
    if (server?.pid) process.kill(-server.pid);
  }
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => r[c].length)));
  for (const r of rows) console.log(r.map((v, c) => v.padStart(widths[c])).join("  "));
  console.log("\n(rAF intervals: the display's refresh, not the 60 fps render cap)");
}

void main();
