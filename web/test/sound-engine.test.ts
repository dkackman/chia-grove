import { describe, expect, test } from "vitest";
import { THEMES } from "../src/themes/index.js";
import { BED_EASE_S, MAX_VOICES, SoundEngine } from "../src/sound/engine.js";
import { paletteFor, PALETTES } from "../src/sound/palettes.js";
import type { Note, Voice } from "../src/sound/score.js";
import { FakeContext, FakeNode, type FakeParam, FakeSource } from "./fake-audio.js";

const VOICES: Voice[] = ["bell", "pluck", "blip", "click", "glass", "felt"];
const note = (voice: Voice): Note => ({ voice, freq: 440, level: 0.5, length: 1 });
const engine = (opts?: { compressor?: boolean }) => {
  const ctx = new FakeContext();
  const e = new SoundEngine(ctx as unknown as BaseAudioContext, PALETTES.grove, opts);
  return { ctx, e };
};
/** Sources created after construction (the bed's own run forever). */
const voiceSources = (ctx: FakeContext, from: number) =>
  ctx.nodes.slice(from).filter((n): n is FakeSource => n instanceof FakeSource);

describe("SoundEngine", () => {
  test.each(VOICES)("%s starts at now + offset and stops after its release", (voice) => {
    const { ctx, e } = engine();
    const before = ctx.nodes.length;
    e.play(note(voice), 0.5);
    const sources = voiceSources(ctx, before);
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) {
      expect(s.startAt).toBeCloseTo(10.5);
      expect(s.stopAt).toBeGreaterThan(10.5);
    }
    expect(e.voices).toBe(1);
  });

  test("a voice rings out before it stops (no tick at the end)", () => {
    const { ctx, e } = engine();
    const before = ctx.nodes.length;
    e.play({ voice: "bell", freq: 440, level: 0.5, length: 2 }, 0);
    for (const s of voiceSources(ctx, before))
      expect(s.stopAt! - s.startAt!).toBeGreaterThanOrEqual(3);
  });

  test("a voice cut by the cap fades out rather than stopping dead", () => {
    const { ctx, e } = engine();
    const before = ctx.nodes.length;
    e.play(note("bell"), 0);
    const first = voiceSources(ctx, before);
    const env = ctx.nodes
      .slice(before)
      .filter((n) => n.kind === "gain")
      .at(-1) as unknown as { gain: FakeParam };
    for (let i = 0; i < MAX_VOICES; i++) e.play(note("pluck"), 0);
    for (const s of first) expect(s.stopAt).toBeGreaterThan(ctx.currentTime);
    expect(env.gain.calls.at(-1)?.[0]).toBe("target");
    expect(env.gain.calls.at(-1)?.[1]).toBe(0);
  });

  test("a finished voice disconnects and frees its slot", () => {
    const { ctx, e } = engine();
    const before = ctx.nodes.length;
    e.play(note("bell"), 0);
    const created = ctx.nodes.slice(before);
    for (const s of voiceSources(ctx, before)) s.end();
    expect(e.voices).toBe(0);
    expect(created.every((n) => n.disconnected)).toBe(true);
  });

  test("a flood never holds more than MAX_VOICES", () => {
    const { e } = engine();
    for (let i = 0; i < 40; i++) e.play(note("pluck"), i * 0.01);
    expect(e.voices).toBe(MAX_VOICES);
  });

  test("the bed eases with the BED_EASE_S time constant", () => {
    const { ctx, e } = engine();
    const gains = ctx.nodes.filter((n) => n.kind === "gain") as Array<
      FakeNode & { gain: FakeParam }
    >;
    e.setBed({ pad: 0.2, noise: 0.3 });
    const eased = gains.flatMap((g) => g.gain.calls).filter((c) => c[0] === "target");
    expect(eased.length).toBeGreaterThanOrEqual(2);
    expect(eased.every((c) => c[3] === BED_EASE_S)).toBe(true);
  });

  test("the compressor is optional (the level check measures without it)", () => {
    expect(engine().ctx.nodes.some((n) => n.kind === "compressor")).toBe(true);
    expect(engine({ compressor: false }).ctx.nodes.some((n) => n.kind === "compressor")).toBe(
      false
    );
  });

  test("dispose stops the bed and disconnects everything", () => {
    const { ctx, e } = engine();
    e.dispose();
    const sources = ctx.nodes.filter((n): n is FakeSource => n instanceof FakeSource);
    expect(sources.every((s) => s.stopAt !== null)).toBe(true);
    expect(ctx.nodes.filter((n) => n.kind !== "destination").every((n) => n.disconnected)).toBe(
      true
    );
  });
});

test("every theme has its own palette; an unknown id falls back to grove", () => {
  for (const theme of THEMES) expect(PALETTES[theme.id], theme.id).toBeDefined();
  expect(new Set(THEMES.map((t) => PALETTES[t.id])).size).toBe(THEMES.length);
  expect(paletteFor("nope")).toBe(PALETTES.grove);
});
