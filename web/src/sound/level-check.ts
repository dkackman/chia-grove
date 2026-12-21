import type { SproutEvent } from "@grove/shared";
import { SoundEngine } from "./engine.js";
import { loadClips } from "./clips.js";
import { mulberry32 } from "../themes/shared/util.js";
import { clipsOf, sceneSound, SceneScore, type Trigger } from "./scenes.js";

/**
 * The measured stand-in for listening (loaded only under `?soundcheck=1`):
 * renders a busy minute of a scene offline — midday in a storm, a block every
 * 4 s with 60 mixed spends, a mint every third block — and measures the mix
 * before the compressor, so a pile-up can't hide in its gain riding.
 */

const SECONDS = 60;
const RATE = 44_100;
const BLOCK_EVERY_S = 4;
const SPROUTS = 60;
const KINDS: SproutEvent["kind"][] = ["xch", "xch", "xch", "cat", "cat", "nft", "did"];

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
  const spec = sceneSound(themeId);
  const engine = new SoundEngine(ctx, spec.room, { compressor: false });
  const clips = await loadClips(ctx, clipsOf(spec));
  const score = new SceneScore(spec, mulberry32(7));
  const DAY = 1;
  const STORM = 1;
  engine.setLoops(score.bedGains(DAY, STORM), clips);
  engine.fadeIn();
  const play = (triggers: Trigger[]) => {
    for (const t of triggers) {
      const buffer = clips.get(t.clip);
      if (buffer) engine.playClip(buffer, t);
    }
  };
  for (let t = 0.5, n = 0; t < SECONDS - 1; t += 1, n++) {
    const at = t;
    const blockDue = n % BLOCK_EVERY_S === 0;
    void ctx.suspend(at).then(() => {
      play([...score.ambient(at, DAY), ...score.thunder(at, STORM)]);
      if (blockDue) {
        play(score.block(at, DAY));
        for (let i = 0; i < SPROUTS; i++) {
          const kind = KINDS[i % KINDS.length];
          const mint = (n / BLOCK_EVERY_S) % 3 === 0 && i === 5;
          play(
            score.sprout(
              {
                type: "sprout",
                kind,
                height: n,
                coinId: `c${i}`,
                amount: "1",
                ...(mint ? { mint } : {}),
              },
              at,
              DAY
            )
          );
        }
      }
      void ctx.resume();
    });
  }
  return measure(await ctx.startRendering());
}

function measure(buffer: AudioBuffer): Levels {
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
