/* global process, document, Image, URL */
// Rebuilds the link-preview picture (web/public/share.jpg, 1200×630): one slice
// of each scene, side by side, from the demo. Needs a running dev server:
// node web/scripts/share-picture.mjs [url]
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:5173";
const out = fileURLToPath(new URL("../public/share.jpg", import.meta.url));
// scene, and where the slice's centre falls across the 1200px-wide view (clear of
// the price signs: the demo's price is made up)
const slices = [
  ["grove", 0.42],
  ["farm", 0.41],
  ["gallery", 0.72],
  ["mine", 0.5],
  ["board", 0.25],
  ["timelord", 0.72],
];

const browser = await chromium.launch();
const shoot = async (id) => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(`${base}/?theme=${id}&demo=1&hour=15&weather=0`);
  await page.waitForTimeout(12_000);
  await page.addStyleTag({ content: "body > :not(canvas) { display: none !important }" });
  const png = (await page.screenshot()).toString("base64");
  await page.close();
  return png;
};
const shots = [];
// three at a time: software-rendered pages starve each other
for (let i = 0; i < slices.length; i += 3) {
  const batch = slices.slice(i, i + 3);
  shots.push(...(await Promise.all(batch.map(async ([id, at]) => ({ at, png: await shoot(id) })))));
}

const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.evaluate(async (shots) => {
  document.body.style.margin = "0";
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 630;
  c.style.display = "block";
  document.body.append(c);
  const ctx = c.getContext("2d");
  const w = c.width / shots.length;
  for (const [i, { at, png }] of shots.entries()) {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const x = Math.min(Math.max(at * c.width - w / 2, 0), c.width - w);
    ctx.drawImage(img, x, 0, w, c.height, i * w, 0, w, c.height);
  }
}, shots);
await page.screenshot({ path: out, type: "jpeg", quality: 86 });
await browser.close();
