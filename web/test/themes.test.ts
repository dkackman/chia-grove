import { expect, test } from "vitest";
import { resolveTheme, THEMES, withThemeParam } from "../src/themes/index.js";

test("unknown or missing theme falls back to grove", () => {
  expect(resolveTheme("", null).id).toBe("grove");
  expect(resolveTheme("?theme=bogus", null).id).toBe("grove");
  expect(resolveTheme("", "bogus").id).toBe("grove");
});

test("url param wins over stored value", () => {
  expect(resolveTheme("?theme=grove", "other").id).toBe("grove");
});

test("every theme has an id, label, and a guide", async () => {
  expect(THEMES.length).toBeGreaterThanOrEqual(1);
  for (const entry of THEMES) {
    expect(entry.id).toBeTruthy();
    expect(entry.label).toBeTruthy();
    const theme = await entry.load();
    // the registry's metadata must agree with the scene module it loads
    expect(theme.id).toBe(entry.id);
    expect(theme.label).toBe(entry.label);
    expect(theme.guide.length).toBeGreaterThanOrEqual(5);
    expect(new Set(theme.guide.map((tag) => tag.id)).size).toBe(theme.guide.length);
  }
});

test("theme ids are unique", () => {
  expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
});

test("farm theme is registered and resolvable", () => {
  expect(THEMES.map((t) => t.id)).toContain("farm");
  expect(resolveTheme("?theme=farm", null).id).toBe("farm");
  expect(resolveTheme("", "farm").id).toBe("farm");
});

test("gallery theme is registered and resolvable", () => {
  expect(THEMES.map((t) => t.id)).toContain("gallery");
  expect(resolveTheme("?theme=gallery", null).id).toBe("gallery");
  expect(resolveTheme("", "gallery").id).toBe("gallery");
});

test("mine theme is registered and resolvable", () => {
  expect(THEMES.map((t) => t.id)).toContain("mine");
  expect(resolveTheme("?theme=mine", null).id).toBe("mine");
  expect(resolveTheme("", "mine").id).toBe("mine");
});

test("board theme is registered and resolvable", () => {
  expect(THEMES.map((t) => t.id)).toContain("board");
  expect(resolveTheme("?theme=board", null).id).toBe("board");
  expect(resolveTheme("", "board").id).toBe("board");
  expect(THEMES.find((t) => t.id === "board")!.label).toBe("The Big Board");
});

test("timelord theme is registered and resolvable", () => {
  expect(THEMES.map((t) => t.id)).toContain("timelord");
  expect(resolveTheme("?theme=timelord", null).id).toBe("timelord");
  expect(resolveTheme("", "timelord").id).toBe("timelord");
});

test("withThemeParam pins the scene in the URL, other params kept", () => {
  const href = withThemeParam("https://chia-grove.com/?height=5", "farm");
  const url = new URL(href);
  expect(url.searchParams.get("theme")).toBe("farm");
  expect(url.searchParams.get("height")).toBe("5");
});
