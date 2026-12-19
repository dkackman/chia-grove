import { expect, test, type Page } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import { openScene, settle, stats } from "./harness.js";

// Automated stand-ins for two of the manual device checks: a phone-sized touch
// screen can open a spend's detail card by tapping, and every theme renders
// with the OS reduced-motion preference on. Real-device frame rate and
// live-data checks stay manual (docs/superpowers/specs/2026-12-19-improvement-roadmap.md).

// Gallery has its own pointer input (selfManagedInput): a tap focuses a piece
// and shows its wall placard rather than the shared #card.
const OWN_INPUT = new Set(["gallery"]);

const cardVisible = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.getElementById("card")?.classList.contains("visible") ?? false);

for (const theme of THEMES) {
  test(`${theme.id} · tap opens the detail card`, async ({ browser }) => {
    test.skip(OWN_INPUT.has(theme.id), "own pointer input; a tap shows a placard, not #card");
    const page = await openScene(browser, theme.id, { viewport: "phone" });
    try {
      await settle(page);
      const { width, height } = page.viewportSize()!;
      let opened = false;
      // a 6 × 10 grid over the canvas, scanned until one tap lands on a spend
      scan: for (let row = 1; row <= 10; row++) {
        for (let col = 1; col <= 6; col++) {
          await page.touchscreen.tap((col / 7) * width, (row / 11) * height);
          // the picker opens the card in its click handler; one frame is enough,
          // and each simulated frame of farm costs seconds in CI's software renderer
          await page.clock.runFor(16);
          if (await cardVisible(page)) {
            opened = true;
            break scan;
          }
        }
      }
      expect(opened, "no tap on a 6×10 grid opened the detail card").toBe(true);
    } finally {
      await page.context().close();
    }
  });

  test(`${theme.id} · renders with reduced motion`, async ({ browser }) => {
    const errors: string[] = [];
    const page = await openScene(browser, theme.id, {
      context: { reducedMotion: "reduce" },
      // attached before the first load, so errors while the scene builds count too
      beforeLoad: (p) => {
        p.on("pageerror", (e) => errors.push(e.message));
        p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      },
    });
    try {
      await settle(page);
      expect((await stats(page)).frames).toBeGreaterThan(0);
      const png = (await page.locator("canvas").screenshot()).toString("base64");
      // decode in the page (no image library needed) and count distinct colours on a coarse grid
      const colours = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const seen = new Set<number>();
        for (let y = 0; y < c.height; y += 16)
          for (let x = 0; x < c.width; x += 16) {
            const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
            seen.add((r << 16) | (g << 8) | b);
          }
        return seen.size;
      }, png);
      expect(colours, "canvas looks blank").toBeGreaterThan(20);
      expect(errors).toEqual([]);
    } finally {
      await page.context().close();
    }
  });
}
