import { expect, test, type Page } from "@playwright/test";
import { openScene, settle, type ViewportName } from "./harness.js";

const shownTags = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".guide-tag.on")].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.dataset.tag, x, y, right: x + width, bottom: y + height };
    })
  );

// each scene once: the fewest tags it must show, and what its strip must say, if
// it has something not to be seen now (rain, in clear weather) or with no place
// in the scene (how to browse)
const SCENES: Array<[theme: string, viewport: ViewportName, least: number, strip?: string]> = [
  ["farm", "desktop", 5, "clouds and rain: fee pressure"],
  ["farm", "phone", 5, "clouds and rain: fee pressure"],
  ["grove", "desktop", 6],
  ["mine", "desktop", 5, "grey sky and rain: fee pressure"],
  ["gallery", "desktop", 3, "browse the wall"],
  ["timelord", "phone", 5, "travel through time"],
  ["board", "phone", 4],
];
for (const [theme, viewport, least, strip] of SCENES) {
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
      expect(tags.length).toBeGreaterThanOrEqual(least);
      // read in one go: a locator would wait for the panels this scene doesn't have
      const panels = await page.evaluate(() =>
        [...document.querySelectorAll("#bar, #guide-strip, #timelord-hud, #board-nav")]
          .map((el) => ({ id: el.id, box: el.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0)
          .map(({ id, box: { x, y, right, bottom } }) => ({ id, x, y, right, bottom }))
      );
      const rects = [...panels, ...tags];
      rects.forEach((a, i) => {
        for (const b of rects.slice(i + 1)) {
          const apart = a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y;
          expect(apart, `${a.id} and ${b.id}`).toBe(true);
        }
      });
      if (strip) await expect(page.locator("#guide-strip")).toContainText(strip);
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
