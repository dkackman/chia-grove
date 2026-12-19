import type { BlockEvent, GroveEvent, SproutEvent } from "@grove/shared";

/**
 * Replay: the snapshot's last hour played back as a time-lapse. Pure — the
 * feed owns the clock and the queue; this splits the snapshot and decides
 * what is due.
 */

/** How much history replays, measured back from the newest block. */
export const REPLAY_WINDOW_S = 3600;
/** Time-lapse factor: a 52 s block gap plays in ~1.3 s. */
export const REPLAY_SPEED = 40;
/** Clamp on each step's gap: never stacked on top of each other, never a dead wait. */
export const MIN_GAP_S = 0.4;
export const MAX_GAP_S = 3;
/** A released block is stamped this old, so every theme treats it as live. */
export const LIVE_AGE_S = 5;

export interface ReplayStep {
  /** Seconds after the replay starts. */
  at: number;
  /** The block's own timestamp (unix seconds), for the status line. */
  blockTime: number;
  events: GroveEvent[];
}

/** Ambient and price are current state, not history: never held back. */
const isSticky = (e: GroveEvent): boolean => e.type === "ambient" || e.type === "price";

/**
 * Split a (deduplicated) snapshot into the backdrop, dispatched at once, and
 * one step per block of the replay window. The window is anchored on the
 * newest block, not the clock. Offsets are built from clamped gaps, so a
 * reorg's replacement block (older than its orphan) still moves forward.
 */
export function planReplay(events: GroveEvent[]): { backdrop: GroveEvent[]; steps: ReplayStep[] } {
  const blocks = events.filter((e): e is BlockEvent => e.type === "block");
  if (blocks.length === 0) return { backdrop: [...events], steps: [] };
  const start = Math.max(...blocks.map((b) => b.timestamp)) - REPLAY_WINDOW_S;
  const first = events.findIndex((e) => e.type === "block" && e.timestamp >= start);

  const backdrop: GroveEvent[] = [];
  const steps: ReplayStep[] = [];
  const stepOfLauncher = new Map<string, { step: ReplayStep; index: number }>();
  const backdropFlags: GroveEvent[] = [];
  let prevTime = 0;

  events.forEach((e, i) => {
    if (isSticky(e) || i < first) {
      backdrop.push(e);
      return;
    }
    if (e.type === "block") {
      const at =
        steps.length === 0
          ? 0
          : steps[steps.length - 1].at +
            Math.min(MAX_GAP_S, Math.max(MIN_GAP_S, (e.timestamp - prevTime) / REPLAY_SPEED));
      prevTime = e.timestamp;
      steps.push({ at, blockTime: e.timestamp, events: [e] });
      return;
    }
    const step = steps[steps.length - 1];
    if (e.type === "content-flag") {
      // the verdict is already known: filter the art from its first frame
      const target = stepOfLauncher.get(e.launcherId);
      if (target) {
        const sprout = target.step.events[target.index] as SproutEvent;
        target.step.events[target.index] = { ...sprout, mediaFilter: e.mediaFilter };
      } else {
        backdropFlags.push(e);
      }
      return;
    }
    if (e.type === "sprout" && e.launcherId) {
      stepOfLauncher.set(e.launcherId, { step, index: step.events.length });
    }
    step.events.push(e);
  });

  return { backdrop: [...backdrop, ...backdropFlags], steps };
}

/** A replayed event as released: blocks read as just arrived (the final one
 *  keeps its real time) and lose their stale mempool numbers. */
export function asReplayed(e: GroveEvent, nowS: number, final: boolean): GroveEvent {
  if (e.type !== "block") return e;
  const { mempoolIncluded: _included, mempoolRemaining: _remaining, ...rest } = e;
  return final ? rest : { ...rest, timestamp: Math.max(e.timestamp, nowS - LIVE_AGE_S) };
}

/** Holds the replay's steps and releases them as the clock passes each one. */
export class ReplayGate {
  private elapsed = 0;
  private next = 0;
  private readonly replayCount: number;
  private shownTime: number | null = null;

  constructor(private readonly steps: ReplayStep[]) {
    this.replayCount = steps.length;
  }

  /** Advance by `dt` seconds; returns the events now due, in order. */
  tick(dt: number, nowS: number): GroveEvent[] {
    if (dt > 0) this.elapsed += dt;
    const out: GroveEvent[] = [];
    while (this.next < this.steps.length && this.steps[this.next].at <= this.elapsed) {
      const i = this.next++;
      const step = this.steps[i];
      this.shownTime = step.blockTime;
      if (i < this.replayCount) {
        const final = i === this.replayCount - 1;
        for (const e of step.events) out.push(asReplayed(e, nowS, final));
      } else {
        out.push(...step.events); // live events that arrived during the replay
      }
    }
    return out;
  }

  /** Live events during a replay: ambient, price and content flags pass
   *  (returned); the rest
   *  queue behind the replay as further steps. */
  addLive(events: GroveEvent[]): GroveEvent[] {
    const through: GroveEvent[] = [];
    for (const e of events) {
      if (isSticky(e)) {
        through.push(e);
        continue;
      }
      if (e.type === "content-flag") {
        // never held: art already on screen is filtered now, and a sprout
        // still waiting here is stamped so it lands filtered
        this.stampHeld(e.launcherId, e.mediaFilter);
        through.push(e);
        continue;
      }
      const last = this.steps[this.steps.length - 1];
      if (e.type === "block" || !last || this.next >= this.steps.length) {
        const at = Math.max(this.elapsed, (last?.at ?? 0) + MIN_GAP_S);
        const blockTime = e.type === "block" ? e.timestamp : (last?.blockTime ?? 0);
        this.steps.push({ at, blockTime, events: [e] });
      } else {
        last.events.push(e);
      }
    }
    return through;
  }

  private stampHeld(launcherId: string, mediaFilter: SproutEvent["mediaFilter"]): void {
    for (let i = this.next; i < this.steps.length; i++) {
      const events = this.steps[i].events;
      events.forEach((e, j) => {
        if (e.type === "sprout" && e.launcherId === launcherId) events[j] = { ...e, mediaFilter };
      });
    }
  }

  /** Everything not yet released, unrewritten (lands as quiet history). */
  skip(): GroveEvent[] {
    const rest = this.steps.slice(this.next).flatMap((s) => s.events);
    this.next = this.steps.length;
    return rest;
  }

  get done(): boolean {
    return this.next >= this.steps.length;
  }

  /** The most recently released step's block time. */
  get blockTime(): number | null {
    return this.shownTime;
  }

  get remaining(): number {
    return this.steps.length - this.next;
  }
}

export function readReplayParam(search: string): boolean {
  return new URLSearchParams(search).get("replay") === "1";
}

export function withReplayParam(href: string, on: boolean): string {
  const url = new URL(href);
  if (on) url.searchParams.set("replay", "1");
  else url.searchParams.delete("replay");
  return url.toString();
}
