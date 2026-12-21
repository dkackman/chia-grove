import type { SproutEvent } from "@grove/shared";
import { rainAmount } from "../themes/shared/conditions.js";

/**
 * Each scene's sound (pure, tested). A theme's `SceneSound` names clips from
 * `public/sounds/` (see its CREDITS.md): looping beds, calls that come on
 * their own, and calls for the chain's live blocks and spends. `SceneScore`
 * turns time, the hour and events into `Trigger`s; the engine plays them.
 */

export interface Bed {
  clip: string;
  gain: number;
}

export interface Phase {
  /** Loops under everything. */
  beds: Bed[];
  /** Calls that come on their own: each group, one every `everyS` (min, max) seconds. */
  ambient: Array<{ clips: string[]; gain: number; everyS: [number, number] }>;
  /** One call per live block. */
  block: { clips: string[]; gain: number };
  /** Calls for a block's spends, by kind (a mint has its own). */
  sprouts: Partial<Record<SproutEvent["kind"] | "mint", string[]>>;
  sproutGain: number;
}

/** The room every clip plays in. */
export interface Room {
  /** Reverb tail, seconds. */
  reverbS: number;
  /** Reverb send level, 0..1. */
  wet: number;
}

export interface SceneSound {
  /** "hour": day and night follow the visitor's hour; "night": always the `night` phase. */
  clock: "hour" | "night";
  day?: Phase;
  night: Phase;
  /** Rain bed, scaled by `rainAmount(weather)`; scenes without weather have none. */
  rain?: Bed;
  /** Rolls of thunder in a storm. */
  thunder?: { clip: string; gain: number };
  room: Room;
  /** Clips that are music: always at their own pitch, where others vary a little. */
  tuned?: string[];
  /** Overrides of `PER_BLOCK` and `MIN_GAP_S`. */
  perBlock?: number;
  minGapS?: number;
  /** Whom the menu credits. */
  credits: Array<{ name: string; href: string }>;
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

/** At most this many spend calls per block, unless a scene says otherwise. */
export const PER_BLOCK = 4;
/** Spend calls are at least this far apart, unless a scene says otherwise. */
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

const NPS = {
  name: "National Park Service",
  href: "https://www.nps.gov/subjects/sound/gallery.htm",
};
const FREESOUND = {
  name: "Freesound",
  href: "https://github.com/dkackman/chia-grove/blob/main/web/public/sounds/CREDITS.md",
};

const PIANO = ["piano-1", "piano-2", "piano-3", "piano-4", "piano-5"];
const CHIMES = ["space-chime-1", "space-chime-2", "space-chime-3", "space-chime-4"];
const FLAPS = ["flap-1", "flap-2", "flap-3", "flap-4"];
const CLINKS = ["glass-clink-1", "glass-clink-2", "glass-clink-3"];
const PICKS = ["pick-1", "pick-2", "pick-3"];

// Farm by day: songbirds come and go; a block is the hens; spends are short
// calls. By night: crickets, a poorwill now and then, insect chirps.
// Grove (always night): crickets and treefrogs; frogs, insects, an owl.
export const SCENE_SOUNDS: Record<string, SceneSound> = {
  farm: {
    clock: "hour",
    day: {
      beds: [],
      ambient: [
        {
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
      ],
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
      ambient: [{ clips: ["common-poorwill"], gain: 0.3, everyS: [25, 50] }],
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
    room: { reverbS: 1.6, wet: 0.25 },
    credits: [NPS],
  },
  grove: {
    clock: "night",
    night: {
      beds: [
        { clip: "crickets-loop", gain: 0.5 },
        { clip: "green-treefrog-loop", gain: 0.3 },
      ],
      ambient: [{ clips: ["pigfrog", "grasshopper"], gain: 0.3, everyS: [8, 20] }],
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
    room: { reverbS: 4, wet: 0.45 },
    credits: [NPS],
  },
  // A cocktail party heard from the next room: two muffled crowds (loops of
  // different lengths, so the mix never repeats) and the drinks. Quieter than the
  // other scenes on purpose.
  gallery: {
    clock: "night",
    night: {
      beds: [
        { clip: "party-loop", gain: 0.125 },
        { clip: "dinner-loop", gain: 0.075 },
      ],
      ambient: [
        { clips: CLINKS, gain: 0.055, everyS: [6, 16] },
        { clips: ["wine-pour"], gain: 0.05, everyS: [40, 90] },
      ],
      block: { clips: ["glass-toast"], gain: 0.09 },
      sprouts: {
        xch: CLINKS,
        cat: CLINKS,
        did: CLINKS,
        nft: CLINKS,
        mint: ["cork"],
      },
      sproutGain: 0.06,
    },
    room: { reverbS: 2.6, wet: 0.35 },
    perBlock: 2,
    credits: [FREESOUND],
  },
  // An original piano in a cave: short phrases with long silences between
  // them, drips, and a pick at work when the chain is.
  mine: {
    clock: "night",
    night: {
      beds: [],
      ambient: [
        { clips: PIANO, gain: 0.7, everyS: [30, 60] },
        { clips: ["drip-1", "drip-2", "drip-3"], gain: 0.15, everyS: [2, 9] },
      ],
      block: { clips: ["stone"], gain: 0.4 },
      sprouts: { xch: PICKS, cat: PICKS, did: PICKS, nft: PICKS, mint: ["piano-mint"] },
      sproutGain: 0.25,
    },
    rain: { clip: "rain-loop", gain: 0.5 },
    room: { reverbS: 3, wet: 0.35 },
    tuned: [...PIANO, "piano-mint"],
    perBlock: 5,
    minGapS: 0.55,
    credits: [FREESOUND, NPS],
  },
  // A split-flap board in a station hall: a long riffle for the block, a
  // clatter of short ones for its rows, over a faint crowd.
  board: {
    clock: "night",
    night: {
      beds: [{ clip: "station-loop", gain: 0.35 }],
      ambient: [],
      block: { clips: ["flap-riffle-1", "flap-riffle-2"], gain: 0.5 },
      sprouts: {
        xch: FLAPS,
        cat: FLAPS,
        did: FLAPS,
        nft: FLAPS,
        mint: ["flap-riffle-1", "flap-riffle-2"],
      },
      sproutGain: 0.35,
    },
    room: { reverbS: 1.8, wet: 0.2 },
    perBlock: 16,
    minGapS: 0.16,
    credits: [FREESOUND],
  },
  // Deep space: two slow drones that swell and sink past each other, far-off tones, and a
  // low swell when a block lands.
  timelord: {
    clock: "night",
    night: {
      beds: [
        { clip: "space-low-loop", gain: 0.3 },
        { clip: "space-high-loop", gain: 0.2 },
      ],
      ambient: [{ clips: CHIMES, gain: 0.15, everyS: [12, 30] }],
      block: { clips: ["space-swell"], gain: 0.4 },
      sprouts: { xch: CHIMES, cat: CHIMES, did: CHIMES, nft: CHIMES, mint: CHIMES },
      sproutGain: 0.22,
    },
    room: { reverbS: 5, wet: 0.5 },
    tuned: [...CHIMES, "space-swell"],
    perBlock: 3,
    credits: [],
  },
};

/** A theme's sound; an unknown id sounds like grove, the default theme. */
export function sceneSound(themeId: string): SceneSound {
  return SCENE_SOUNDS[themeId] ?? SCENE_SOUNDS.grove;
}

/** Every clip a spec can play (to load, and to check they exist). */
export function clipsOf(spec: SceneSound): string[] {
  const names = new Set<string>();
  if (spec.rain) names.add(spec.rain.clip);
  if (spec.thunder) names.add(spec.thunder.clip);
  for (const phase of [spec.day, spec.night]) {
    if (!phase) continue;
    for (const b of phase.beds) names.add(b.clip);
    for (const c of phase.ambient.flatMap((a) => a.clips)) names.add(c);
    for (const c of phase.block.clips) names.add(c);
    for (const list of Object.values(phase.sprouts)) for (const c of list ?? []) names.add(c);
  }
  return [...names];
}

export class SceneScore {
  /** When each ambient group is next due. */
  private nextAmbient = new Map<number, number>();
  private nextThunder = -Infinity;
  private blockAt = -Infinity;
  private lastCall = -Infinity;
  private calls = 0;

  constructor(
    private readonly spec: SceneSound,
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
      rate: this.spec.tuned?.includes(clip) ? 1 : 0.9 + this.rand() * 0.2,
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
    const rain = this.spec.rain;
    if (rain) add(rain.clip, rain.gain * rainAmount(weather));
    return gains;
  }

  /** The calls that come on their own, from each group with one due. */
  ambient(now: number, day: number): Trigger[] {
    return this.phase(day).ambient.flatMap((a, i) => {
      if (now < (this.nextAmbient.get(i) ?? -Infinity)) return [];
      const [lo, hi] = a.everyS;
      this.nextAmbient.set(i, now + lo + this.rand() * (hi - lo));
      return [this.trigger(this.pick(a.clips), now, a.gain)];
    });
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
    if (this.calls >= (this.spec.perBlock ?? PER_BLOCK)) return [];
    const phase = this.phase(day);
    const clips = (e.mint ? phase.sprouts.mint : undefined) ?? phase.sprouts[e.kind];
    if (!clips?.length) return [];
    const at = Math.max(now, this.lastCall + (this.spec.minGapS ?? MIN_GAP_S));
    if (at - this.blockAt > BLOCK_WINDOW_S) return [];
    this.calls++;
    this.lastCall = at;
    return [this.trigger(this.pick(clips), at, phase.sproutGain)];
  }

  /** A roll of thunder, now and then, in a storm. */
  thunder(now: number, weather: number): Trigger[] {
    const roll = this.spec.thunder;
    if (!roll || weather < THUNDER_AT || now < this.nextThunder) return [];
    const [lo, hi] = THUNDER_EVERY_S;
    this.nextThunder = now + lo + this.rand() * (hi - lo);
    return [this.trigger(roll.clip, now, roll.gain)];
  }
}
