import { describe, expect, test } from "vitest";
import { THEMES } from "../src/themes/index.js";
import { BED_EASE_S, MAX_VOICES, SoundEngine } from "../src/sound/engine.js";
import { paletteFor, PALETTES } from "../src/sound/palettes.js";
import type { Note, Voice } from "../src/sound/score.js";

// A minimal BaseAudioContext stand-in: records every node, its connections,
// param automation and source start/stop, and fires onended on demand.

type Call = [string, ...number[]];
class FakeParam {
  value = 0;
  calls: Call[] = [];
  setValueAtTime(v: number, t: number) {
    this.calls.push(["set", v, t]);
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.calls.push(["linear", v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.calls.push(["exp", v, t]);
    return this;
  }
  setTargetAtTime(v: number, t: number, tau: number) {
    this.calls.push(["target", v, t, tau]);
    return this;
  }
  cancelScheduledValues(t: number) {
    this.calls.push(["cancel", t]);
    return this;
  }
}
class FakeNode {
  out: FakeNode[] = [];
  disconnected = false;
  constructor(
    public readonly kind: string,
    ctx: FakeContext
  ) {
    ctx.nodes.push(this);
  }
  connect(dest: FakeNode | FakeParam) {
    if (dest instanceof FakeNode) this.out.push(dest);
    return dest;
  }
  disconnect() {
    this.disconnected = true;
    this.out = [];
  }
}
class FakeSource extends FakeNode {
  startAt: number | null = null;
  stopAt: number | null = null;
  onended: (() => void) | null = null;
  frequency = new FakeParam();
  detune = new FakeParam();
  type = "sine";
  buffer: unknown = null;
  loop = false;
  start(t = 0) {
    this.startAt = t;
  }
  stop(t = 0) {
    this.stopAt = t;
  }
  end() {
    this.onended?.();
  }
}
class FakeContext {
  nodes: FakeNode[] = [];
  currentTime = 10;
  sampleRate = 8000;
  destination: FakeNode;
  constructor() {
    this.destination = new FakeNode("destination", this);
  }
  createGain() {
    return Object.assign(new FakeNode("gain", this), { gain: new FakeParam() });
  }
  createOscillator() {
    return new FakeSource("osc", this);
  }
  createBufferSource() {
    return new FakeSource("buffer", this);
  }
  createBiquadFilter() {
    return Object.assign(new FakeNode("filter", this), {
      type: "lowpass",
      frequency: new FakeParam(),
      Q: new FakeParam(),
    });
  }
  createConvolver() {
    return Object.assign(new FakeNode("convolver", this), { buffer: null as unknown });
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode("compressor", this), {
      threshold: new FakeParam(),
      knee: new FakeParam(),
      ratio: new FakeParam(),
      attack: new FakeParam(),
      release: new FakeParam(),
    });
  }
  createBuffer(channels: number, length: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, getChannelData: (i: number) => data[i] };
  }
}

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
