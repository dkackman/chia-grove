import { expect, test, vi } from "vitest";
import { afterNextDraw, flushAfterDraw } from "../src/themes/shared/after-draw.js";
import { shareFileName, shareScene } from "../src/ui/share.js";

const png = () => new Blob(["x"], { type: "image/png" });
const base = { url: "https://chia-grove.com/?theme=farm&height=5", title: "chia grove · farm" };

test("afterNextDraw runs once, on the next drawn frame only", () => {
  const fn = vi.fn();
  afterNextDraw(fn);
  expect(fn).not.toHaveBeenCalled(); // a frame the limiter skipped never flushes
  flushAfterDraw();
  expect(fn).toHaveBeenCalledTimes(1);
  flushAfterDraw();
  expect(fn).toHaveBeenCalledTimes(1);
});

test("file name names the theme and the block (or live)", () => {
  expect(shareFileName("farm", 6999995)).toBe("chia-farm-6999995.png");
  expect(shareFileName("grove", null)).toBe("chia-grove-live.png");
});

test("Web Share with a file when the browser can share files", async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  const nav = { canShare: () => true, share, clipboard: { writeText: vi.fn() } };
  const result = await shareScene({
    ...base,
    fileName: "f.png",
    capture: async () => png(),
    nav,
    download: vi.fn(),
  });
  expect(result).toBe("shared");
  const data = share.mock.calls[0][0] as ShareData;
  expect(data.url).toBe(base.url);
  expect(data.files).toHaveLength(1);
  expect(data.files![0].type).toBe("image/png");
});

test("a share the viewer cancels does not fall back", async () => {
  const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
  const nav = {
    canShare: () => true,
    share: vi.fn().mockRejectedValue(abort),
    clipboard: { writeText: vi.fn() },
  };
  const download = vi.fn();
  expect(
    await shareScene({ ...base, fileName: "f.png", capture: async () => png(), nav, download })
  ).toBe("cancelled");
  expect(nav.clipboard.writeText).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

test("no Web Share: copy the link and download the picture", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const download = vi.fn();
  const result = await shareScene({
    ...base,
    fileName: "f.png",
    capture: async () => png(),
    nav: { clipboard: { writeText } },
    download,
  });
  expect(result).toBe("copied+downloaded");
  expect(writeText).toHaveBeenCalledWith(base.url);
  expect(download).toHaveBeenCalledWith(expect.any(Blob), "f.png");
});

test("clipboard refused: download only", async () => {
  const download = vi.fn();
  const nav = { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } };
  expect(
    await shareScene({ ...base, fileName: "f.png", capture: async () => png(), nav, download })
  ).toBe("downloaded");
  expect(download).toHaveBeenCalledTimes(1);
});

test("no picture: share or copy the link alone", async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  const nav = { canShare: () => true, share, clipboard: { writeText: vi.fn() } };
  expect(
    await shareScene({
      ...base,
      fileName: "f.png",
      capture: async () => null,
      nav,
      download: vi.fn(),
    })
  ).toBe("shared");
  expect((share.mock.calls[0][0] as ShareData).files).toBeUndefined();
  const writeText = vi.fn().mockResolvedValue(undefined);
  const download = vi.fn();
  expect(
    await shareScene({
      ...base,
      fileName: "f.png",
      capture: async () => null,
      nav: { clipboard: { writeText } },
      download,
    })
  ).toBe("copied");
  expect(download).not.toHaveBeenCalled();
});
