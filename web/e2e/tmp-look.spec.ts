import { test } from "@playwright/test";
import { openScene, settle } from "./harness.js";
test("look", async ({ browser }) => {
  const theme = process.env.LOOK_THEME ?? "grove";
  const page = await openScene(browser, theme, { query: `height=${process.env.LOOK_HEIGHT ?? 6999995}` });
  await settle(page);
  await page.screenshot({ path: `/private/tmp/claude-501/s/576768190788/scratchpad/look-${theme}.png` });
  await page.context().close();
});
