import type * as THREE from "three";

/**
 * Read-only render stats for the end-to-end scene tests (web/e2e): Playwright
 * reads `window.__groveStats` to check per-theme render budgets and to know
 * when a scene has finished loading its art. Harmless in production — a
 * handful of numbers updated once per frame.
 */
export interface GroveStats {
  frames: number;
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  /** Media loads submitted to a LoadPool and not yet finished, dropped or timed out. */
  pendingLoads: number;
  /** The block a deep link has marked (`focusHeight`), while its marker shows. */
  focusedHeight: number | null;
  /** The kind of the moment beat the scene is playing (or parking), null when idle. */
  beat: string | null;
}

declare global {
  interface Window {
    __groveStats?: GroveStats;
  }
}

type InfoSource = Pick<THREE.WebGLRenderer, "info">;

let frames = 0;
let pending = 0;
let focused: number | null = null;
let beat: string | null = null;

/** The scene's currently marked block (or null); published with the next frame. */
export function noteFocus(height: number | null): void {
  focused = height;
}

/** The scene's moment beat (its kind, or null); published with the next frame. */
export function noteBeat(kind: string | null): void {
  beat = kind;
}

const target = (): (Window & typeof globalThis) | undefined =>
  typeof window === "undefined" ? undefined : window;

export function noteLoadStart(): void {
  pending++;
}

export function noteLoadEnd(): void {
  pending = Math.max(0, pending - 1);
}

export function pendingLoads(): number {
  return pending;
}

export function publishStats(renderer: InfoSource): void {
  frames++;
  const w = target();
  if (!w) return;
  const { render, memory } = renderer.info;
  w.__groveStats = {
    frames,
    calls: render.calls,
    triangles: render.triangles,
    geometries: memory.geometries,
    textures: memory.textures,
    pendingLoads: pending,
    focusedHeight: focused,
    beat,
  };
}

export function readStats(): GroveStats | undefined {
  return target()?.__groveStats;
}

/**
 * Draw one frame with whole-frame render counts. The renderer must have
 * `info.autoReset = false`: a post-processing chain issues several render()
 * calls per frame, and with autoReset each would wipe the previous pass's
 * counts, leaving only the final fullscreen pass.
 */
export function drawFrame(renderer: InfoSource, draw: () => void): void {
  renderer.info.reset();
  draw();
  publishStats(renderer);
}
