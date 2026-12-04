import type { GroveEvent } from "@grove/shared";

/**
 * Where the client got to in the server's event history: the last block it
 * dispatched, plus how many ring-buffered events (sprouts, reorgs, content
 * flags) it dispatched after that block. Ambient and price events are sticky
 * state outside the ring buffer, so they never count.
 */
export interface FeedCursor {
  blockHash: string;
  blockHeight: number;
  after: number;
}

const buffered = (e: GroveEvent) => e.type !== "ambient" && e.type !== "price";

/** Advance the cursor past one dispatched event. Pure. */
export function advanceCursor(cursor: FeedCursor | null, event: GroveEvent): FeedCursor | null {
  if (event.type === "block") {
    return { blockHash: event.headerHash, blockHeight: event.height, after: 0 };
  }
  if (cursor && buffered(event)) return { ...cursor, after: cursor.after + 1 };
  return cursor;
}

/**
 * Trim a reconnect Snapshot to what the client hasn't seen. The server's
 * snapshot is its whole ring buffer, so replaying it in full after a dropped
 * connection would plant every spend a second time. The snapshot is in order,
 * so the client's last block marks exactly where new history begins — and a
 * reorg that happened while disconnected sits after that point, so it (and the
 * replacement chain) still comes through. Pure.
 */
export function resumeSnapshot(events: GroveEvent[], cursor: FeedCursor | null): GroveEvent[] {
  if (!cursor) return events;
  let at = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === "block" && e.headerHash === cursor.blockHash) {
      at = i;
      break;
    }
  }
  if (at >= 0) {
    // skip the block itself and the buffered events we had already taken after it
    let skip = cursor.after;
    let from = at + 1;
    while (skip > 0 && from < events.length) {
      if (buffered(events[from])) skip--;
      from++;
    }
    return events.slice(from);
  }
  // Our block has aged out of the buffer (a long gap): keep only history newer
  // than what we hold. Old reorgs are dropped — replaying one would tear down
  // blocks the client legitimately has.
  return events.filter((e) => {
    if (e.type === "block" || e.type === "sprout") return e.height > cursor.blockHeight;
    return e.type !== "reorg";
  });
}
