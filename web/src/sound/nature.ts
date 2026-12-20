import type { SproutEvent } from "@grove/shared";
import { rainAmount } from "../themes/shared/conditions.js";

/**
 * Recorded-nature soundscapes (pure, tested). A theme's `NatureSpec` names
 * clips from `public/sounds/` (U.S. National Park Service recordings, public
 * domain): looping beds, calls that come on their own, and calls for the
 * chain's live blocks and spends. `NatureScore` turns time, the hour and
 * events into `Trigger`s; the engine plays them.
 */

export interface Bed {
  clip: string;
  gain: number;
}

export interface Phase {
  /** Loops under everything. */
  beds: Bed[];
  /** Calls that come on their own, one every `everyS` (min, max) seconds. */
  ambient: { clips: string[]; gain: number; everyS: [number, number] };
  /** One call per live block. */
  block: { clips: string[]; gain: number };
  /** Calls for a block's spends, by kind (a mint has its own). */
  sprouts: Partial<Record<SproutEvent["kind"] | "mint", string[]>>;
  sproutGain: number;
}

export interface NatureSpec {
  /** "hour": day and night follow the visitor's hour; "night": always night. */
  clock: "hour" | "night";
  day?: Phase;
  night: Phase;
  /** Rain bed, scaled by `rainAmount(weather)`. */
  rain: Bed;
  /** Rolls of thunder in a storm. */
  thunder: { clip: string; gain: number };
}

export interface Trigger {
  clip: string;
  /** Seconds, on the caller's clock (the audio context's). */
  at: number;
  gain: number;
  /** Playback rate: a little pitch and speed variation. */
  rate: number;
  /** Stereo pan, -1..1. */
  pan: number;
}

/** At most this many spend calls per block. */
export const PER_BLOCK = 4;
/** Spend calls are at least this far apart. */
export const MIN_GAP_S = 1.2;
/** A spend call later than this after its block is dropped. */
export const BLOCK_WINDOW_S = 8;
/** Thunder above this weather level, every `THUNDER_EVERY_S`. */
const THUNDER_AT = 0.85;
const THUNDER_EVERY_S: [number, number] = [25, 60];

/**
 * How much of the day it is, 0 (night) .. 1 (day), on the farm's own hours:
 * dawn rises 4:30–6:30, dusk falls 18:30–20:30 (`farm/sky.ts` KEYFRAMES).
 */
export function dayAmount(hour: number): number {
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
  const ramp = (from: number, to: number) => {
    const x = Math.min(1, Math.max(0, (h - from) / (to - from)));
    return x * x * (3 - 2 * x);
  };
  return Math.min(ramp(4.5, 6.5), 1 - ramp(18.5, 20.5));
}

// Farm by day: songbirds come and go; a block is the hens; spends are short
// calls. By night: crickets, a poorwill now and then, insect chirps.
// Grove (always night): crickets and treefrogs; frogs, insects, an owl.
export const NATURE: Record<string, NatureSpec> = {
  farm: {
    clock: "hour",
    day: {
      beds: [],
      ambient: {
        clips: [
          "american-robin",
          "white-crowned-sparrow",
          "nuthatch",
          "yellow-rumped-warbler",
          "bee",
        ],
        gain: 0.35,
        everyS: [3, 8],
      },
      block: { clips: ["chickens"], gain: 0.55 },
      sprouts: {
        xch: ["yellow-rumped-warbler", "american-robin", "nuthatch"],
        cat: ["northern-flicker"],
        nft: ["killdeer"],
        did: ["killdeer"],
        mint: ["hermit-thrush"],
      },
      sproutGain: 0.5,
    },
    night: {
      beds: [{ clip: "crickets-loop", gain: 0.6 }],
      ambient: { clips: ["common-poorwill"], gain: 0.3, everyS: [25, 50] },
      block: { clips: ["common-poorwill"], gain: 0.45 },
      sprouts: {
        xch: ["grasshopper"],
        cat: ["grasshopper"],
        did: ["grasshopper"],
        nft: ["common-poorwill"],
        mint: ["spotted-owl"],
      },
      sproutGain: 0.4,
    },
    rain: { clip: "rain-loop", gain: 0.7 },
    thunder: { clip: "thunder", gain: 0.6 },
  },
  grove: {
    clock: "night",
    night: {
      beds: [
        { clip: "crickets-loop", gain: 0.5 },
        { clip: "green-treefrog-loop", gain: 0.3 },
      ],
      ambient: { clips: ["pigfrog", "grasshopper"], gain: 0.3, everyS: [8, 20] },
      block: { clips: ["spotted-owl"], gain: 0.45 },
      sprouts: {
        xch: ["pigfrog"],
        cat: ["grasshopper"],
        did: ["grasshopper"],
        nft: ["common-poorwill"],
        mint: ["spotted-owl"],
      },
      sproutGain: 0.4,
    },
    rain: { clip: "rain-loop", gain: 0.7 },
    thunder: { clip: "thunder", gain: 0.6 },
  },
};

/** Every clip a spec can play (to load, and to check they exist). */
export function clipsOf(spec: NatureSpec): string[] {
  const names = new Set<string>([spec.rain.clip, spec.thunder.clip]);
  for (const phase of [spec.day, spec.night]) {
    if (!phase) continue;
    for (const b of phase.beds) names.add(b.clip);
    for (const c of [...phase.ambient.clips, ...phase.block.clips]) names.add(c);
    for (const list of Object.values(phase.sprouts)) for (const c of list ?? []) names.add(c);
  }
  return [...names];
}

export class NatureScore {
  private nextAmbient = -Infinity;
  private nextThunder = -Infinity;
  private blockAt = -Infinity;
  private lastCall = -Infinity;
  private calls = 0;

  constructor(
    private readonly spec: NatureSpec,
    private readonly rand: () => number = Math.random
  ) {}

  /** `day` (0..1) as this spec hears it: grove ignores the hour. */
  private dayOf(day: number): number {
    return this.spec.clock === "night" || !this.spec.day ? 0 : day;
  }

  private phase(day: number): Phase {
    return this.dayOf(day) >= 0.5 && this.spec.day ? this.spec.day : this.spec.night;
  }

  private pick<T>(list: T[]): T {
    return list[Math.min(list.length - 1, Math.floor(this.rand() * list.length))];
  }

  private trigger(clip: string, at: number, gain: number): Trigger {
    return {
      clip,
      at,
      gain,
      rate: 0.9 + this.rand() * 0.2,
      pan: (this.rand() * 2 - 1) * 0.7,
    };
  }

  /** Each bed's gain now: day beds fade with the day, night beds with the night, rain with the weather. */
  bedGains(day: number, weather: number): Map<string, number> {
    const d = this.dayOf(day);
    const gains = new Map<string, number>();
    const add = (clip: string, g: number) => gains.set(clip, (gains.get(clip) ?? 0) + g);
    for (const b of this.spec.day?.beds ?? []) add(b.clip, b.gain * d);
    for (const b of this.spec.night.beds) add(b.clip, b.gain * (1 - d));
    add(this.spec.rain.clip, this.spec.rain.gain * rainAmount(weather));
    return gains;
  }

  /** A call that comes on its own, when one is due. */
  ambient(now: number, day: number): Trigger[] {
    if (now < this.nextAmbient) return [];
    const a = this.phase(day).ambient;
    const [lo, hi] = a.everyS;
    this.nextAmbient = now + lo + this.rand() * (hi - lo);
    return a.clips.length ? [this.trigger(this.pick(a.clips), now, a.gain)] : [];
  }

  /** A live block: its call, and a fresh allowance for its spends. */
  block(now: number, day: number): Trigger[] {
    this.blockAt = now;
    this.calls = 0;
    this.lastCall = now;
    const b = this.phase(day).block;
    return b.clips.length ? [this.trigger(this.pick(b.clips), now, b.gain)] : [];
  }

  /** One of a live block's spends: a call, until the block's allowance runs out. */
  sprout(e: SproutEvent, now: number, day: number): Trigger[] {
    if (this.calls >= PER_BLOCK) return [];
    const phase = this.phase(day);
    const clips = (e.mint ? phase.sprouts.mint : undefined) ?? phase.sprouts[e.kind];
    if (!clips?.length) return [];
    const at = Math.max(now, this.lastCall + MIN_GAP_S);
    if (at - this.blockAt > BLOCK_WINDOW_S) return [];
    this.calls++;
    this.lastCall = at;
    return [this.trigger(this.pick(clips), at, phase.sproutGain)];
  }

  /** A roll of thunder, now and then, in a storm. */
  thunder(now: number, weather: number): Trigger[] {
    if (weather < THUNDER_AT || now < this.nextThunder) return [];
    const [lo, hi] = THUNDER_EVERY_S;
    this.nextThunder = now + lo + this.rand() * (hi - lo);
    return [this.trigger(this.spec.thunder.clip, now, this.spec.thunder.gain)];
  }
}
