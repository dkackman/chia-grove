import { stat } from "node:fs/promises";
import { expect, test, type Browser } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import { openScene, settle, stats } from "./harness.js";

// ?height= in every theme: once the demo backlog (heights 6999910–6999999) has
// replayed, the linked block is marked (window.__groveStats.focusedHeight);
// a height older than the backlog gets the "isn't in this scene" message.

const IN_BACKLOG = 6999995;
// The gallery only hangs NFTs, so its link needs a backlog block that carries
// one. Rather than pin a height to today's demo data, read the seeded run's
// block log ("#6,999,997 · 12 spends · 1 nft …") and take the newest such block.
// Found once per file (the run is deterministic, so every test sees the same block).
let foundNftBlock: number | undefined;
async function nftBlock(browser: Browser): Promise<number> {
  foundNftBlock ??= await findNftBlock(browser);
  return foundNftBlock;
}

async function findNftBlock(browser: Browser): Promise<number> {
  const page = await openScene(browser, "gallery");
  try {
    await settle(page);
    const lines = (await page.locator("#console-body").innerText()).split("\n");
    const height = lines
      .map((line) => line.match(/^#([\d,]+) .*\bnft\b/)?.[1].replaceAll(",", ""))
      .find((h) => h !== undefined && Number(h) < 7_000_000);
    expect(height, "a backlog block with an NFT in the demo run").toBeDefined();
    return Number(height);
  } finally {
    await page.context().close();
  }
}
const TOO_OLD = 6000000;

for (const theme of THEMES) {
  test(`${theme.id} · ?height= marks the block`, async ({ browser }) => {
    const height = theme.id === "gallery" ? await nftBlock(browser) : IN_BACKLOG;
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
    await expect(page.locator("#status")).toContainText(
      `block ${TOO_OLD.toLocaleString("en-US")} isn't in this scene`
    );
    expect((await stats(page)).focusedHeight).toBeNull();
  } finally {
    await page.context().close();
  }
});

test("share without Web Share copies the link and saves a picture of the scene", async ({
  browser,
}) => {
  const page = await openScene(browser, "grove", {
    query: `height=${IN_BACKLOG}`,
    context: { permissions: ["clipboard-read", "clipboard-write"] },
    // desktop Chromium may expose navigator.share; take the copy + download path
    beforeLoad: (p) =>
      p.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined })),
  });
  try {
    await settle(page);
    const download = page.waitForEvent("download");
    await page.click("#bar-menu");
    await page.click("#menu-share");
    await page.clock.runFor(32); // the capture waits for the next drawn frame
    const file = await download;
    expect(file.suggestedFilename()).toBe(`chia-grove-${IN_BACKLOG}.png`);
    const { size } = await stat(await file.path());
    expect(size).toBeGreaterThan(50_000); // a real render, not a blank canvas
    await expect(page.locator("#status")).toContainText("link copied · picture saved");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      `height=${IN_BACKLOG}`
    );
  } finally {
    await page.context().close();
  }
});

test("a detail card's 'link to block' marks that block and puts it in the URL", async ({
  browser,
}) => {
  const page = await openScene(browser, "grove");
  try {
    await settle(page);
    const { width, height } = page.viewportSize()!;
    const link = page.locator("#card.visible a.block-link");
    // click across the meadow until a spend's card opens
    scan: for (let row = 3; row <= 9; row++) {
      for (let col = 1; col <= 9; col++) {
        await page.mouse.click((col / 10) * width, (row / 10) * height);
        await page.clock.runFor(16);
        if (await link.count()) break scan;
      }
    }
    const text = await link.textContent();
    const linked = Number(text?.match(/[\d,]+/)?.[0].replaceAll(",", ""));
    expect(linked).toBeGreaterThan(0);
    await link.click();
    await page.clock.runFor(32);
    expect((await stats(page)).focusedHeight).toBe(linked);
    expect(new URL(page.url()).searchParams.get("height")).toBe(String(linked));
  } finally {
    await page.context().close();
  }
});

test("the board still opens old ?block= links", async ({ browser }) => {
  const page = await openScene(browser, "board", { query: `block=${IN_BACKLOG}` });
  try {
    await settle(page);
    expect((await stats(page)).focusedHeight).toBe(IN_BACKLOG);
  } finally {
    await page.context().close();
  }
});

test("gallery · a tap on the linked close-up steps back out, like any zoom", async ({
  browser,
}) => {
  // the zoom's fly-in is rendered frame by frame; CI's software WebGL is slow
  test.slow();
  const height = await nftBlock(browser);
  const page = await openScene(browser, "gallery", { query: `height=${height}` });
  try {
    await settle(page);
    const placard = page.locator(".gallery-label");
    await expect(placard).toBeVisible();
    await page.clock.runFor(2500); // let the zoom finish flying in (it starts at caught-up)
    const { width, height: h } = page.viewportSize()!;
    // find a point on the zoomed piece (the hover cursor says so): its framing
    // depends on the piece's shape, so it isn't always under the centre
    const cursor = () => page.evaluate(() => document.querySelector("canvas")!.style.cursor);
    let onPiece = false;
    search: for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      for (const fx of [0.5, 0.4, 0.6]) {
        await page.mouse.move(width * fx, h * fy);
        await page.clock.runFor(16);
        if ((await cursor()) === "pointer") {
          onPiece = true;
          break search;
        }
      }
    }
    expect(onPiece, "the press lands on the zoomed piece itself").toBe(true);
    // a real tap spans frames: the scene updates between press and release
    await page.mouse.down();
    await page.clock.runFor(16);
    await page.mouse.up();
    await page.clock.runFor(16);
    await expect(placard).toBeHidden();
    expect((await stats(page)).focusedHeight).toBeNull();
  } finally {
    await page.context().close();
  }
});
