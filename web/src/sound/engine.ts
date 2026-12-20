import type { Palette } from "./palettes.js";
import type { Note, Voice } from "./score.js";
import type { Trigger } from "./nature.js";

/**
 * Plays score notes and the bed on any BaseAudioContext — the page's live
 * AudioContext, or an OfflineAudioContext for the level check. Every time is
 * `ctx.currentTime`-relative: no timers, no wall clock.
 *
 * voices → bus ─┬─────────────→ master → [compressor] → destination
 *               └→ reverb → wet ┘
 */

export const MAX_VOICES = 32;
/** Time constant of the bed's response to the weather, seconds. */
export const BED_EASE_S = 8;
export const FADE_OUT_S = 0.3;
/** Master level when on. */
const MASTER = 0.7;
/** A voice's peak gain at level 1. */
const VOICE_GAIN = 0.32;
/** The bed's gain at level 1. */
const BED_GAIN = 0.5;
/** A recorded clip's gain at trigger gain 1 (clips are normalized to -20 LUFS). */
const CLIP_GAIN = 1.1;
/** A looping bed's gain at bed gain 1. */
const LOOP_GAIN = 1.1;
/** Time constant of a looping bed's gain changes (day↔night, rain), seconds. */
const LOOP_EASE_S = 3;

interface ActiveVoice {
  sources: AudioScheduledSourceNode[];
  /** Every node; the envelope gain is last. */
  nodes: AudioNode[];
}

/** A note rings this many times its length before it stops: its envelope
 *  (τ = length/4) is then 52 dB down, so the stop makes no tick. */
const RING_OUT = 1.5;
/** A voice cut by the cap fades over this long instead of stopping dead. */
const CUT_FADE_S = 0.02;

export class SoundEngine {
  private readonly master: GainNode;
  private readonly bus: GainNode;
  private readonly nodes: AudioNode[] = [];
  private readonly bedSources: AudioScheduledSourceNode[] = [];
  private readonly padGain: GainNode;
  private readonly noiseGain: GainNode;
  private readonly noiseBuffer: AudioBuffer;
  private active: ActiveVoice[] = [];
  private readonly loops = new Map<string, GainNode>();

  constructor(
    private readonly ctx: BaseAudioContext,
    palette: Palette,
    opts: { compressor?: boolean } = {}
  ) {
    const now = ctx.currentTime;
    this.master = this.keep(ctx.createGain());
    this.master.gain.setValueAtTime(0, now);
    if (opts.compressor ?? true) {
      const comp = this.keep(ctx.createDynamicsCompressor());
      comp.threshold.value = -14;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.01;
      comp.release.value = 0.25;
      this.master.connect(comp);
      comp.connect(ctx.destination);
    } else {
      this.master.connect(ctx.destination);
    }

    this.bus = this.keep(ctx.createGain());
    this.bus.gain.value = 1;
    this.bus.connect(this.master);
    const reverb = this.keep(ctx.createConvolver());
    reverb.buffer = impulse(ctx, palette.reverbS);
    const wet = this.keep(ctx.createGain());
    wet.gain.value = palette.wet;
    this.bus.connect(reverb);
    reverb.connect(wet);
    wet.connect(this.master);

    this.noiseBuffer = noise(ctx, 2);

    // the bed: a pad and a weather noise layer, silent until setBed
    const padFilter = this.keep(ctx.createBiquadFilter());
    padFilter.type = "lowpass";
    padFilter.frequency.value = palette.pad.cutoff;
    this.padGain = this.keep(ctx.createGain());
    this.padGain.gain.setValueAtTime(0, now);
    padFilter.connect(this.padGain);
    this.padGain.connect(this.bus);
    palette.pad.freqs.forEach((freq, i) => {
      const osc = this.keep(ctx.createOscillator());
      osc.type = palette.pad.type;
      osc.frequency.value = freq;
      osc.detune.value = i % 2 === 0 ? -4 : 4; // a slow beat between the pad's voices
      const g = this.keep(ctx.createGain());
      g.gain.value = 1 / palette.pad.freqs.length;
      osc.connect(g);
      g.connect(padFilter);
      osc.start(now);
      this.bedSources.push(osc);
    });
    const rain = this.keep(ctx.createBufferSource());
    rain.buffer = this.noiseBuffer;
    rain.loop = true;
    const rainFilter = this.keep(ctx.createBiquadFilter());
    rainFilter.type = "bandpass";
    rainFilter.frequency.value = palette.noise.cutoff;
    rainFilter.Q.value = palette.noise.q;
    this.noiseGain = this.keep(ctx.createGain());
    this.noiseGain.gain.setValueAtTime(0, now);
    rain.connect(rainFilter);
    rainFilter.connect(this.noiseGain);
    this.noiseGain.connect(this.bus);
    rain.start(now);
    this.bedSources.push(rain);
  }

  get voices(): number {
    return this.active.length;
  }

  play(note: Note, offset: number): void {
    while (this.active.length >= MAX_VOICES) this.cut(this.active[0]);
    const t = this.ctx.currentTime + Math.max(0, offset);
    const voice = build(this.ctx, note, t, this.noiseBuffer);
    voice.nodes[voice.nodes.length - 1].connect(this.bus); // the envelope, last
    this.active.push(voice);
    let ended = 0;
    for (const s of voice.sources) {
      s.onended = () => {
        if (++ended === voice.sources.length) this.release(voice);
      };
    }
  }

  /** A recorded clip at `trigger.at` (context time), through the room like a note. */
  playClip(buffer: AudioBuffer, trigger: Trigger): void {
    while (this.active.length >= MAX_VOICES) this.cut(this.active[0]);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = trigger.rate;
    const env = this.ctx.createGain();
    env.gain.value = trigger.gain * CLIP_GAIN;
    const nodes: AudioNode[] = [];
    const pan = this.ctx.createStereoPanner?.();
    if (pan) {
      pan.pan.value = trigger.pan;
      src.connect(pan);
      pan.connect(env);
      nodes.push(pan);
    } else {
      src.connect(env);
    }
    nodes.push(env); // the envelope, last
    env.connect(this.bus);
    const voice: ActiveVoice = { sources: [src], nodes };
    this.active.push(voice);
    src.onended = () => this.release(voice);
    src.start(Math.max(this.ctx.currentTime, trigger.at));
  }

  /**
   * Looping beds eased to these gains (a clip not named eases to 0). A bed
   * starts looping the first time it is named and is never cut by the voice cap.
   */
  setLoops(gains: Map<string, number>, buffers: Map<string, AudioBuffer>): void {
    const now = this.ctx.currentTime;
    for (const [clip, gain] of gains) {
      if (this.loops.has(clip) || gain <= 0) continue;
      const buffer = buffers.get(clip);
      if (!buffer) continue;
      const src = this.keep(this.ctx.createBufferSource());
      src.buffer = buffer;
      src.loop = true;
      const g = this.keep(this.ctx.createGain());
      g.gain.setValueAtTime(0, now);
      src.connect(g);
      g.connect(this.bus);
      src.start(now);
      this.bedSources.push(src);
      this.loops.set(clip, g);
    }
    for (const [clip, g] of this.loops) {
      g.gain.setTargetAtTime((gains.get(clip) ?? 0) * LOOP_GAIN, now, LOOP_EASE_S);
    }
  }

  setBed(level: { pad: number; noise: number }): void {
    const now = this.ctx.currentTime;
    this.padGain.gain.setTargetAtTime(level.pad * BED_GAIN, now, BED_EASE_S);
    this.noiseGain.gain.setTargetAtTime(level.noise * BED_GAIN, now, BED_EASE_S);
  }

  fadeIn(): void {
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(MASTER, now, FADE_OUT_S / 3);
  }

  fadeOut(): void {
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(0, now, FADE_OUT_S / 3);
  }

  dispose(): void {
    for (const v of [...this.active]) this.release(v);
    const now = this.ctx.currentTime;
    for (const s of this.bedSources) s.stop(now);
    for (const n of this.nodes) n.disconnect();
  }

  private keep<T extends AudioNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  /** Free a voice's slot now (the cap, or dispose): it fades out over
   *  CUT_FADE_S, and its nodes disconnect when its sources end. */
  private cut(voice: ActiveVoice): void {
    const now = this.ctx.currentTime;
    const i = this.active.indexOf(voice);
    if (i >= 0) this.active.splice(i, 1);
    const env = voice.nodes[voice.nodes.length - 1] as GainNode;
    env.gain.cancelScheduledValues(now);
    env.gain.setTargetAtTime(0, now, CUT_FADE_S / 4);
    let ended = 0;
    for (const s of voice.sources) {
      s.onended = () => {
        if (++ended === voice.sources.length) this.release(voice);
      };
      s.stop(now + CUT_FADE_S); // replaces the scheduled stop; ends it even before its start
    }
  }

  private release(voice: ActiveVoice): void {
    const i = this.active.indexOf(voice);
    if (i >= 0) this.active.splice(i, 1);
    for (const n of voice.nodes) n.disconnect();
  }
}

/** One note's graph: sources, filters, then its envelope gain (last). */
function build(
  ctx: BaseAudioContext,
  note: Note,
  t: number,
  noiseBuffer: AudioBuffer
): ActiveVoice {
  const sources: AudioScheduledSourceNode[] = [];
  const nodes: AudioNode[] = [];
  const env = ctx.createGain();
  const peak = note.level * VOICE_GAIN;
  let attack = 0.005;
  let length = note.length;
  const osc = (type: OscillatorType, freq: number): OscillatorNode => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    sources.push(o);
    nodes.push(o);
    return o;
  };
  const gain = (value: number): GainNode => {
    const g = ctx.createGain();
    g.gain.value = value;
    nodes.push(g);
    return g;
  };

  const fm = (ratio: number, index: number): void => {
    const carrier = osc("sine", note.freq);
    const mod = osc("sine", note.freq * ratio);
    const depth = gain(0);
    depth.gain.setValueAtTime(note.freq * index, t);
    depth.gain.setTargetAtTime(0, t, length / 6); // the bright strike mellows
    mod.connect(depth);
    depth.connect(carrier.frequency);
    carrier.connect(env);
  };

  const kinds: Record<Voice, () => void> = {
    bell: () => fm(3.5, 1.2),
    glass: () => fm(1.41, 2),
    pluck: () => {
      const o = osc("triangle", note.freq);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(note.freq * 6, t);
      lp.frequency.setTargetAtTime(note.freq * 1.5, t, 0.08);
      nodes.push(lp);
      o.connect(lp);
      lp.connect(env);
      length = Math.min(length, 0.6);
    },
    felt: () => {
      attack = 0.02;
      const a = osc("sine", note.freq);
      const b = osc("sine", note.freq * 2);
      const h = gain(0.3);
      a.connect(env);
      b.connect(h);
      h.connect(env);
    },
    blip: () => {
      const o = osc("square", note.freq);
      const h = gain(0.35); // squares are loud for their level
      o.connect(h);
      h.connect(env);
      length = Math.min(length, 0.18);
    },
    click: () => {
      const n = ctx.createBufferSource();
      n.buffer = noiseBuffer;
      sources.push(n);
      nodes.push(n);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(note.freq * 2, 8000);
      bp.Q.value = 1.5;
      nodes.push(bp);
      n.connect(bp);
      bp.connect(env);
      length = 0.03;
    },
  };
  kinds[note.voice]();

  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(peak, t + attack);
  env.gain.setTargetAtTime(0, t + attack, length / 4);
  const end = t + attack + length * RING_OUT;
  for (const s of sources) {
    s.start(t);
    s.stop(end);
  }
  nodes.push(env);
  return { sources, nodes };
}

/** A stereo reverb tail: noise under an exponential decay. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  let seed = 7;
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0; // seeded: every load sounds the same
      const white = seed / 2 ** 31 - 1;
      data[i] = white * Math.exp((-6.9 * i) / length); // −60 dB at the end
    }
  }
  return buffer;
}

function noise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 11;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = seed / 2 ** 31 - 1;
  }
  return buffer;
}
