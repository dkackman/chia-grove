import type { BlockEvent, GroveEvent, SproutEvent } from "@grove/shared";
import { RAIN_START } from "../themes/shared/conditions.js";

/**
 * The soundscape's score: which feed events are heard, and as which notes.
 * Pure — times are seconds of audio time, handed in by the caller.
 */

/** A block older than this is history (the themes' own live gate). */
export const LIVE_AGE_S = 120;
/** The closest two notes may sound. */
export const NOTE_SPACING_S = 0.06;
/** Sprout notes heard per block; a big block is a flurry, not a wall. */
export const MAX_NOTES_PER_BLOCK = 24;
/** No note is scheduled further ahead than this: when blocks come faster than
 *  their flurries can play (a dense replay), the overflow is dropped rather
 *  than queued, so sound never falls behind the picture. */
export const HORIZON_S = 1.5;

export type Voice = "bell" | "pluck" | "blip" | "click" | "glass" | "felt";

export interface Note {
  voice: Voice;
  freq: number;
  /** 0..1 */
  level: number;
  /** Seconds the note rings (its release). */
  length: number;
}

export interface Scale {
  /** Hz */
  root: number;
  /** Semitones above the root. */
  steps: number[];
}

/** What the score needs from a theme's palette. */
export interface PaletteNotes {
  scale: Scale;
  block: Voice;
  sprout: Voice;
  /** Hz of the reorg's low tone. */
  low: number;
}

/** Decides whether an event is heard: live blocks, and what follows them. */
export class LiveGate {
  private live = false;

  accept(e: GroveEvent, nowS: number): boolean {
    if (e.type === "block") {
      this.live = nowS - e.timestamp < LIVE_AGE_S;
      return this.live;
    }
    if (e.type === "sprout" || e.type === "reorg") return this.live;
    return false;
  }
}

const DEGREE: Record<SproutEvent["kind"], number> = { xch: 0, cat: 2, nft: 4, did: 1 };

const pitch = (scale: Scale, degree: number, octave: number): number => {
  const steps = scale.steps;
  const wrap = Math.floor(degree / steps.length);
  const semis = steps[degree % steps.length] + 12 * (octave + wrap);
  return scale.root * 2 ** (semis / 12);
};

export function blockNote(block: BlockEvent, p: PaletteNotes): Note {
  const fees = Number(block.fees) || 0;
  const level = 0.5 + 0.3 * Math.min(1, Math.log10(1 + fees / 1e8) / 4);
  return { voice: p.block, freq: p.scale.root, level, length: 3 };
}

export function sproutNote(s: SproutEvent, p: PaletteNotes): Note[] {
  const amount = Number(s.amount) || 0;
  const octave = amount < 1e9 ? 0 : amount < 1e12 ? 1 : 2;
  const freq = pitch(p.scale, DEGREE[s.kind], octave);
  const note: Note = { voice: p.sprout, freq, level: 0.35, length: 0.8 };
  if (!s.mint) return [note];
  return [note, { ...note, freq: freq * 2 ** (7 / 12), level: 0.25, length: 1.6 }];
}

export function reorgNote(p: PaletteNotes): Note {
  return { voice: p.block, freq: p.low, level: 0.5, length: 2.5 };
}

/** Spaces notes out in time and caps each block's flurry. */
export class Spreader {
  private nextFree = -Infinity;
  private sinceBlock = 0;

  /**
   * Place `notes` from audio time `nowS`. With `blockStart` the first note is
   * the block's own (never dropped) and the per-block count restarts.
   */
  place(notes: Note[], nowS: number, blockStart: boolean): Array<{ offset: number; note: Note }> {
    const out: Array<{ offset: number; note: Note }> = [];
    notes.forEach((note, i) => {
      const isBlock = blockStart && i === 0;
      if (isBlock) {
        // a block plays as it lands, whatever the last flurry left queued
        this.sinceBlock = 0;
        this.nextFree = Math.min(this.nextFree, nowS);
      } else if (this.sinceBlock >= MAX_NOTES_PER_BLOCK) return;
      const at = Math.max(nowS, this.nextFree);
      if (!isBlock) {
        if (at - nowS > HORIZON_S) return;
        this.sinceBlock++;
      }
      this.nextFree = at + NOTE_SPACING_S;
      out.push({ offset: at - nowS, note });
    });
    return out;
  }
}

/** The sustained bed: a pad that thickens with fee pressure, noise (rain,
 *  wind) only past the rain line. */
export function bedLevel(weather: number): { pad: number; noise: number } {
  const w = Math.min(1, Math.max(0, weather));
  const noise = w <= RAIN_START ? 0 : (0.35 * (w - RAIN_START)) / (1 - RAIN_START);
  return { pad: 0.15 + 0.1 * w, noise };
}
