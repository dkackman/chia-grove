import { expect, test } from "@playwright/test";
import { openScene, settle, stats } from "./harness.js";

test("clock drives frames", async ({ browser }) => {
  const page = await openScene(browser, "grove");
  const f0 = (await stats(page)).frames;
  await page.clock.runFor(1000);
  const df = (await stats(page)).frames - f0;
  expect(df).toBeGreaterThanOrEqual(50);
  expect(df).toBeLessThanOrEqual(70);
  await page.context().close();
});

test("grove renders identically twice", async ({ browser }) => {
  test.setTimeout(300_000);
  const shot = async () => {
    const t0 = Date.now();
    const page = await openScene(browser, "grove");
    await settle(page);
    const png = await page.locator("canvas").screenshot();
    console.log(`grove run: ${Date.now() - t0} ms`);
    await page.context().close();
    return png;
  };
  const a = await shot();
  const b = await shot();
  expect(Buffer.compare(a, b)).toBe(0);
});
