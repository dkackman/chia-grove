import { storage as safeStorage } from "../ui/storage.js";
import type { GroveEvent } from "@grove/shared";
import { localHour, readHourOverride, weatherLevel } from "../themes/shared/conditions.js";
import { loadClips } from "./clips.js";
import {
  clipsOf,
  dayAmount,
  sceneSound,
  SceneScore,
  type SceneSound,
  type Trigger,
} from "./scenes.js";
import { SoundEngine, FADE_OUT_S } from "./engine.js";
import { LiveGate } from "./score.js";

/**
 * The opt-in soundscape: feed events in, clips out by the
 * scene's score. Off by default; a persisted "on" waits for the visitor's first
 * gesture (browsers start audio only from one). Any audio failure leaves it
 * silent and "off" — never an exception, never a console message.
 */

export const SOUND_KEY = "grove.sound";

export type SoundState = "off" | "on" | "waiting";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

declare global {
  interface Window {
    /** For the e2e: calls scored while on (CI has no audio device to count voices). */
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
  private readonly gate = new LiveGate();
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
  private readonly scene: SceneSound;
  private readonly score: SceneScore;
  private clips = new Map<string, AudioBuffer>();
  private clipsRequested = false;
  /** Fetched and decoded, or failed: nothing sounds on its own until then. */
  private clipsLoaded = false;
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
    this.scene = sceneSound(themeId);
    this.score = new SceneScore(this.scene);
    this.hour =
      opts.hour ??
      (() =>
        (typeof location === "undefined" ? null : readHourOverride(location.search)) ??
        localHour(new Date()));
    this.createContext = opts.createContext ?? defaultContext;
    this.storage = opts.storage ?? safeStorage;
    this.clock = opts.clock ?? (() => Date.now() / 1000);
    this.current = this.read() === "on" ? "waiting" : "off";
    this.publish();
  }

  get state(): SoundState {
    return this.current;
  }

  /** Calls scored while on. */
  get notes(): number {
    return this.scored;
  }

  onChange(fn: (s: SoundState) => void): void {
    this.listeners.push(fn);
  }

  /** The speaker button and the M key. Waiting counts as off-to-on: the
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
    if (e.type === "ambient") this.weather = weatherLevel(e.mempoolFees, e.mempoolCost);
    const heard = this.gate.accept(e, this.clock()); // runs while off, so turning on mid-block is right
    if (!heard || this.current !== "on" || !this.ctx) return;
    // a suspended context's clock is frozen: calls scored now would all land at once later
    if (!running(this.ctx)) return;
    const now = this.ctx.currentTime;
    const day = dayAmount(this.hour());
    if (e.type === "block") this.playTriggers(this.score.block(now, day));
    else if (e.type === "sprout") this.playTriggers(this.score.sprout(e, now, day));
  }

  /** Once a second while on: the beds follow the hour and the rain, calls come on their own. */
  private tick(): void {
    if (this.current !== "on" || !this.engine || !this.ctx || !running(this.ctx)) return;
    if (!this.clipsLoaded) return;
    const now = this.ctx.currentTime;
    const day = dayAmount(this.hour());
    this.engine.setLoops(this.score.bedGains(day, this.weather), this.clips);
    this.playTriggers([...this.score.ambient(now, day), ...this.score.thunder(now, this.weather)]);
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

  private startClips(ctx: BaseAudioContext): void {
    if (!this.clipsRequested) {
      this.clipsRequested = true;
      void loadClips(ctx, clipsOf(this.scene)).then((clips) => {
        this.clips = clips;
        this.clipsLoaded = true;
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
      this.engine ??= new SoundEngine(this.ctx, this.scene.room);
      this.startClips(this.ctx);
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
