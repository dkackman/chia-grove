import { expect, test } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import { openScene, settle, stats } from "./harness.js";

// ?height= in every theme: once the demo backlog (heights 6999910–6999999) has
// replayed, the linked block is marked (window.__groveStats.focusedHeight);
// a height older than the backlog gets the "isn't in this scene" message.

const IN_BACKLOG = 6999995;
const TOO_OLD = 6000000;

for (const theme of THEMES) {
  test(`${theme.id} · ?height= marks the block`, async ({ browser }) => {
    const page = await openScene(browser, theme.id, { query: `height=${IN_BACKLOG}` });
    try {
      await settle(page);
      expect((await stats(page)).focusedHeight).toBe(IN_BACKLOG);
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
