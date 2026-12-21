import { describe, expect, test } from "vitest";
import { MAX_VOICES, SoundEngine } from "../src/sound/engine.js";
import type { Trigger } from "../src/sound/scenes.js";
import { FakeContext, type FakeNode, type FakeParam, FakeSource } from "./fake-audio.js";

const buffer = {} as AudioBuffer;
const call = (at: number): Trigger => ({ clip: "c", at, gain: 0.5, rate: 1, pan: 0 });
const engine = (opts?: { compressor?: boolean }) => {
  const ctx = new FakeContext();
  const e = new SoundEngine(ctx as unknown as BaseAudioContext, { reverbS: 1, wet: 0.3 }, opts);
  return { ctx, e };
};
const sources = (ctx: FakeContext) =>
  ctx.nodes.filter((n): n is FakeSource => n instanceof FakeSource);

describe("SoundEngine", () => {
  test("a clip starts when its trigger says, never in the past", () => {
    const { ctx, e } = engine();
    e.playClip(buffer, call(10.5));
    e.playClip(buffer, call(3));
    expect(sources(ctx).map((s) => s.startAt)).toEqual([10.5, 10]);
    expect(e.voices).toBe(2);
  });

  test("a voice cut by the cap fades out rather than stopping dead", () => {
    const { ctx, e } = engine();
    const before = ctx.nodes.length;
    e.playClip(buffer, call(10));
    const env = ctx.nodes
      .slice(before)
      .filter((n) => n.kind === "gain")
      .at(-1) as FakeNode & { gain: FakeParam };
    for (let i = 0; i < MAX_VOICES; i++) e.playClip(buffer, call(10));
    expect(sources(ctx)[0].stopAt).toBeGreaterThan(ctx.currentTime);
    expect(env.gain.calls.at(-1)?.slice(0, 2)).toEqual(["target", 0]);
  });

  test("a finished voice disconnects and frees its slot", () => {
    const { ctx, e } = engine();
    const before = ctx.nodes.length;
    e.playClip(buffer, call(10));
    const created = ctx.nodes.slice(before);
    for (const s of sources(ctx)) s.end();
    expect(e.voices).toBe(0);
    expect(created.every((n) => n.disconnected)).toBe(true);
  });

  test("a flood never holds more than MAX_VOICES", () => {
    const { e } = engine();
    for (let i = 0; i < 40; i++) e.playClip(buffer, call(10 + i * 0.01));
    expect(e.voices).toBe(MAX_VOICES);
  });

  test("a bed loops once however often it is named, and eases to its gain", () => {
    const { ctx, e } = engine();
    const buffers = new Map([["bed", buffer]]);
    e.setLoops(new Map([["bed", 0.4]]), buffers);
    e.setLoops(new Map([["bed", 0.2]]), buffers);
    expect(sources(ctx)).toHaveLength(1);
    expect(sources(ctx)[0].loop).toBe(true);
    const { gain } = sources(ctx)[0].out[0] as FakeNode & { gain: FakeParam };
    const targets = gain.calls.filter((c) => c[0] === "target").map((c) => c[1]);
    expect(targets).toHaveLength(2);
    expect(targets[1] / targets[0]).toBeCloseTo(0.5);
  });

  test("the compressor is optional (the level check measures without it)", () => {
    const has = (ctx: FakeContext) => ctx.nodes.some((n) => n.kind === "compressor");
    expect(has(engine().ctx)).toBe(true);
    expect(has(engine({ compressor: false }).ctx)).toBe(false);
  });

  test("dispose stops the beds and disconnects everything", () => {
    const { ctx, e } = engine();
    e.setLoops(new Map([["bed", 0.4]]), new Map([["bed", buffer]]));
    e.dispose();
    expect(sources(ctx).every((s) => s.stopAt !== null)).toBe(true);
    const kept = ctx.nodes.filter((n) => n.kind !== "destination");
    expect(kept.every((n) => n.disconnected)).toBe(true);
  });
});
