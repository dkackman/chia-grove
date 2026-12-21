import type { GroveEvent } from "@grove/shared";

/** A block older than this is history (the themes' own live gate). */
export const LIVE_AGE_S = 120;

/** Decides whether an event is heard: live blocks, and what follows them. */
export class LiveGate {
  private live = false;

  accept(e: GroveEvent, nowS: number): boolean {
    if (e.type === "block") {
      this.live = nowS - e.timestamp < LIVE_AGE_S;
      return this.live;
    }
    if (e.type === "sprout") return this.live;
    return false;
  }
}
