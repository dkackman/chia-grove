/// <reference types="node" />
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { nextPanel } from "../src/ui/scene-bar.js";
import { stepTheme, THEMES } from "../src/themes/index.js";

test("stepping through the scenes wraps at both ends", () => {
  expect(stepTheme("grove", 1)).toBe("farm");
  expect(stepTheme("grove", -1)).toBe("timelord");
  expect(stepTheme("timelord", 1)).toBe("grove");
});

test("one panel at a time: pressing the open one closes it, another swaps", () => {
  expect(nextPanel(null, "picker")).toBe("picker");
  expect(nextPanel("picker", "picker")).toBeNull();
  expect(nextPanel("picker", "menu")).toBe("menu");
  expect(nextPanel("menu", "guide")).toBe("guide");
});

test("every scene has a blurb and a picture for the picker", () => {
  for (const theme of THEMES) {
    expect(theme.blurb.length).toBeGreaterThan(10);
    const file = fileURLToPath(new URL(`../public/scenes/${theme.id}.webp`, import.meta.url));
    expect(existsSync(file), theme.id).toBe(true);
  }
});
