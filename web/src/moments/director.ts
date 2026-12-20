import type { GroveEvent, MomentEvent } from "@grove/shared";

/** Moment kinds this client can play; others are ignored (the wire's `kind` is open). */
export const KNOWN_MOMENTS: ReadonlySet<string> = new Set(["whale", "fees", "mint-wave"]);

/** A block is live under this age, the themes' own rule (not replay.ts's 5 s). */
const LIVE_S = 120;
/** At least this long between any two beats. */
export const COOLDOWN_S = 60;
/** At least this long between two beats of the same kind (a fee storm isn't news every minute). */
export const KIND_COOLDOWN_S = 600;

/**
 * Decides which moments play. A moment plays only straight after its own live
 * block, outside a snapshot drain (so history on a connect, a reconnect or a
 * replay's backdrop never beats; a replay's window steps do), once per block,
 * and outside the cooldowns. Pure: the caller passes the clock and the feed's
 * `catchingUp`.
 */
export class MomentDirector {
  private block: { height: number; live: boolean } | null = null;
  private playedHeight: number | null = null;
  private lastAt = -Infinity;
  private readonly lastOfKind = new Map<string, number>();

  accept(e: GroveEvent, nowS: number, catchingUp: boolean): MomentEvent | null {
    if (e.type === "block") {
      this.block = { height: e.height, live: !catchingUp && nowS - e.timestamp < LIVE_S };
      return null;
    }
    if (e.type !== "moment" || catchingUp) return null;
    if (!KNOWN_MOMENTS.has(e.kind)) return null;
    const block = this.block;
    if (!block || !block.live || block.height !== e.height) return null;
    if (this.playedHeight === e.height) return null;
    if (nowS - this.lastAt < COOLDOWN_S) return null;
    if (nowS - (this.lastOfKind.get(e.kind) ?? -Infinity) < KIND_COOLDOWN_S) return null;
    this.playedHeight = e.height;
    this.lastAt = nowS;
    this.lastOfKind.set(e.kind, nowS);
    return e;
  }
}
