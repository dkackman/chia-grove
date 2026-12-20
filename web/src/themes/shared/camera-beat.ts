import * as THREE from "three";

/** A moment's camera beat, start to finish. */
export const BEAT_SECONDS = 9;
const EASE_IN_S = 1.5;
const EASE_OUT_S = 2;
const CANCEL_S = 0.6;
/** A beat isn't started this soon after the viewer touched the scene. */
export const INPUT_QUIET_S = 10;
/** A beat waits this long for its block to be placed, then gives up. */
export const PARK_S = 5;

const smooth = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

interface Active {
  kind: string;
  height: number;
  requestedAt: number;
  startedAt: number | null;
  /** Set when cancelled: when, and the weight it eases out from. */
  cancel: { at: number; from: number } | null;
}

/**
 * The shared envelope behind every theme's moment beat. Pure: the theme
 * passes scene time and whether it can place the moment's block this frame,
 * and blends its usual camera pose toward the beat pose by the weight.
 *
 * A requested beat parks until its block is placed (timelord holds a live
 * block for ~1.8 s), and is dropped after `PARK_S`. Once started it eases in,
 * holds, and eases out over `BEAT_SECONDS`. Input, `cancel()`, or the block
 * going away (a reorg) eases it out over `CANCEL_S`.
 */
export class CameraBeat {
  private active: Active | null = null;
  private lastInput = -Infinity;
  private inputPending = false;
  private cancelPending = false;
  private lastT = 0;
  private lastW = 0;
  private readonly placedAt = new THREE.Vector3();

  /** Start a beat for block `height`; false if the viewer was busy with the scene. */
  request(kind: string, height: number, t: number): boolean {
    if (t - this.lastInput < INPUT_QUIET_S) return false;
    this.active = { kind, height, requestedAt: t, startedAt: null, cancel: null };
    return true;
  }

  /** Viewer input: it stamps the quiet window and eases out a running beat. */
  noteInput(): void {
    this.inputPending = true;
    this.cancelPending = true;
  }

  cancel(): void {
    this.cancelPending = true;
  }

  /** The running (or parked) beat's kind, null when idle. */
  get kind(): string | null {
    return this.active?.kind ?? null;
  }

  get height(): number | null {
    return this.active?.height ?? null;
  }

  /**
   * Where the beat's block was last placed (from `update`'s `target`). It is
   * kept when the block goes away, so the ease-out still has somewhere to look.
   */
  get target(): THREE.Vector3 {
    return this.placedAt;
  }

  /**
   * Weight 0..1 at scene time `t`. `placed`: the theme can place the beat's
   * block now; `target`, if given, is where it stands (kept as `target`).
   */
  update(t: number, placed: boolean, target?: THREE.Vector3): number {
    if (placed && target) this.placedAt.copy(target);
    // a cancel, input or lost block happened between frames: ease out from the last one
    const prevT = this.lastT;
    this.lastT = t;
    if (this.inputPending) {
      this.lastInput = t;
      this.inputPending = false;
    }
    const a = this.active;
    if (this.cancelPending) {
      this.cancelPending = false;
      if (a) {
        if (a.startedAt === null) this.active = null;
        else a.cancel ??= { at: prevT, from: this.lastW };
      }
    }
    if (!this.active) return (this.lastW = 0);
    const beat = this.active;

    if (beat.startedAt === null) {
      if (!placed) {
        if (t - beat.requestedAt > PARK_S) this.active = null;
        return (this.lastW = 0);
      }
      beat.startedAt = t;
    }
    if (!placed && !beat.cancel) beat.cancel = { at: prevT, from: this.lastW };

    let w: number;
    if (beat.cancel) {
      w = beat.cancel.from * (1 - smooth((t - beat.cancel.at) / CANCEL_S));
    } else {
      const age = t - beat.startedAt;
      w =
        age >= BEAT_SECONDS
          ? 0
          : smooth(age / EASE_IN_S) * smooth((BEAT_SECONDS - age) / EASE_OUT_S);
    }
    if (w <= 0 && t > beat.startedAt) {
      this.active = null;
      return (this.lastW = 0);
    }
    return (this.lastW = w);
  }
}

export interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

/** `out` = `base` moved `w` of the way to `beat`. */
export function blendPose(base: Pose, beat: Pose, w: number, out: Pose): Pose {
  out.pos.lerpVectors(base.pos, beat.pos, w);
  out.look.lerpVectors(base.look, beat.look, w);
  return out;
}

const scratchBase: Pose = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
const scratchOut: Pose = { pos: new THREE.Vector3(), look: new THREE.Vector3() };

/**
 * Move a camera already placed for the frame (looking at `baseLook`) `w` of
 * the way to `beat`. Nothing happens at weight 0.
 */
export function applyBeatPose(
  camera: THREE.Camera,
  baseLook: THREE.Vector3,
  beat: Pose,
  w: number
): void {
  if (w <= 0) return;
  scratchBase.pos.copy(camera.position);
  scratchBase.look.copy(baseLook);
  blendPose(scratchBase, beat, w, scratchOut);
  camera.position.copy(scratchOut.pos);
  camera.lookAt(scratchOut.look);
}

/**
 * A close look at `target` from the camera's side: `dist` from it on the
 * ground plane, along the bearing to `camPos`, and `up` above it.
 */
export function orbitBeatPose(
  target: THREE.Vector3,
  camPos: THREE.Vector3,
  dist: number,
  up: number,
  out: Pose
): Pose {
  let dx = camPos.x - target.x;
  let dz = camPos.z - target.z;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  out.pos.set(target.x + dx * dist, target.y + up, target.z + dz * dist);
  out.look.copy(target);
  return out;
}

/** Viewer input on the scene (press or wheel on the canvas, any key) yields to the viewer. */
export function beatInputs(canvas: EventTarget, beat: Pick<CameraBeat, "noteInput">): void {
  const note = () => beat.noteInput();
  canvas.addEventListener("pointerdown", note, { passive: true });
  canvas.addEventListener("wheel", note, { passive: true });
  addEventListener("keydown", note);
}
