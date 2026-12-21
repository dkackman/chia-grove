/* global process, Buffer, console, document, Image, URL */
// Rebuilds the scene picker's pictures (web/public/scenes/*.webp) from the
// demo. Needs a running dev server: node web/scripts/scene-pictures.mjs [url]
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:5173";
const out = fileURLToPath(new URL("../public/scenes/", import.meta.url));
const scenes = ["grove", "farm", "gallery", "mine", "board", "timelord"];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const id of scenes) {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  await page.goto(`${base}/?theme=${id}&demo=1&hour=15&weather=0`);
  await page.waitForTimeout(12_000);
  await page.addStyleTag({ content: "body > :not(canvas) { display: none !important }" });
  const png = (await page.screenshot()).toString("base64");
  const webp = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = 300;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/webp", 0.8).split(",")[1];
  }, png);
  writeFileSync(`${out}${id}.webp`, Buffer.from(webp, "base64"));
  console.log(id, Math.round((webp.length * 0.75) / 1024), "KB");
  await page.close();
}
await browser.close();
