import { expect, test } from "vitest";
import { blockLink } from "../src/ui/links.js";

test("blockLink points at ?height=N on the current page, other params kept", () => {
  const link = blockLink(6999995, "https://chia-grove.com/?theme=farm&height=1");
  expect(link.label).toBe("link to block 6,999,995");
  const url = new URL(link.href);
  expect(url.searchParams.get("height")).toBe("6999995");
  expect(url.searchParams.get("theme")).toBe("farm");
});
