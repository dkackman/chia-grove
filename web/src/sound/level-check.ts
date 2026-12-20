import type { SproutEvent } from "@grove/shared";
import { SoundEngine } from "./engine.js";
import { paletteFor } from "./palettes.js";
import { bedLevel, blockNote, Spreader, sproutNote } from "./score.js";

/**
 * The measured stand-in for listening (loaded only under `?soundcheck=1`):
 * renders a busy minute of a theme's palette offline — a block every 4 s with
 * 60 mixed spends, a mint every third block, a storm bed — and measures the
 * mix before the compressor, so a pile-up can't hide in its gain riding.
 */

const SECONDS = 60;
const RATE = 44_100;
const BLOCK_EVERY_S = 4;
const SPROUTS = 60;
const KINDS: SproutEvent["kind"][] = ["xch", "xch", "xch", "cat", "cat", "nft", "did"];
const AMOUNTS = ["1000", "5000000000", "2000000000000"];

export interface Levels {
  peakDb: number;
  rmsDb: number;
}

declare global {
  interface Window {
    __groveSoundCheck?: (themeId: string) => Promise<Levels>;
  }
}

export async function renderLevels(themeId: string): Promise<Levels> {
  const ctx = new OfflineAudioContext(2, SECONDS * RATE, RATE);
  const palette = paletteFor(themeId);
  const engine = new SoundEngine(ctx, palette, { compressor: false });
  engine.setBed(bedLevel(1));
  engine.fadeIn();
  const spreader = new Spreader();

  // schedule each block at its own render time, so the voice cap sees the
  // same finished voices it would live
  for (let n = 0, t = 0.5; t < SECONDS - 4; n++, t += BLOCK_EVERY_S) {
    const at = t;
    const index = n;
    void ctx.suspend(at).then(() => {
      const block = {
        type: "block" as const,
        height: index,
        headerHash: "h",
        timestamp: 0,
        spendCount: SPROUTS,
        fees: String(10 ** (6 + (index % 5))),
      };
      const placed = [...spreader.place([blockNote(block, palette)], at, true)];
      for (let i = 0; i < SPROUTS; i++) {
        const sprout: SproutEvent = {
          type: "sprout",
          kind: KINDS[i % KINDS.length],
          height: index,
          coinId: `c${i}`,
          amount: AMOUNTS[i % AMOUNTS.length],
          ...(index % 3 === 0 && i === 5 ? { mint: true } : {}),
        };
        placed.push(...spreader.place(sproutNote(sprout, palette), at, false));
      }
      for (const { note, offset } of placed) engine.play(note, offset);
      void ctx.resume();
    });
  }

  const buffer = await ctx.startRendering();
  let peak = 0;
  let sum = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
      sum += v * v;
    }
  }
  const rms = Math.sqrt(sum / (buffer.length * buffer.numberOfChannels));
  const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));
  return { peakDb: db(peak), rmsDb: db(rms) };
}
