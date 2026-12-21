import { afterEach, expect, test, vi } from "vitest";
import type { GroveEvent } from "@grove/shared";
import { Soundscape, SOUND_KEY } from "../src/sound/soundscape.js";
import { FakeContext, FakeSource } from "./fake-audio.js";

const NOW = 1_800_000_000;
const block = (timestamp: number): GroveEvent => ({
  type: "block",
  height: 1,
  headerHash: "h",
  timestamp,
  spendCount: 2,
  fees: "0",
});
const sprout: GroveEvent = { type: "sprout", kind: "xch", height: 1, coinId: "c", amount: "1" };

function store(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  };
}

function setup(
  opts: {
    stored?: Record<string, string>;
    ctx?: () => BaseAudioContext | null;
    /** A synth palette by default; farm and grove play recorded nature. */
    theme?: string;
  } = {}
) {
  const contexts: FakeContext[] = [];
  const storage = store(opts.stored);
  const createContext =
    opts.ctx ??
    (() => {
      const c = new FakeContext();
      contexts.push(c);
      return c as unknown as BaseAudioContext;
    });
  const sound = new Soundscape(opts.theme ?? "gallery", {
    createContext,
    storage,
    clock: () => NOW,
    hour: () => 12,
  });
  /** Sources started after the bed (voices). */
  const voices = () =>
    contexts.flatMap((c) =>
      c.nodes.filter((n): n is FakeSource => n instanceof FakeSource && n.startAt !== c.currentTime)
    );
  return { sound, contexts, storage, voices };
}

afterEach(() => vi.restoreAllMocks());

test("off by default: no context, no notes", () => {
  const { sound, contexts } = setup();
  expect(sound.state).toBe("off");
  sound.handle(block(NOW - 5));
  sound.handle(sprout);
  expect(contexts).toHaveLength(0);
  expect(sound.notes).toBe(0);
});

test("toggle creates the context, persists on, and live events play", () => {
  const { sound, contexts, storage, voices } = setup();
  const states: string[] = [];
  sound.onChange((s) => states.push(s));
  sound.toggle();
  expect(sound.state).toBe("on");
  expect(states).toEqual(["on"]);
  expect(contexts).toHaveLength(1);
  expect(storage.map.get(SOUND_KEY)).toBe("on");
  contexts[0].currentTime = 20; // voices start after the bed
  sound.handle(block(NOW - 5));
  sound.handle(sprout);
  expect(sound.notes).toBe(2);
  expect(voices().length).toBeGreaterThan(0);
  sound.toggle();
  expect(sound.state).toBe("off");
  expect(storage.map.has(SOUND_KEY)).toBe(false);
});

test("history stays silent while on", () => {
  const { sound } = setup();
  sound.toggle();
  sound.handle(block(NOW - 600));
  sound.handle(sprout);
  expect(sound.notes).toBe(0);
});

test("a persisted on waits for a gesture, then unlock starts it", () => {
  const { sound, contexts } = setup({ stored: { [SOUND_KEY]: "on" } });
  expect(sound.state).toBe("waiting");
  expect(contexts).toHaveLength(0);
  sound.unlock();
  expect(sound.state).toBe("on");
  expect(contexts).toHaveLength(1);
});

test("toggle while waiting starts it (the button is a gesture too)", () => {
  const { sound } = setup({ stored: { [SOUND_KEY]: "on" } });
  sound.toggle();
  expect(sound.state).toBe("on");
});

test("no audio available: stays off, throws nothing, logs nothing", () => {
  const error = vi.spyOn(console, "error");
  const warn = vi.spyOn(console, "warn");
  for (const ctx of [
    () => null,
    () => {
      throw new Error("no audio");
    },
  ]) {
    const { sound } = setup({ ctx });
    expect(() => sound.toggle()).not.toThrow();
    expect(sound.state).toBe("off");
    expect(() => sound.handle(block(NOW - 5))).not.toThrow();
  }
  expect(error).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
});

test("the bed follows the latest ambient's fee pressure", () => {
  const { sound, contexts } = setup();
  sound.handle({
    type: "ambient",
    peakHeight: 1,
    mempoolSize: 1,
    mempoolCost: "1000000",
    mempoolFees: "100000000",
    netspace: "1",
  });
  sound.toggle();
  const targets = contexts[0].nodes
    .flatMap((n) => ("gain" in n ? [(n as unknown as { gain: { calls: unknown[][] } }).gain] : []))
    .flatMap((g) => g.calls)
    .filter((c) => c[0] === "target" && (c[1] as number) > 0);
  expect(targets.length).toBeGreaterThanOrEqual(2); // pad and rain both up in a storm
});

test("a remembered on stays waiting until the browser actually starts the audio", async () => {
  const contexts: FakeContext[] = [];
  const sound = new Soundscape("farm", {
    createContext: () => {
      const c = new FakeContext();
      c.state = "suspended";
      c.resumable = false; // a press that grants no activation (a touch pointerdown, Escape)
      contexts.push(c);
      return c as unknown as BaseAudioContext;
    },
    storage: store({ [SOUND_KEY]: "on" }),
    clock: () => NOW,
  });
  sound.unlock();
  await Promise.resolve();
  expect(sound.state).toBe("waiting");
  sound.handle(block(NOW - 5));
  expect(sound.notes).toBe(0); // nothing scored into a frozen clock
  contexts[0].resumable = true;
  sound.unlock(); // the next press that does count
  await Promise.resolve();
  await Promise.resolve();
  expect(sound.state).toBe("on");
});

test("farm plays recorded nature: a live block and its spends are scored as calls", () => {
  const { sound } = setup({ theme: "farm" });
  sound.toggle();
  sound.handle(block(NOW - 1));
  sound.handle(sprout);
  sound.handle(sprout);
  expect(sound.notes).toBe(3); // the hens, then two bird calls
  sound.toggle(); // off: stops the once-a-second ticker
});

test("a nature theme never raises the synth pad or rain noise", () => {
  const { sound, contexts } = setup({ theme: "grove" });
  sound.handle({
    type: "ambient",
    peakHeight: 1,
    mempoolSize: 1,
    mempoolCost: "1000000",
    mempoolFees: "100000000",
    netspace: "1",
  });
  sound.toggle();
  const targets = contexts[0].nodes
    .flatMap((n) => ("gain" in n ? [(n as unknown as { gain: { calls: unknown[][] } }).gain] : []))
    .flatMap((g) => g.calls)
    .filter((c) => c[0] === "target" && (c[1] as number) > 0);
  expect(targets).toHaveLength(1); // only the master fade-in
  sound.toggle(); // off: stops the once-a-second ticker
});

test("a reorg makes no sound", () => {
  const { sound } = setup();
  sound.toggle();
  sound.handle(block(NOW - 5));
  sound.handle({ type: "reorg", forkHeight: 1 });
  expect(sound.notes).toBe(1);
});
