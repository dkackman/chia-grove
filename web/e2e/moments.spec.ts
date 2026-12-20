import { expect, test, type Page } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import { openScene, stats } from "./harness.js";

// `?moment=whale` makes the demo's first live block (at 1 s) carry a whale
// moment. Every theme should caption it and start its camera beat; the beat's
// kind is published in __groveStats.beat (set while parked, too, so timelord's
// held block doesn't need extra simulated time). Simulated frames are costly in
// CI's software renderer, so the clock runs only as far as the block.

const caption = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const el = document.getElementById("moment");
    return el && !el.hidden ? el.textContent : null;
  });

for (const theme of THEMES) {
  test(`${theme.id} · a live moment captions and plays its beat`, async ({ browser }) => {
    const errors: string[] = [];
    const page = await openScene(browser, theme.id, {
      query: "moment=whale",
      beforeLoad: (p) => {
        p.on("pageerror", (e) => errors.push(e.message));
        p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      },
    });
    try {
      await page.clock.runFor(1500);
      expect(await caption(page)).toBe("whale · 25,000 XCH moved");
      expect((await stats(page)).beat).toBe("whale");
      expect(errors).toEqual([]);
    } finally {
      await page.context().close();
    }
  });
}

test("grove · a key press during the beat hands the camera back", async ({ browser }) => {
  const page = await openScene(browser, "grove", { query: "moment=whale" });
  try {
    await page.clock.runFor(1500);
    expect((await stats(page)).beat).toBe("whale");
    await page.keyboard.press("Shift");
    await page.clock.runFor(800);
    expect((await stats(page)).beat).toBeNull();
    // the caption stays: it reports the moment, it isn't the camera
    expect(await caption(page)).toBe("whale · 25,000 XCH moved");
  } finally {
    await page.context().close();
  }
});
