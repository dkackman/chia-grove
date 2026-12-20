import type { PaletteNotes } from "./score.js";

/** A theme's sound: the score's notes plus the room and the bed. */
export interface Palette extends PaletteNotes {
  /** Reverb tail, seconds. */
  reverbS: number;
  /** Reverb send level, 0..1. */
  wet: number;
  /** The sustained pad: oscillator pitches (Hz), wave and lowpass cutoff. */
  pad: { freqs: number[]; type: OscillatorType; cutoff: number };
  /** The weather layer (rain, wind, hum): band-passed noise. */
  noise: { cutoff: number; q: number };
}

const MINOR_PENT = [0, 3, 5, 7, 10];
const MAJOR_PENT = [0, 2, 4, 7, 9];

export const PALETTES: Record<string, Palette> = {
  // night meadow: soft bells in a long, dark space; insects in the noise
  grove: {
    scale: { root: 220, steps: MINOR_PENT },
    block: "bell",
    sprout: "bell",
    low: 55,
    reverbS: 4,
    wet: 0.45,
    pad: { freqs: [110, 164.8], type: "sine", cutoff: 600 },
    noise: { cutoff: 4200, q: 6 },
  },
  // daytime field: wooden plucks, a warm pad, rain
  farm: {
    scale: { root: 261.6, steps: MAJOR_PENT },
    block: "bell",
    sprout: "pluck",
    low: 65.4,
    reverbS: 1.6,
    wet: 0.25,
    pad: { freqs: [130.8, 196], type: "triangle", cutoff: 900 },
    noise: { cutoff: 1800, q: 0.7 },
  },
  // gallery: a sparse felt piano in a quiet room
  gallery: {
    scale: { root: 196, steps: [0, 2, 4, 5, 7, 9, 11] },
    block: "felt",
    sprout: "felt",
    low: 49,
    reverbS: 2.6,
    wet: 0.35,
    pad: { freqs: [98], type: "sine", cutoff: 400 },
    noise: { cutoff: 900, q: 0.5 },
  },
  // voxel island: square blips, bright; rain
  mine: {
    scale: { root: 392, steps: MAJOR_PENT },
    block: "blip",
    sprout: "blip",
    low: 130.8,
    reverbS: 0.8,
    wet: 0.15,
    pad: { freqs: [130.8, 196], type: "square", cutoff: 500 },
    noise: { cutoff: 2200, q: 0.7 },
  },
  // departure board: a flap click per row (pitched by kind), a felt ping per block
  board: {
    scale: { root: 440, steps: MAJOR_PENT },
    block: "felt",
    sprout: "click",
    low: 82.4,
    reverbS: 1.8,
    wet: 0.3,
    pad: { freqs: [50, 100], type: "sine", cutoff: 300 },
    noise: { cutoff: 1200, q: 0.9 },
  },
  // timelord: glassy FM bells on a whole-tone scale over a deep drone
  timelord: {
    scale: { root: 246.9, steps: [0, 2, 4, 6, 8, 10] },
    block: "glass",
    sprout: "glass",
    low: 61.7,
    reverbS: 5,
    wet: 0.5,
    pad: { freqs: [61.7, 92.5], type: "sawtooth", cutoff: 250 },
    noise: { cutoff: 600, q: 1.2 },
  },
};

export function paletteFor(themeId: string): Palette {
  return PALETTES[themeId] ?? PALETTES.grove;
}
