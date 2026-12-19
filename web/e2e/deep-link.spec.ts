import { stat } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import { openScene, settle, stats } from "./harness.js";

// ?height= in every theme: once the demo backlog (heights 6999910–6999999) has
// replayed, the linked block is marked (window.__groveStats.focusedHeight);
// a height older than the backlog gets the "isn't in this scene" message.

const IN_BACKLOG = 6999995;
// The gallery only hangs NFTs, and in its seeded demo run block 6999995 has
// none (the log shows "29 spends · 1 cat · 2 did"); 6999997 has three.
const LINKED: Record<string, number> = { gallery: 6999997 };
const TOO_OLD = 6000000;

for (const theme of THEMES) {
  test(`${theme.id} · ?height= marks the block`, async ({ browser }) => {
    const height = LINKED[theme.id] ?? IN_BACKLOG;
    const page = await openScene(browser, theme.id, { query: `height=${height}` });
    try {
      await settle(page);
      expect((await stats(page)).focusedHeight).toBe(height);
    } finally {
      await page.context().close();
    }
  });
}

test("a height older than the scene's history says so", async ({ browser }) => {
  const page = await openScene(browser, "grove", { query: `height=${TOO_OLD}` });
  try {
    await settle(page);
    await expect(page.locator("#status")).toContainText(`block ${TOO_OLD} isn't in this scene`);
    expect((await stats(page)).focusedHeight).toBeNull();
  } finally {
    await page.context().close();
  }
});

test("share without Web Share copies the link and saves a picture of the scene", async ({ browser }) => {
  const page = await openScene(browser, "grove", {
    query: `height=${IN_BACKLOG}`,
    context: { permissions: ["clipboard-read", "clipboard-write"] },
    // desktop Chromium may expose navigator.share; take the copy + download path
    beforeLoad: (p) => p.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined })),
  });
  try {
    await settle(page);
    const download = page.waitForEvent("download");
    await page.click("#legend-share");
    await page.clock.runFor(32); // the capture waits for the next drawn frame
    const file = await download;
    expect(file.suggestedFilename()).toBe(`chia-grove-${IN_BACKLOG}.png`);
    const { size } = await stat(await file.path());
    expect(size).toBeGreaterThan(50_000); // a real render, not a blank canvas
    await expect(page.locator("#status")).toContainText("link copied · picture saved");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`height=${IN_BACKLOG}`);
  } finally {
    await page.context().close();
  }
});
