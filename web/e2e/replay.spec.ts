import { expect, test } from "@playwright/test";
import { openScene, settle } from "./harness.js";

// ?replay=1: the demo backlog's last hour plays back (about 90 s of frames,
// too slow to run through under software WebGL), so this checks the pill and
// the hand-back to live, not the whole playback.

test("grove · ?replay=1 shows the replay, and skip to live ends it", async ({ browser }) => {
  const errors: string[] = [];
  const page = await openScene(browser, "grove", {
    query: "replay=1",
    beforeLoad: (p) => {
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    },
  });
  try {
    await settle(page);
    const pill = page.locator("#replay");
    await expect(pill).toBeVisible();
    await expect(pill).toContainText(/replay · \d\d:\d\d/i);

    await page.locator("#replay-skip").click();
    await page.clock.runFor(100);
    await expect(pill).toBeHidden();
    expect(new URL(page.url()).searchParams.has("replay")).toBe(false);
    await expect(page.locator("#status")).toContainText("back to live");
    expect(errors).toEqual([]);
  } finally {
    await page.context().close();
  }
});

test("the menu's replay button reloads into a replay", async ({ browser }) => {
  const page = await openScene(browser, "grove");
  try {
    await settle(page);
    await expect(page.locator("#replay")).toBeHidden();
    await page.click("#bar-menu");
    await page.click("#menu-replay");
    await page.waitForURL(/replay=1/);
    await expect
      .poll(() => page.evaluate(() => window.__groveStats !== undefined), { timeout: 30_000 })
      .toBe(true);
    await page.clock.runFor(500);
    await expect(page.locator("#replay")).toBeVisible();
  } finally {
    await page.context().close();
  }
});
