import { expect, test } from "vitest";
import { BOARD, KIND_INK, inkTint } from "../src/themes/board/palette.js";

test("BOARD palette has the colors the scene needs", () => {
  for (const key of ["backdrop", "housing", "flapFace", "flapText", "live"] as const) {
    expect(typeof BOARD[key]).toBe("number");
  }
});

test("inkTint turns the amber ink into the requested colour", () => {
  const amber = [0xf2, 0xbc, 0x1c].map((v) => v / 255);
  for (const hex of Object.values(KIND_INK)) {
    const tinted = inkTint(hex).map((t, i) => Math.round(t * amber[i] * 255));
    expect((tinted[0] << 16) | (tinted[1] << 8) | tinted[2]).toBe(hex);
  }
  expect(inkTint(BOARD.flapText)).toEqual([1, 1, 1]);
});

test("each spend kind has its own TYPE ink", () => {
  expect(new Set(Object.values(KIND_INK)).size).toBe(4);
});
