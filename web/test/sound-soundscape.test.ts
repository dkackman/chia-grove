import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { GroveEvent } from "@grove/shared";
import { Soundscape, SOUND_KEY } from "../src/sound/soundscape.js";
import { FakeContext, type FakeNode, type FakeParam, FakeSource } from "./fake-audio.js";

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
  return { sound, contexts, storage };
}

beforeEach(() => void vi.useFakeTimers()); // the once-a-second ticker
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("off by default: no context, no notes", () => {
  const { sound, contexts } = setup();
  expect(sound.state).toBe("off");
  sound.handle(block(NOW - 5));
  sound.handle(sprout);
  expect(contexts).toHaveLength(0);
  expect(sound.notes).toBe(0);
});

test("toggle creates the context, persists on, and live events play", () => {
  const { sound, contexts, storage } = setup();
  const states: string[] = [];
  sound.onChange((s) => states.push(s));
  sound.toggle();
  expect(sound.state).toBe("on");
  expect(states).toEqual(["on"]);
  expect(contexts).toHaveLength(1);
  expect(storage.map.get(SOUND_KEY)).toBe("on");
  sound.handle(block(NOW - 5));
  sound.handle(sprout);
  expect(sound.notes).toBe(2);
  sound.toggle();
  expect(sound.state).toBe("off");
  expect(storage.map.has(SOUND_KEY)).toBe(false);
});

test("turned off, the ticker stops", () => {
  const { sound } = setup();
  sound.toggle();
  sound.toggle();
  expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // the suspend after the fade
  vi.runAllTimers();
  expect(vi.getTimerCount()).toBe(0);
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

test("a live block and its spends are scored as calls", () => {
  const { sound } = setup({ theme: "farm" });
  sound.toggle();
  const before = sound.notes;
  sound.handle(block(NOW - 1));
  sound.handle(sprout);
  sound.handle(sprout);
  expect(sound.notes - before).toBe(3); // the hens, then two bird calls
});

test("a reorg makes no sound", () => {
  const { sound } = setup();
  sound.toggle();
  sound.handle(block(NOW - 5));
  sound.handle({ type: "reorg", forkHeight: 1 });
  expect(sound.notes).toBe(1);
});

test("calls of its own wait for the clips, so mine's first phrase isn't spent in silence", async () => {
  let load!: () => void;
  const loading = new Promise<void>((r) => (load = r));
  vi.stubGlobal("fetch", async () => {
    await loading;
    return new Response(new ArrayBuffer(1));
  });
  const { sound } = setup({ theme: "mine" });
  sound.toggle();
  await vi.advanceTimersByTimeAsync(3000);
  expect(sound.notes).toBe(0);
  load();
  await vi.advanceTimersByTimeAsync(1000);
  expect(sound.notes).toBeGreaterThan(0);
  vi.unstubAllGlobals();
});

test("clips really start: beds, calls and rain, and none into a frozen clock", async () => {
  vi.stubGlobal("fetch", async () => new Response(new ArrayBuffer(1)));
  const { sound, contexts } = setup({ theme: "mine" });
  sound.toggle();
  const ctx = contexts[0];
  const started = (loop: boolean) =>
    ctx.nodes.filter(
      (n): n is FakeSource => n instanceof FakeSource && n.loop === loop && n.startAt !== null
    );
  await vi.advanceTimersByTimeAsync(1000);
  expect(started(true)).toHaveLength(0); // mine's only bed is its rain
  expect(started(false).length).toBeGreaterThan(0); // the piano and a drip

  sound.handle({
    type: "ambient",
    peakHeight: 1,
    mempoolSize: 1,
    mempoolCost: "1000000",
    mempoolFees: "100000000",
    netspace: "1",
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(started(true)).toHaveLength(1);

  const calls = started(false).length;
  sound.handle(block(NOW - 5));
  sound.handle(sprout);
  expect(started(false)).toHaveLength(calls + 2);
  for (const s of [...started(true), ...started(false)]) {
    const gain = s.out[0] as FakeNode & { gain: FakeParam };
    const target = gain.gain.calls.filter((c) => c[0] === "target").at(-1)?.[1];
    expect(target ?? gain.gain.value).toBeGreaterThan(0);
  }

  const { notes } = sound;
  ctx.state = "suspended";
  sound.handle(block(NOW - 5));
  expect(sound.notes).toBe(notes);
  vi.unstubAllGlobals();
});
