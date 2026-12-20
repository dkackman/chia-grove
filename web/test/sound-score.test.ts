import { describe, expect, test } from "vitest";
import type { BlockEvent, GroveEvent, SproutEvent } from "@grove/shared";
import {
  bedLevel,
  blockNote,
  LiveGate,
  HORIZON_S,
  MAX_NOTES_PER_BLOCK,
  NOTE_SPACING_S,
  type PaletteNotes,
  reorgNote,
  Spreader,
  sproutNote,
} from "../src/sound/score.js";

const NOW = 1_800_000_000;
const block = (timestamp: number, fees = "0"): BlockEvent => ({
  type: "block",
  height: 1,
  headerHash: "h",
  timestamp,
  spendCount: 1,
  fees,
});
const sprout = (kind: SproutEvent["kind"], amount = "1000", mint = false): SproutEvent => ({
  type: "sprout",
  kind,
  height: 1,
  coinId: "c",
  amount,
  ...(mint ? { mint } : {}),
});
const P: PaletteNotes = {
  scale: { root: 220, steps: [0, 2, 4, 7, 9] },
  block: "bell",
  sprout: "pluck",
  low: 55,
};
const semis = (freq: number) => Math.round(12 * Math.log2(freq / P.scale.root));

describe("LiveGate", () => {
  test("snapshot history is silent; a live block and its sprouts are heard", () => {
    const gate = new LiveGate();
    expect(gate.accept(block(NOW - 600), NOW)).toBe(false);
    expect(gate.accept(sprout("xch"), NOW)).toBe(false);
    expect(gate.accept(block(NOW - 5), NOW)).toBe(true);
    expect(gate.accept(sprout("xch"), NOW)).toBe(true);
    expect(gate.accept({ type: "reorg", forkHeight: 1 }, NOW)).toBe(true);
  });
  test("ambient, price and flags are never notes", () => {
    const gate = new LiveGate();
    gate.accept(block(NOW), NOW);
    const ambient: GroveEvent = {
      type: "ambient",
      peakHeight: 1,
      mempoolSize: 0,
      mempoolCost: "0",
      mempoolFees: "0",
      netspace: "0",
    };
    expect(gate.accept(ambient, NOW)).toBe(false);
    expect(gate.accept({ type: "price", usd: 1, change24h: null, at: NOW }, NOW)).toBe(false);
  });
});

describe("notes", () => {
  test("kind picks the scale degree, amount the octave", () => {
    expect(semis(sproutNote(sprout("xch", "1000"), P)[0].freq)).toBe(0);
    expect(semis(sproutNote(sprout("cat", "1000"), P)[0].freq)).toBe(4);
    expect(semis(sproutNote(sprout("nft", "1"), P)[0].freq)).toBe(9);
    expect(semis(sproutNote(sprout("did", "1"), P)[0].freq)).toBe(2);
    expect(semis(sproutNote(sprout("xch", "5000000000"), P)[0].freq)).toBe(12);
    expect(semis(sproutNote(sprout("xch", "5000000000000"), P)[0].freq)).toBe(24);
  });
  test("a mint adds a quiet fifth above", () => {
    const notes = sproutNote(sprout("nft", "1", true), P);
    expect(notes).toHaveLength(2);
    expect(semis(notes[1].freq) - semis(notes[0].freq)).toBe(7);
    expect(notes[1].level).toBe(0.25);
  });
  test("fees lift the block note, capped", () => {
    const quiet = blockNote(block(NOW, "0"), P).level;
    const busy = blockNote(block(NOW, "100000000000"), P).level;
    const huge = blockNote(block(NOW, "1" + "0".repeat(30)), P).level;
    expect(quiet).toBe(0.5);
    expect(busy).toBeGreaterThan(quiet);
    expect(huge).toBeCloseTo(0.8);
    expect(blockNote(block(NOW), P).voice).toBe("bell");
  });
  test("a reorg is a low tone", () => {
    expect(reorgNote(P).freq).toBe(55);
  });
});

describe("Spreader", () => {
  const n = (k: number) => Array.from({ length: k }, () => sproutNote(sprout("xch"), P)[0]);
  test("a block's sprout notes are capped; the block note always plays", () => {
    const s = new Spreader();
    const placed = s.place([blockNote(block(NOW), P), ...n(40)], 10, true);
    expect(placed).toHaveLength(1 + MAX_NOTES_PER_BLOCK);
    expect(placed[0].note.voice).toBe("bell");
    expect(s.place(n(5), 10, false)).toHaveLength(0); // still over the cap for this block
    expect(s.place([blockNote(block(NOW), P), ...n(2)], 20, true)).toHaveLength(3);
  });
  test("notes placed in the same instant (a hidden-tab burst) stay spaced", () => {
    const s = new Spreader();
    const a = s.place([blockNote(block(NOW), P), ...n(3)], 5, true);
    const b = s.place(n(3), 5, false);
    const offsets = [...a, ...b].map((p) => p.offset);
    for (let i = 1; i < offsets.length; i++) {
      expect(offsets[i] - offsets[i - 1]).toBeGreaterThanOrEqual(NOTE_SPACING_S - 1e-9);
    }
    expect(offsets[0]).toBe(0);
  });
  test("a frozen audio clock never builds a backlog past the horizon", () => {
    const s = new Spreader();
    const offsets: number[] = [];
    for (let b = 0; b < 10; b++) {
      for (const p of s.place([blockNote(block(NOW), P), ...n(40)], 5, true))
        offsets.push(p.offset);
    }
    expect(Math.max(...offsets)).toBeLessThanOrEqual(HORIZON_S);
  });
  test("blocks 0.4 s apart (a dense replay) stay within the horizon, and every block note plays", () => {
    const s = new Spreader();
    let blocks = 0;
    for (let b = 0; b < 50; b++) {
      const placed = s.place([blockNote(block(NOW), P), ...n(30)], b * 0.4, true);
      blocks += placed.filter((p) => p.note.voice === "bell").length;
      for (const p of placed) expect(p.offset).toBeLessThanOrEqual(HORIZON_S);
    }
    expect(blocks).toBe(50);
  });
  test("after a quiet spell the next note plays at once", () => {
    const s = new Spreader();
    s.place(n(3), 5, true);
    expect(s.place(n(1), 60, false)[0].offset).toBe(0);
  });
});

test("every palette's notes stay well inside hearing (the board's one-step scale climbed octaves)", async () => {
  const { PALETTES } = await import("../src/sound/palettes.js");
  for (const [id, palette] of Object.entries(PALETTES)) {
    for (const kind of ["xch", "cat", "nft", "did"] as const) {
      for (const amount of ["1", "5000000000", "9000000000000"]) {
        for (const note of sproutNote(sprout(kind, amount, true), palette)) {
          expect(note.freq, `${id} ${kind} ${amount}`).toBeLessThan(5000);
        }
      }
    }
  }
});

test("the bed follows the weather: pad always, noise only past the rain line", () => {
  expect(bedLevel(0)).toEqual({ pad: 0.15, noise: 0 });
  expect(bedLevel(0.5).noise).toBe(0);
  expect(bedLevel(1)).toEqual({ pad: 0.25, noise: 0.35 });
  expect(bedLevel(0.75).noise).toBeCloseTo(0.175);
});
