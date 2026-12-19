/**
 * How long a deep-linked block's marker shows (grove, farm, mine, gallery):
 * full strength, then a fade over the last `FADE_SECONDS`. Viewer input or a
 * reorg that removes the block ends it early.
 */
export const FOCUS_SECONDS = 20;
const FADE_SECONDS = 3;

export class FocusTimer {
  private marked: number | null = null;
  private startedAt = 0;

  start(height: number, t: number): void {
    this.marked = height;
    this.startedAt = t;
  }

  /** Marker strength 0..1 at scene time `t`; reaching 0 ends the focus. */
  level(t: number): number {
    if (this.marked === null) return 0;
    const left = FOCUS_SECONDS - (t - this.startedAt);
    if (left <= 0) {
      this.marked = null;
      return 0;
    }
    return Math.min(1, left / FADE_SECONDS);
  }

  /** The marked block, or null once the marker has ended. */
  get height(): number | null {
    return this.marked;
  }

  cancel(): void {
    this.marked = null;
  }

  /** A reorg invalidates `forkHeight` and above: drop the marker if its block went. */
  cancelIfAtOrAbove(forkHeight: number): void {
    if (this.marked !== null && this.marked >= forkHeight) this.marked = null;
  }
}

/** Any input on the scene (press or wheel on the canvas, a key anywhere) dismisses the marker. */
export function cancelOnInput(canvas: EventTarget, timer: Pick<FocusTimer, "cancel">): void {
  const cancel = () => timer.cancel();
  canvas.addEventListener("pointerdown", cancel, { passive: true });
  canvas.addEventListener("wheel", cancel, { passive: true });
  addEventListener("keydown", cancel);
}
