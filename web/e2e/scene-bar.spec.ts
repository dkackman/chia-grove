import { expect, test } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import { openScene, settle } from "./harness.js";

test("the picker shows every scene, and choosing one opens it", async ({ browser }) => {
  const page = await openScene(browser, "grove");
  try {
    await page.click("#bar-scene");
    await expect(page.locator(".scene-choice")).toHaveCount(THEMES.length);
    await expect(page.locator(".scene-choice[aria-current=true]")).toHaveAttribute(
      "data-scene",
      "grove"
    );
    // one panel at a time
    await page.click("#bar-menu");
    await expect(page.locator(".scene-grid")).toHaveCount(0);
    await expect(page.locator("#menu-share")).toBeVisible();
    await page.click("#bar-scene");
    await page.click(".scene-choice[data-scene=board]");
    await page.waitForURL(/theme=board/);
    await expect(page.locator("#bar-scene")).toContainText("The Big Board");
  } finally {
    await page.context().close();
  }
});

test("Esc closes an open menu and leaves timelord where it was", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await openScene(browser, "timelord");
  try {
    await settle(page);
    await page.keyboard.press("PageDown");
    await page.clock.runFor(300);
    const hud = page.locator("#timelord-hud");
    await expect(hud).toContainText(/history/i);
    await page.click("#bar-menu");
    await page.keyboard.press("Escape");
    await expect(page.locator("#bar-panel")).toBeHidden();
    await page.clock.runFor(300);
    await expect(hud).toContainText(/history/i);
    await page.keyboard.press("Escape"); // nothing open now: back to live
    await page.clock.runFor(300);
    await expect(hud).toContainText(/live/i);
  } finally {
    await page.context().close();
  }
});

// the two scenes with controls of their own at the top centre, on the widths
// where the bar reaches them
for (const [theme, own] of [
  ["board", "#board-nav"],
  ["timelord", "#timelord-hud"],
] as const) {
  test(`${theme} · the bar keeps clear of the scene's own controls`, async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await openScene(browser, theme, {
      context: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
    });
    try {
      await page.clock.runFor(200);
      for (const [width, height] of [
        [844, 390],
        [768, 1024],
        [1024, 768],
      ]) {
        await page.setViewportSize({ width, height });
        await page.clock.runFor(100);
        const a = (await page.locator("#bar").boundingBox())!;
        const b = (await page.locator(own).boundingBox())!;
        const apart =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y;
        expect(apart, `${own} at ${width}x${height}`).toBe(true);
      }
    } finally {
      await page.context().close();
    }
  });
}
