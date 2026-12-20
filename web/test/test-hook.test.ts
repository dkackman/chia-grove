import { beforeEach, expect, test } from "vitest";
import {
  drawFrame,
  noteLoadEnd,
  noteBeat,
  noteFocus,
  noteLoadStart,
  pendingLoads,
  publishStats,
  readStats,
} from "../src/themes/shared/test-hook.js";

type FakeInfo = {
  autoReset: boolean;
  render: { calls: number; triangles: number };
  memory: { geometries: number; textures: number };
  reset(): void;
};

const fakeRenderer = (calls: number, triangles: number) => {
  const info: FakeInfo = {
    autoReset: true,
    render: { calls, triangles },
    memory: { geometries: 12, textures: 4 },
    reset() {
      this.render.calls = 0;
      this.render.triangles = 0;
    },
  };
  return { info } as unknown as Parameters<typeof publishStats>[0] & { info: FakeInfo };
};

beforeEach(() => {
  (globalThis as { window?: unknown }).window = globalThis;
  delete (globalThis as { __groveStats?: unknown }).__groveStats;
});

test("publishStats increments frames and copies render counts", () => {
  const r = fakeRenderer(7, 900);
  const base = pendingLoads();
  publishStats(r);
  const first = readStats()!.frames;
  publishStats(r);
  expect(readStats()).toEqual({
    frames: first + 1,
    calls: 7,
    triangles: 900,
    geometries: 12,
    textures: 4,
    pendingLoads: base,
    focusedHeight: null,
    beat: null,
  });
});

test("noteBeat is published with the next frame's stats", () => {
  noteBeat("whale");
  publishStats(fakeRenderer(1, 1));
  expect(readStats()!.beat).toBe("whale");
  noteBeat(null);
  publishStats(fakeRenderer(1, 1));
  expect(readStats()!.beat).toBeNull();
});

test("noteFocus is published with the next frame's stats", () => {
  noteFocus(6999995);
  publishStats(fakeRenderer(1, 1));
  expect(readStats()!.focusedHeight).toBe(6999995);
  noteFocus(null);
  publishStats(fakeRenderer(1, 1));
  expect(readStats()!.focusedHeight).toBeNull();
});

test("pendingLoads tracks start/end and never goes negative", () => {
  while (pendingLoads() > 0) noteLoadEnd();
  noteLoadStart();
  noteLoadStart();
  noteLoadEnd();
  expect(pendingLoads()).toBe(1);
  noteLoadEnd();
  noteLoadEnd();
  expect(pendingLoads()).toBe(0);
});

test("drawFrame counts every pass of a multi-pass frame, not just the last", () => {
  const r = fakeRenderer(0, 0);
  r.info.autoReset = false;
  r.info.render.calls = 99; // leftovers from the previous frame
  drawFrame(r, () => {
    // e.g. scene pass + bloom + output pass through an EffectComposer
    r.info.render.calls += 3;
    r.info.render.triangles += 500;
    r.info.render.calls += 2;
    r.info.render.triangles += 4;
  });
  expect(readStats()).toMatchObject({ calls: 5, triangles: 504 });
});
