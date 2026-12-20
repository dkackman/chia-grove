import type { GroveEvent } from "@grove/shared";
import { localHour, readHourOverride, weatherLevel } from "../themes/shared/conditions.js";
import { loadClips } from "./clips.js";
import {
  clipsOf,
  dayAmount,
  NATURE,
  NatureScore,
  type NatureSpec,
  type Trigger,
} from "./nature.js";
import { SoundEngine, FADE_OUT_S } from "./engine.js";
import { paletteFor, type Palette } from "./palettes.js";
import {
  bedLevel,
  blockNote,
  LiveGate,
  reorgNote,
  Spreader,
  sproutNote,
  type Note,
} from "./score.js";

/**
 * The opt-in soundscape: feed events in, notes out through the theme's
 * palette. Off by default; a persisted "on" waits for the visitor's first
 * gesture (browsers start audio only from one). Any audio failure leaves it
 * silent and "off" — never an exception, never a console message.
 */

export const SOUND_KEY = "grove.sound";

export type SoundState = "off" | "on" | "waiting";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

declare global {
  interface Window {
    /** For the e2e: notes scored while on (CI has no audio device to count voices). */
    __groveSound?: { notes: number; state: SoundState };
  }
}

const defaultContext = (): BaseAudioContext | null => {
  const Ctor =
    typeof window === "undefined"
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  return Ctor ? new Ctor() : null;
};

/** Running, or a context with no notion of state (always running). */
const running = (ctx: BaseAudioContext): boolean =>
  (ctx as { state?: string }).state === undefined || ctx.state === "running";

export class Soundscape {
  private readonly palette: Palette;
  private readonly gate = new LiveGate();
  private readonly spreader = new Spreader();
  private readonly createContext: () => BaseAudioContext | null;
  private readonly storage: Store | undefined;
  private readonly clock: () => number;
  private ctx: BaseAudioContext | null = null;
  private engine: SoundEngine | null = null;
  private weather = 0;
  private current: SoundState;
  private listeners: Array<(s: SoundState) => void> = [];
  private scored = 0;
  private suspendTimer: ReturnType<typeof setTimeout> | undefined;
  /** Recorded nature (farm, grove): clips in place of the synth notes and pad. */
  private readonly nature: NatureSpec | undefined;
  private readonly natureScore: NatureScore | undefined;
  private clips = new Map<string, AudioBuffer>();
  private clipsRequested = false;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private readonly hour: () => number;

  constructor(
    themeId: string,
    opts: {
      createContext?: () => BaseAudioContext | null;
      storage?: Store;
      /** Wall clock, unix seconds (the live gate compares block timestamps). */
      clock?: () => number;
      /** The visitor's local hour, 0..24 (farm's day and night). */
      hour?: () => number;
    } = {}
  ) {
    this.palette = paletteFor(themeId);
    this.nature = NATURE[themeId];
    this.natureScore = this.nature ? new NatureScore(this.nature) : undefined;
    this.hour =
      opts.hour ??
      (() =>
        (typeof location === "undefined" ? null : readHourOverride(location.search)) ??
        localHour(new Date()));
    this.createContext = opts.createContext ?? defaultContext;
    this.storage = opts.storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
    this.clock = opts.clock ?? (() => Date.now() / 1000);
    this.current = this.read() === "on" ? "waiting" : "off";
    this.publish();
  }

  get state(): SoundState {
    return this.current;
  }

  /** Notes scored while on. */
  get notes(): number {
    return this.scored;
  }

  onChange(fn: (s: SoundState) => void): void {
    this.listeners.push(fn);
  }

  /** The legend button and the M key. Waiting counts as off-to-on: the
   *  press is the gesture it was waiting for. */
  toggle(): void {
    if (this.current === "on") this.stop();
    else this.start();
  }

  /** The visitor's first gesture anywhere: start a persisted "on". */
  unlock(): void {
    if (this.current === "waiting") this.start();
  }

  handle(e: GroveEvent): void {
    if (e.type === "ambient") {
      this.weather = weatherLevel(e.mempoolFees, e.mempoolCost);
      if (!this.nature) this.engine?.setBed(bedLevel(this.weather));
    }
    const heard = this.gate.accept(e, this.clock()); // runs while off, so turning on mid-block is right
    if (!heard || this.current !== "on" || !this.engine || !this.ctx) return;
    // a suspended context's clock is frozen: notes scored now would all land at once later
    if (!running(this.ctx)) return;
    if (this.natureScore) return this.handleNature(e, this.natureScore, this.ctx.currentTime);
    let notes: Note[];
    let blockStart = false;
    if (e.type === "block") {
      notes = [blockNote(e, this.palette)];
      blockStart = true;
    } else if (e.type === "sprout") {
      notes = sproutNote(e, this.palette);
    } else if (e.type === "reorg") {
      notes = [reorgNote(this.palette)];
    } else {
      return;
    }
    const placed = this.spreader.place(notes, this.ctx.currentTime, blockStart);
    for (const { note, offset } of placed) this.engine.play(note, offset);
    this.scored += placed.length;
    this.publish();
  }

  private handleNature(e: GroveEvent, score: NatureScore, now: number): void {
    const day = dayAmount(this.hour());
    if (e.type === "block") this.playTriggers(score.block(now, day));
    else if (e.type === "sprout") this.playTriggers(score.sprout(e, now, day));
  }

  /** Once a second while on: the beds follow the hour and the rain, calls come on their own. */
  private tick(): void {
    const score = this.natureScore;
    if (!score || this.current !== "on" || !this.engine || !this.ctx || !running(this.ctx)) return;
    const now = this.ctx.currentTime;
    const day = dayAmount(this.hour());
    this.engine.setLoops(score.bedGains(day, this.weather), this.clips);
    this.playTriggers([...score.ambient(now, day), ...score.thunder(now, this.weather)]);
  }

  private playTriggers(triggers: Trigger[]): void {
    for (const t of triggers) {
      const buffer = this.clips.get(t.clip);
      if (buffer) this.engine?.playClip(buffer, t);
    }
    if (triggers.length === 0) return;
    this.scored += triggers.length;
    this.publish();
  }

  private startNature(ctx: BaseAudioContext): void {
    if (!this.nature) return;
    if (!this.clipsRequested) {
      this.clipsRequested = true;
      void loadClips(ctx, clipsOf(this.nature)).then((clips) => {
        this.clips = clips;
        this.tick();
      });
    }
    clearInterval(this.ticker);
    this.ticker = setInterval(() => this.tick(), 1000);
  }

  private start(): void {
    clearTimeout(this.suspendTimer);
    try {
      this.ctx ??= this.createContext();
      if (!this.ctx) return this.set("off");
      this.engine ??= new SoundEngine(this.ctx, this.palette);
      this.engine.setBed(this.nature ? { pad: 0, noise: 0 } : bedLevel(this.weather));
      this.startNature(this.ctx);
      this.engine.fadeIn();
      this.write("on");
      const ctx = this.ctx;
      const resumed = (ctx as AudioContext).resume?.();
      if (running(ctx)) return this.set("on");
      // the browser hasn't started it (the press granted no activation, as a
      // touch pointerdown or Escape doesn't): wait for one that does
      this.set("waiting");
      resumed
        ?.then(() => {
          if (running(ctx) && this.current === "waiting") this.set("on");
        })
        .catch(() => {});
    } catch {
      this.engine = null;
      this.ctx = null;
      this.set("off");
    }
  }

  private stop(): void {
    clearInterval(this.ticker);
    this.write(null);
    this.set("off");
    const ctx = this.ctx as AudioContext | null;
    if (!this.engine || !ctx) return;
    this.engine.fadeOut();
    // suspend once the fade is done, unless turned back on meanwhile
    this.suspendTimer = setTimeout(
      () => {
        if (this.current === "off") ctx.suspend?.().catch(() => {});
      },
      FADE_OUT_S * 1000 + 100
    );
  }

  private set(state: SoundState): void {
    if (state === this.current) return;
    this.current = state;
    this.publish();
    for (const fn of this.listeners) fn(state);
  }

  private publish(): void {
    if (typeof window !== "undefined")
      window.__groveSound = { notes: this.scored, state: this.current };
  }

  private read(): string | null {
    try {
      return this.storage?.getItem(SOUND_KEY) ?? null;
    } catch {
      return null; // storage blocked: sound just isn't remembered
    }
  }

  private write(value: "on" | null): void {
    try {
      if (value) this.storage?.setItem(SOUND_KEY, value);
      else this.storage?.removeItem(SOUND_KEY);
    } catch {
      // storage blocked
    }
  }
}
