/**
 * One-shot callbacks run right after the render loop draws a frame — the only
 * moment the WebGL canvas reliably holds a picture without
 * `preserveDrawingBuffer` (sharing captures it here). A frame the 60 fps
 * limiter skips draws nothing and so flushes nothing.
 */
let pending: Array<() => void> = [];

export function afterNextDraw(fn: () => void): void {
  pending.push(fn);
}

/** Called by the render loop immediately after each drawn frame. */
export function flushAfterDraw(): void {
  if (pending.length === 0) return;
  const run = pending;
  pending = [];
  for (const fn of run) fn();
}
