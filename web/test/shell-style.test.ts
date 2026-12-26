import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { THEMES } from "../src/themes/index.js";

const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");

type Rgb = [number, number, number];
const hex = (value: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb;
const luminance = (rgb: Rgb): number => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (top: Rgb, alpha: number, under: Rgb): Rgb =>
  top.map((v, i) => v * alpha + under[i] * (1 - alpha)) as Rgb;

const rgba = (name: string): { rgb: Rgb; alpha: number } => {
  const m = css.match(new RegExp(`--${name}: rgba\\((\\d+), (\\d+), (\\d+), ([\\d.]+)\\)`));
  if (!m) throw new Error(`no --${name}`);
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: Number(m[4]) };
};
const accentOf = (id: string): string | undefined =>
  css.match(new RegExp(`\\[data-scene="${id}"\\] \\{\\s*--accent: (#[0-9a-f]{6});`))?.[1];

// the plate over pure white is the worst a bright scene can do to it
const plate = rgba("plate");
const worst = over(plate.rgb, plate.alpha, [255, 255, 255]);

test("shell text reads on its plate, even over a white sky", () => {
  const dim = rgba("ink-dim");
  expect(contrast(over(dim.rgb, dim.alpha, worst), worst)).toBeGreaterThanOrEqual(4.5);
});

test.each(THEMES.map((t) => t.id))("%s has its own accent, readable on the plate", (id) => {
  const accent = accentOf(id);
  expect(accent).toBeDefined();
  expect(contrast(hex(accent!), worst)).toBeGreaterThanOrEqual(4.5);
  expect(THEMES.filter((t) => accentOf(t.id) === accent)).toHaveLength(1);
});
