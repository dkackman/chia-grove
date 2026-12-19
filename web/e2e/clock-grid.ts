/** Playwright's fake clock fires animation frames on a 16 ms grid of ticks. */
export const FRAME_MS = 16;

/**
 * Extra simulated ms to run after the gap-measuring frame so the replayed
 * clock log (gap + one 16 ms frame + pad) sums to a whole number of frames.
 * Any non-negative gap works: a slow CI host can exceed 16 ms.
 */
export function padToFrameGrid(gap: number): number {
  if (!Number.isInteger(gap) || gap < 0) throw new Error(`unexpected fake-clock gap: ${gap}`);
  return (FRAME_MS - (gap % FRAME_MS)) % FRAME_MS;
}
