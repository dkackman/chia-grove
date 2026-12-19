/**
 * `?height=` deep links, shared by every theme. A link names a block; once the
 * feed's snapshot replay has drained (the scene holds all the history it will
 * hold), main.ts asks the theme to mark it (`VisualizationHandle.focusHeight`).
 * Timelord additionally mirrors the block it is pinned to back into the URL
 * (`HeightUrl`); the board keeps its own `?block=` detail URLs, read here as an
 * alias so old links still work.
 */

/** Reads the `height` param from a URL search string, or null if absent/invalid. Pure. */
export function readHeightParam(search: string): number | null {
  const raw = new URLSearchParams(search).get("height");
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** `href` with `height` set (or removed for null), other params preserved. Pure. */
export function withHeightParam(href: string, height: number | null): string {
  const url = new URL(href);
  if (height === null) url.searchParams.delete("height");
  else url.searchParams.set("height", String(height));
  return url.toString();
}

/**
 * Reflects the pinned height in the URL with `history.replaceState` (so
 * scrubbing never floods the back stack), throttled because browsers rate-limit
 * replaceState; the latest value always lands on a later call.
 */
export class HeightUrl {
  private written: number | null;
  private lastWrite = -Infinity;

  constructor(initial: number | null) {
    this.written = initial;
  }

  update(height: number | null, nowMs: number): void {
    if (height === this.written || nowMs - this.lastWrite < 300) return;
    this.written = height;
    this.lastWrite = nowMs;
    history.replaceState(history.state, "", withHeightParam(location.href, height));
  }
}

/** The linked height: `height`, else the board's older `block`, else null. Pure. */
export function readLinkHeight(search: string): number | null {
  const params = new URLSearchParams(search);
  const read = (key: string): number | null => {
    const raw = params.get(key);
    if (raw === null || raw === "") return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  };
  return params.has("height") ? read("height") : read("block");
}

export type LinkOutcome =
  | { kind: "focus"; height: number }
  | { kind: "missing"; height: number }
  | null;

/**
 * Decides when a linked block can be marked. Blocks seen during the replay are
 * only noted: a theme may still overwrite that block later in the replay (the
 * farm reuses its rows), so focusing waits for `caughtUp()`. After that, a
 * block not yet mined is focused the moment it arrives. Heights only climb in
 * the replay, so a higher block seen without the linked one means it is older
 * than anything the scene keeps.
 */
export class BlockLinkTracker {
  private seenPending = false;
  private seenHigher = false;
  private caught = false;

  constructor(private pending: number | null) {}

  noteBlock(height: number): LinkOutcome {
    if (this.pending === null) return null;
    if (height === this.pending) {
      this.seenPending = true;
      if (this.caught) return this.resolve("focus");
    } else if (height > this.pending) {
      this.seenHigher = true;
    }
    return null;
  }

  caughtUp(): LinkOutcome {
    this.caught = true;
    if (this.pending === null) return null;
    if (this.seenPending) return this.resolve("focus");
    if (this.seenHigher) return this.resolve("missing");
    return null; // a block not yet mined: keep waiting
  }

  clear(): void {
    this.pending = null;
  }

  private resolve(kind: "focus" | "missing"): LinkOutcome {
    const height = this.pending!;
    this.pending = null;
    return { kind, height };
  }
}
