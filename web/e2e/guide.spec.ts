import { expect, test, type Page } from "@playwright/test";
import { openScene, settle, type ViewportName } from "./harness.js";

const shownTags = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".guide-tag.on")].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.dataset.tag, x, y, right: x + width, bottom: y + height };
    })
  );

// each scene once, with something its strip must say: a thing not to be seen now
// (rain, in clear weather) or that has no place in the scene (how to browse)
const SCENES: Array<[theme: string, viewport: ViewportName, strip: string]> = [
  ["farm", "desktop", "clouds and rain: fee pressure"],
  ["farm", "phone", "clouds and rain: fee pressure"],
  ["grove", "desktop", ""],
  ["mine", "desktop", "grey sky and rain: fee pressure"],
  ["gallery", "desktop", "browse the wall"],
  ["timelord", "phone", "travel through time"],
  ["board", "phone", ""],
];
for (const [theme, viewport, strip] of SCENES) {
  test(`${theme} · ? puts tags on the scene, none overlapping · ${viewport}`, async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const page = await openScene(browser, theme, { viewport, query: "hour=12" });
    try {
      await settle(page);
      expect(await shownTags(page)).toEqual([]);
      await page.click("#bar-guide");
      await page.clock.runFor(100);
      const tags = await shownTags(page);
      expect(tags.length).toBeGreaterThanOrEqual(theme === "gallery" ? 3 : 4);
      const rects = [...tags];
      for (const id of ["bar", "guide-strip", "timelord-hud", "board-nav"]) {
        const box = await page.locator(`#${id}`).boundingBox();
        if (box)
          rects.push({
            id,
            x: box.x,
            y: box.y,
            right: box.x + box.width,
            bottom: box.y + box.height,
          });
      }
      rects.forEach((a, i) => {
        for (const b of rects.slice(i + 1)) {
          const apart = a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y;
          expect(apart, `${a.id} and ${b.id}`).toBe(true);
        }
      });
      await expect(page.locator("#guide-strip")).toContainText(strip);
      await page.keyboard.press("?");
      await page.clock.runFor(50);
      expect(await shownTags(page)).toEqual([]);
      await expect(page.locator("#guide-strip")).toBeHidden();
    } finally {
      await page.context().close();
    }
  });
}

test("farm · a first visit gets a short tour, once", async ({ browser }) => {
  test.setTimeout(240_000);
  // openScene loads twice, and a tour is marked seen as it starts: forget the first
  const page = await openScene(browser, "farm", {
    tour: true,
    beforeLoad: (p) =>
      p.addInitScript(() => {
        if (sessionStorage.getItem("keep") === null) localStorage.removeItem("grove.guide.seen");
      }),
  });
  try {
    // a scroll before the first tag shows only puts the tour off
    await page.clock.runFor(700);
    await page.mouse.move(640, 500);
    await page.mouse.wheel(0, 40);
    expect(await page.evaluate(() => localStorage.getItem("grove.guide.seen"))).toBeNull();
    await page.clock.runFor(2500);
    expect((await shownTags(page)).length).toBeGreaterThanOrEqual(2);
    expect((await shownTags(page)).length).toBeLessThanOrEqual(3);
    await page.keyboard.press("Shift");
    await page.clock.runFor(50);
    expect(await shownTags(page)).toEqual([]);
    await expect(page.locator("#bar-nudge")).toHaveText("5 more scenes");

    await page.evaluate(() => sessionStorage.setItem("keep", "1"));
    await page.reload();
    await page.clock.runFor(2500);
    expect(await shownTags(page)).toEqual([]);
  } finally {
    await page.context().close();
  }
});
