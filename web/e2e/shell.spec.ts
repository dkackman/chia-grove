import { expect, test } from "@playwright/test";
import { openScene, settle } from "./harness.js";

test("a closed detail card leaves the tab order", async ({ browser }) => {
  const page = await openScene(browser, "grove");
  try {
    await settle(page);
    const { width, height } = page.viewportSize()!;
    const card = page.locator("#card.visible");
    scan: for (let row = 4; row <= 10; row++) {
      for (let col = 1; col <= 8; col++) {
        await page.mouse.click((col / 9) * width, (row / 11) * height);
        await page.clock.runFor(16);
        if (await card.count()) break scan;
      }
    }
    await expect(card).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#card")).toBeHidden();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.closest("#card") !== null)).toBe(
        false
      );
    }
  } finally {
    await page.context().close();
  }
});

test("phone controls outside the bar are finger-sized", async ({ browser }) => {
  const grove = await openScene(browser, "grove", { viewport: "phone" });
  try {
    await settle(grove); // the log shows with the first block
    const log = (await grove.locator("#console-toggle").boundingBox())!;
    expect(Math.min(log.width, log.height)).toBeGreaterThanOrEqual(40);
  } finally {
    await grove.context().close();
  }
  const board = await openScene(browser, "board", { viewport: "phone" });
  try {
    await settle(board);
    const find = board.getByRole("textbox", { name: "block height" });
    expect((await find.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    // the board is a list of blocks already
    await expect(board.locator("#console")).toBeHidden();
  } finally {
    await board.context().close();
  }
});
