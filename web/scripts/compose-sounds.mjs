// Composes the clips that nobody recorded: mine's piano phrases (from single
// CC0 piano notes) and timelord's deep space (synthesized). Called by
// build-sounds.sh, which turns the raw output into MP3s.
// Usage: node compose-sounds.mjs <dir with note-<name>.f32> <out dir>
// Files are mono 32-bit float at 44.1 kHz.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const [, , SRC, OUT] = process.argv;
const RATE = 44_100;
const TAU = 2 * Math.PI;

let seed = 7;
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32; // same every build
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const save = (name, data) => writeFileSync(join(OUT, `${name}.f32`), data);

/** A sine from a random phase, `cycles` per sample: a phasor turned one step a
 *  call, many times faster than Math.sin over a minute of audio. */
function sine(cycles) {
  const phase = rand() * TAU;
  const [dx, dy] = [Math.cos(TAU * cycles), Math.sin(TAU * cycles)];
  let [x, y] = [Math.cos(phase), Math.sin(phase)];
  return () => {
    const was = y;
    const nx = x * dx - y * dy;
    y = x * dy + y * dx;
    x = nx;
    return was;
  };
}

// --- mine: sparse, slow phrases in D over a soft pad ---

// The recorded notes: MIDI pitch, and how far off it (cents) the old piano sits.
const NOTES = {
  D3: [50, -30],
  E3: [52, -20],
  D4: [62, 0],
  E4: [64, -30],
  D5: [74, -20],
  E5: [76, -30],
};
const recorded = Object.entries(NOTES).map(([name, [midi, cents]]) => {
  const bytes = readFileSync(join(SRC, `note-${name}.f32`));
  return {
    pitch: midi + cents / 100,
    data: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4),
  };
});

function piano(out, at, midi, level) {
  const near = recorded.reduce((a, b) =>
    Math.abs(b.pitch - midi) < Math.abs(a.pitch - midi) ? b : a
  );
  const step = 2 ** ((midi - near.pitch) / 12);
  const start = Math.round(at * RATE);
  for (let i = 0; start + i < out.length; i++) {
    const x = i * step;
    const k = Math.floor(x);
    if (k + 1 >= near.data.length) break;
    const v = near.data[k] + (near.data[k + 1] - near.data[k]) * (x - k);
    out[start + i] += v * level;
  }
}

/** Notes are [seconds, MIDI pitch, level]; `pad` is a chord held softly under them. */
function phrase(name, notes, pad, tail = 6) {
  const seconds = notes.at(-1)[0] + tail;
  const out = new Float32Array(Math.ceil(seconds * RATE));
  // a few hundredths early or late, as hands are
  for (const [at, midi, level] of notes) piano(out, at + rand() * 0.03, midi, level);
  for (const midi of pad) {
    for (const detune of [-0.06, 0.06]) {
      const f = hz(midi + detune);
      const phase = rand() * TAU;
      for (let i = 0; i < out.length; i++) {
        const swell = Math.sin((Math.PI * i) / out.length) ** 1.5;
        out[i] += 0.018 * swell * Math.sin((TAU * f * i) / RATE + phase);
      }
    }
  }
  const fade = 2.5 * RATE;
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  save(name, out);
}

phrase(
  "piano-1",
  [
    [0, 50, 0.5],
    [0.04, 57, 0.35],
    [1.1, 66, 0.5],
    [2.2, 69, 0.45],
    [3.4, 76, 0.5],
    [5.2, 74, 0.4],
    [7.4, 57, 0.3],
    [7.45, 69, 0.35],
  ],
  [50, 57, 66]
);
phrase(
  "piano-2",
  [
    [0, 47, 0.5],
    [0.9, 62, 0.4],
    [1.8, 66, 0.45],
    [2.9, 69, 0.4],
    [4.8, 55, 0.45],
    [5.7, 64, 0.35],
    [6.7, 71, 0.45],
    [8.6, 69, 0.35],
  ],
  [55, 62, 66]
);
phrase(
  "piano-3",
  [
    [0, 55, 0.5],
    [0.05, 62, 0.35],
    [1.6, 66, 0.45],
    [2.4, 73, 0.45],
    [4.4, 71, 0.4],
    [6.2, 57, 0.35],
    [6.25, 69, 0.35],
  ],
  [55, 59, 66]
);
phrase(
  "piano-4",
  [
    [0, 52, 0.45],
    [0.04, 59, 0.35],
    [0.08, 66, 0.4],
    [3.2, 50, 0.45],
    [3.24, 57, 0.35],
    [3.28, 64, 0.35],
    [3.32, 69, 0.4],
    [6.4, 74, 0.45],
    [7.6, 73, 0.4],
    [9, 69, 0.35],
  ],
  [50, 57, 64]
);
phrase(
  "piano-5",
  [
    [0, 74, 0.45],
    [0.8, 76, 0.45],
    [1.9, 69, 0.4],
    [3.8, 71, 0.4],
    [4.6, 66, 0.4],
    [6.4, 50, 0.45],
    [6.44, 57, 0.3],
    [6.48, 62, 0.35],
  ],
  [50, 59, 66]
);
phrase(
  "piano-mint",
  [
    [0, 62, 0.4],
    [0.2, 69, 0.4],
    [0.4, 74, 0.4],
    [0.62, 78, 0.45],
  ],
  [],
  4
);

// --- timelord: two drones that rise from silence and fall back to it, so a
// loop has no seam to hear (an MP3's edges would click in a steady tone).
// Their lengths differ: one is up while the other turns over, and the
// mix takes some twenty minutes to repeat ---

function drone(name, seconds, partials) {
  const n = seconds * RATE;
  const out = new Float32Array(n);
  /** A partial at `f` Hz that breathes `breaths` times a loop. */
  const partial = (f, level, breaths) => {
    const wave = sine(f / RATE);
    const lfo = sine(breaths / n);
    for (let i = 0; i < n; i++) out[i] += level * (0.5 + 0.5 * lfo()) * wave();
  };
  for (const [f, level] of partials) {
    partial(f, level, 1 + Math.floor(rand() * 3));
    partial(f * 1.003, level, 2 + Math.floor(rand() * 4)); // a slow beat
  }
  // the hiss of nothing much: many faint partials close together
  for (let k = 0; k < 260; k++) {
    const f = 140 * 7 ** rand();
    partial(f, 2.6 / f ** 0.9, 1 + Math.floor(rand() * 5));
  }
  const edge = 5 * RATE;
  for (let i = 0; i < edge; i++) {
    const g = Math.sin((Math.PI * i) / (2 * edge)) ** 2;
    out[i] *= g;
    out[n - 1 - i] *= g;
  }
  save(name, out);
}
drone("space-low-loop", 41, [
  [55, 1],
  [82.5, 0.6],
  [110, 0.5],
  [165, 0.3],
  [220, 0.16],
]);
drone("space-high-loop", 29, [
  [82.5, 0.8],
  [123.75, 0.5],
  [165, 0.4],
  [247.5, 0.2],
  [330, 0.1],
]);

/** A slow-rising tone: [ratio, level] partials over `f`, a time constant `tau` to fall. */
function tone(name, f, partials, attack, tau, seconds) {
  const out = new Float32Array(seconds * RATE);
  for (const [ratio, level] of partials) {
    for (const beat of [-0.25, 0.25]) {
      for (let i = 0; i < out.length; i++) {
        const t = i / RATE;
        const env =
          t < attack ? Math.sin((Math.PI * t) / (2 * attack)) ** 2 : Math.exp((attack - t) / tau);
        out[i] += level * env * Math.sin(TAU * (f * ratio + beat) * t);
      }
    }
  }
  const fade = RATE;
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  save(name, out);
}
const GLASS = [
  [1, 1],
  [2, 0.12],
  [2.76, 0.05],
];
tone("space-chime-1", hz(71), GLASS, 0.35, 1.5, 7);
tone("space-chime-2", hz(76), GLASS, 0.35, 1.4, 7);
tone("space-chime-3", hz(69), GLASS, 0.45, 1.6, 7);
tone("space-chime-4", hz(66), GLASS, 0.5, 1.6, 7);
tone(
  "space-swell",
  55,
  [
    [1, 1],
    [1.5, 0.5],
    [2, 0.6],
    [3, 0.3],
    [4, 0.18],
    [6, 0.06],
  ],
  1.8,
  1.7,
  9
);
