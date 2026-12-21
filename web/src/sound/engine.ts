import type { Room, Trigger } from "./scenes.js";

/**
 * Plays recorded clips and looping beds on any BaseAudioContext — the page's live
 * AudioContext, or an OfflineAudioContext for the level check. Every time is
 * `ctx.currentTime`-relative: no timers, no wall clock.
 *
 * voices → bus ─┬─────────────→ master → [compressor] → destination
 *               └→ reverb → wet ┘
 */

export const MAX_VOICES = 32;
export const FADE_OUT_S = 0.3;
/** Master level when on. */
const MASTER = 0.7;
/** A recorded clip's gain at trigger gain 1 (clips are at -20 LUFS, short knocks at a -6 dB peak). */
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

/** A voice cut by the cap fades over this long instead of stopping dead. */
const CUT_FADE_S = 0.02;

export class SoundEngine {
  private readonly master: GainNode;
  private readonly bus: GainNode;
  private readonly nodes: AudioNode[] = [];
  private readonly bedSources: AudioScheduledSourceNode[] = [];
  private active: ActiveVoice[] = [];
  private readonly loops = new Map<string, GainNode>();

  constructor(
    private readonly ctx: BaseAudioContext,
    room: Room,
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
    reverb.buffer = impulse(ctx, room.reverbS);
    const wet = this.keep(ctx.createGain());
    wet.gain.value = room.wet;
    this.bus.connect(reverb);
    reverb.connect(wet);
    wet.connect(this.master);
  }

  get voices(): number {
    return this.active.length;
  }

  /** A recorded clip at `trigger.at` (context time), through the room. */
  playClip(buffer: AudioBuffer, trigger: Trigger): void {
    while (this.active.length >= MAX_VOICES) this.cut(this.active[0]);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = trigger.rate;
    const env = this.ctx.createGain();
    env.gain.value = trigger.gain * CLIP_GAIN;
    const nodes: AudioNode[] = [src];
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
