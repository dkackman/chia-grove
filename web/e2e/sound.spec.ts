import { expect, test } from "@playwright/test";
import { openScene, settle } from "./harness.js";

import "../src/sound/level-check.js"; // its Window.__groveSoundCheck type
/** Scenes meant to sit below the rest, and by how much (dB). */
const QUIETER: Record<string, number> = { gallery: 12 };
const THEME_IDS = ["grove", "farm", "gallery", "mine", "board", "timelord"];

// The measured stand-in for listening: each scene renders a busy minute
// offline (the mix before the compressor). No clipping, and no scene far
// louder than the rest.
test("sound levels: no scene clips, and none is far louder than another", async ({ page }) => {
  test.slow(); // six 60 s offline renders
  await page.goto("/?theme=grove&demo=1&soundcheck=1");
  await expect
    .poll(() => page.evaluate(() => typeof window.__groveSoundCheck), { timeout: 30_000 })
    .toBe("function");
  const levels = await page.evaluate(async (ids) => {
    const out: Record<string, { peakDb: number; rmsDb: number }> = {};
    for (const id of ids) out[id] = await window.__groveSoundCheck!(id);
    return out;
  }, THEME_IDS);
  for (const id of THEME_IDS) expect(levels[id].peakDb, `${id} peak`).toBeLessThan(-1);
  const rms = THEME_IDS.map((id) => levels[id].rmsDb + (QUIETER[id] ?? 0));
  expect(Math.max(...rms) - Math.min(...rms), "RMS spread across scenes").toBeLessThanOrEqual(6);
  const others = THEME_IDS.filter((id) => !QUIETER[id]).map((id) => levels[id].rmsDb);
  for (const id of Object.keys(QUIETER)) {
    expect(levels[id].rmsDb, `${id} is the quieter one`).toBeLessThan(Math.min(...others) - 3);
  }
  for (const id of THEME_IDS) {
    expect(levels[id].rmsDb, `${id} is audible`).toBeGreaterThan(-40 - (QUIETER[id] ?? 0));
  }
});

test("grove · the sound button turns sound on, and replayed blocks are scored", async ({
  browser,
}) => {
  // grove is the slowest scene to software-render: in CI this test took
  // ~100 s of the default 120 s before moments, and runs past it since
  test.setTimeout(240_000);
  const errors: string[] = [];
  // ?replay=1: replayed blocks are heard and land every ~1.3 s, where the
  // demo's own live blocks come every 8 s, too many software-rendered frames
  // for CI's time budget
  const page = await openScene(browser, "grove", {
    query: "replay=1",
    beforeLoad: (p) => {
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    },
  });
  try {
    await settle(page);
    const button = page.locator("#bar-sound");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    const notes = () => page.evaluate(() => window.__groveSound?.notes ?? 0);
    await page.clock.runFor(3000);
    expect(await notes()).toBeGreaterThan(0);
    await page.keyboard.press("m");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    expect(errors).toEqual([]);
  } finally {
    await page.context().close();
  }
});
