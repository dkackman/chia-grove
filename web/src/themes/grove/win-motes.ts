import * as THREE from "three";
import type { BlockWin } from "@grove/shared";
import type { XZ } from "../shared/util.js";
import { isSolo, winColor } from "../shared/winners.js";

/** Seconds a win mote takes to rise and fade. */
export const MOTE_SECONDS = 6;
/** Motes alive at once; more wins than this recycle the oldest. */
export const MOTE_CAP = 16;
/** A block shows at most this many of its wins (a long run of non-transaction blocks). */
export const MOTES_PER_BLOCK = 4;
const RISE = 5.5; // metres over the life
const START_Y = 0.6;

/**
 * A mote's height above its start and its brightness, `age` seconds in: eases
 * in, rises and fades out. Null once it has gone. Pure.
 */
export function moteAt(age: number): { y: number; alpha: number } | null {
  if (age < 0 || age >= MOTE_SECONDS) return null;
  const u = age / MOTE_SECONDS;
  const alpha = Math.min(1, u * 6) * (1 - u) ** 1.5;
  return { y: START_Y + RISE * (1 - (1 - u) ** 2), alpha };
}

export interface MoteSpec {
  x: number;
  z: number;
  color: THREE.Color;
  size: number;
  born: number;
}

/**
 * The motes a block's wins release from its cluster at `pos`: one per win (the
 * newest `MOTES_PER_BLOCK`), spread in a small ring, in the farm's colour; a
 * solo win's is gold and larger. Pure.
 */
export function motesFor(pos: XZ, rewards: readonly BlockWin[] | undefined, t: number): MoteSpec[] {
  const wins = (rewards ?? []).slice(-MOTES_PER_BLOCK);
  return wins.map((w, i) => {
    const a = (i / wins.length) * Math.PI * 2 + (w.height % 7);
    const r = wins.length === 1 ? 0 : 0.9;
    return {
      x: pos.x + Math.cos(a) * r,
      z: pos.z + Math.sin(a) * r,
      color: winColor(w),
      size: isSolo(w) ? 1.5 : 1,
      born: t + i * 0.35, // staggered, so several wins read as several
    };
  });
}

/** Who won the block, as lights rising from its cluster. */
export class WinMotes {
  private readonly points: THREE.Points;
  private readonly position: Float32Array;
  private readonly color: Float32Array;
  private readonly size: Float32Array;
  private readonly alive: Array<MoteSpec | null> = new Array(MOTE_CAP).fill(null);
  private next = 0;

  constructor(scene: THREE.Scene) {
    this.position = new Float32Array(MOTE_CAP * 3);
    this.color = new Float32Array(MOTE_CAP * 4);
    this.size = new Float32Array(MOTE_CAP);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.position, 3));
    geometry.setAttribute("aColor", new THREE.BufferAttribute(this.color, 4));
    geometry.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1));
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aColor;
        attribute float aSize;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // big enough to find at the spiral's far side, capped up close
          gl_PointSize = min(72.0, aSize * 2600.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float glow = exp(-d * d * 4.0) + 0.6 * exp(-d * d * 28.0);
          gl_FragColor = vec4(vColor.rgb * glow * vColor.a * 1.6, 1.0);
        }`,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  /** Release a live block's wins from its cluster. */
  release(pos: XZ, rewards: readonly BlockWin[] | undefined, t: number): void {
    for (const spec of motesFor(pos, rewards, t)) {
      this.alive[this.next] = spec;
      this.next = (this.next + 1) % MOTE_CAP;
    }
  }

  /** Where a light is rising now; false when none is. */
  locate(out: THREE.Vector3): boolean {
    const i = this.color.findIndex((alpha, at) => at % 4 === 3 && alpha > 0);
    if (i < 0 || !this.points.visible) return false;
    out.fromArray(this.position, Math.floor(i / 4) * 3);
    return true;
  }

  /** Drop every mote (a reorg: the blocks they came from may be gone). */
  clear(): void {
    this.alive.fill(null);
    this.points.visible = false;
  }

  update(t: number): void {
    let any = false;
    for (let i = 0; i < MOTE_CAP; i++) {
      const spec = this.alive[i];
      const state = spec ? moteAt(t - spec.born) : null;
      if (spec && !state && t - spec.born >= MOTE_SECONDS) this.alive[i] = null;
      if (!spec || !state) {
        this.color[i * 4 + 3] = 0;
        this.size[i] = 0;
        continue;
      }
      any = true;
      this.position.set([spec.x, state.y, spec.z], i * 3);
      this.color.set([spec.color.r, spec.color.g, spec.color.b, state.alpha], i * 4);
      this.size[i] = spec.size;
    }
    this.points.visible = any;
    if (!any) return;
    const g = this.points.geometry;
    g.getAttribute("position").needsUpdate = true;
    g.getAttribute("aColor").needsUpdate = true;
    g.getAttribute("aSize").needsUpdate = true;
  }
}
