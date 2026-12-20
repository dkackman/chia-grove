import type { GroveEvent, WireMessage } from "@grove/shared";
import { PROTOCOL_VERSION } from "@grove/shared";
import { protocolAction } from "./protocol-guard.js";
import { DrainQueue, rafScheduler } from "./drain-queue.js";
import { startDemo } from "./demo.js";
import { SeenBlocks } from "./seen-blocks.js";
import { planReplay, readReplayParam, ReplayGate } from "./replay.js";

/** Drives the replay clock: `tick(dt)` once per animation frame (dt in
 *  seconds) until it returns false. Injectable for tests. */
export interface FrameLoop {
  start(tick: (dt: number) => boolean): void;
}

export interface ReplayState {
  playing: boolean;
  /** The most recently released replay block's own time (unix seconds). */
  blockTime: number | null;
  /** Steps still held. */
  remaining: number;
}

const rafFrames: FrameLoop = {
  start(tick) {
    let last: number | undefined;
    const frame = (now: number): void => {
      const dt = last === undefined ? 0 : (now - last) / 1000;
      last = now;
      if (tick(dt)) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },
};

/**
 * "connecting" is only the very first attempt. Once a connection has been lost
 * the feed stays "stale" across every retry until a message arrives again, so
 * the status never flaps between stale and connecting.
 */
export type FeedStatus = "connecting" | "live" | "stale" | "demo";

/** Extra detail for a status: while stale, when the next retry fires
 *  (epoch ms, `Date.now()` clock), or undefined while an attempt is in flight. */
export interface FeedStatusInfo {
  retryAt?: number;
}

// The server publishes an ambient event every poll (~10 s), so two minutes of
// silence means the socket is dead even if the browser hasn't noticed.
const STALE_AFTER_MS = 2 * 60 * 1000;
// On returning to a visible tab, a socket quiet for longer than this is
// presumed dead (e.g. the machine slept) and is replaced straight away.
const RESUME_STALE_MS = 30 * 1000;
// A connection can open without ever completing the Hello handshake (a hung
// reverse proxy, a server that accepted the socket but never wrote). Without
// this, nothing ever arms resetStaleTimer() and onclose never fires either,
// leaving the client stuck on "connecting" forever with no retry.
const HANDSHAKE_TIMEOUT_MS = 10 * 1000;
const RELOAD_KEY = "grove.proto-reloaded";
// Events released per animation frame: ~120 keeps a 10k-event snapshot filling
// in over ~1.5 s at 60 fps while smoothing big live blocks across a few frames.
const DRAIN_BUDGET = 120;
const MIN_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
// A stalled frame (a GC pause, a slow tab) advances the replay at most this far.
const MAX_TICK_S = 0.25;
// A replay that never got a frame (opened in a background tab) still plays
// when first shown, unless it has waited this long: live blocks pile up behind it.
const UNSTARTED_REPLAY_MS = 60_000;

export class GroveFeed {
  private listeners: Array<(event: GroveEvent) => void> = [];
  private statusListeners: Array<(status: FeedStatus, info: FeedStatusInfo) => void> = [];
  private status: FeedStatus | undefined;
  private statusInfo: FeedStatusInfo = {};
  private ws: WebSocket | undefined;
  private staleTimer: number | undefined;
  private retryTimer: number | undefined;
  private retryMs = MIN_RETRY_MS;
  /** Tear down the current socket as lost, without waiting for its onclose. */
  private abandon: () => void = () => {};
  private lastMessageAt = 0;
  private started = false;
  private readonly seen = new SeenBlocks();
  private caughtUpListeners: Array<() => void> = [];
  /** A snapshot has been enqueued and not yet fully drained. */
  private awaitingCaughtUp = false;
  private drainWaiters: Array<() => void> = [];
  private readonly queue = new DrainQueue<GroveEvent>(
    (event) => this.dispatch(event),
    DRAIN_BUDGET,
    rafScheduler
  );

  /** `?replay=1`: the first snapshot is played back rather than drained whole. */
  private replayPending = false;
  private gate: ReplayGate | undefined;
  private replayBegunAt = 0;
  private replayListeners: Array<(state: ReplayState) => void> = [];

  constructor(private readonly frames: FrameLoop = rafFrames) {
    this.queue.onIdle(() => {
      this.fireCaughtUp();
      const waiters = this.drainWaiters;
      this.drainWaiters = [];
      for (const fn of waiters) fn();
    });
  }

  /**
   * Run `fn` once everything queued so far has been dispatched — e.g. from a
   * block listener, after the sprouts that follow that block in its batch.
   * Runs at once when nothing is queued.
   */
  afterDrain(fn: () => void): void {
    if (this.queue.size === 0) fn();
    else this.drainWaiters.push(fn);
  }

  /** True while a snapshot (first, reconnect or demo backlog) is still being dispatched. */
  get catchingUp(): boolean {
    return this.awaitingCaughtUp;
  }

  onEvent(listener: (event: GroveEvent) => void): void {
    this.listeners.push(listener);
  }

  /**
   * Fires each time a snapshot replay (the first one, a reconnect's, or the
   * demo backlog) has been fully dispatched — the scene now holds the history
   * it is going to hold. Live batches never fire it.
   */
  onCaughtUp(listener: () => void): void {
    this.caughtUpListeners.push(listener);
  }

  /** Fires as a replay starts, releases a block, and ends (skipped, finished
   *  or cancelled by a lost connection). */
  onReplay(listener: (state: ReplayState) => void): void {
    this.replayListeners.push(listener);
  }

  get replaying(): boolean {
    return this.gate !== undefined;
  }

  /** End the replay now: everything held lands at once, as quiet history. */
  skipReplay(): void {
    const gate = this.gate;
    if (!gate) return;
    this.queue.enqueue(gate.skip());
    this.endReplay();
  }

  onStatus(listener: (status: FeedStatus, info: FeedStatusInfo) => void): void {
    this.statusListeners.push(listener);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.replayPending = readReplayParam(location.search);
    const demo = new URLSearchParams(location.search).get("demo") === "1";
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        // the frame clock froze while hidden: coming back to a replay that was
        // playing, or one left unstarted too long, jump to live. A link opened
        // in a background tab plays when first shown.
        const gate = this.gate;
        if (gate && (gate.started || Date.now() - this.replayBegunAt > UNSTARTED_REPLAY_MS)) {
          this.skipReplay();
        }
        if (!demo) this.reconnectNow();
      });
    }
    if (demo) {
      this.setStatus("demo");
      // same paths a socket's snapshot/batch messages take below
      startDemo({
        snapshot: (events) => this.enqueueSnapshot(events),
        batch: (events) => this.enqueueLive(events),
      });
      return;
    }
    if (typeof window.addEventListener === "function") {
      window.addEventListener("online", () => this.reconnectNow());
    }
    this.connect();
  }

  /**
   * Skip the backoff wait: called when the network comes back or the tab
   * becomes visible. A socket that's still connecting is left alone; an open
   * one is only replaced if it has gone quiet (likely dead after a sleep).
   */
  private reconnectNow(): void {
    if (this.ws) {
      if (this.lastMessageAt === 0 || Date.now() - this.lastMessageAt <= RESUME_STALE_MS) return;
      this.abandon(); // schedules a retry, which we cut short below
    }
    this.retryMs = MIN_RETRY_MS;
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      this.connect();
    }
  }

  private connect(): void {
    this.retryTimer = undefined;
    // First-ever attempt shows "connecting"; retries stay "stale" (no flapping).
    this.setStatus(
      this.status === undefined || this.status === "connecting" ? "connecting" : "stale"
    );
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.lastMessageAt = 0;

    let handshakeTimer: number | undefined;
    // Runs once per socket, whichever comes first: the browser's close event,
    // or our own decision that the socket is dead (handshake/stale timeout,
    // resume after sleep). For the latter we don't wait for onclose — a
    // half-open socket's close handshake can take minutes to give up.
    const lost = (): void => {
      clearTimeout(handshakeTimer);
      if (this.ws !== ws) return; // a socket we already replaced
      this.ws = undefined;
      ws.onopen = ws.onmessage = ws.onclose = null;
      clearTimeout(this.staleTimer);
      // Drop anything left un-drained from this connection — the reconnect
      // below enqueues a fresh, self-contained Snapshot, which would
      // otherwise land behind these leftovers and get dispatched twice.
      this.queue.clear();
      // and the replay: its unreleased blocks were never recorded as seen, so
      // the reconnect snapshot carries them through the normal path
      if (this.gate) this.endReplay();
      const delay = this.retryMs + Math.random() * 1000;
      this.retryTimer = window.setTimeout(() => this.connect(), delay);
      this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
      this.setStatus("stale", { retryAt: Date.now() + delay });
    };
    this.abandon = () => {
      lost();
      ws.close();
    };

    ws.onopen = () => {
      handshakeTimer = window.setTimeout(() => this.abandon(), HANDSHAKE_TIMEOUT_MS);
    };

    ws.onmessage = (message) => {
      clearTimeout(handshakeTimer);
      let parsed: WireMessage;
      try {
        parsed = JSON.parse(message.data as string) as WireMessage;
      } catch {
        return; // drop a malformed frame rather than throw uncaught in the handler
      }
      if (parsed.type === "hello") this.handleHello(parsed.protocolVersion);
      else if (parsed.type === "snapshot") this.enqueueSnapshot(parsed.events);
      else this.enqueueLive(parsed.events);
      this.lastMessageAt = Date.now();
      this.setStatus("live");
      this.resetStaleTimer();
      this.retryMs = MIN_RETRY_MS;
    };

    // Reconnection is driven entirely by onclose (which always follows a fatal
    // error); this exists only so connection errors leave a diagnostic trail.
    ws.onerror = (event) => console.warn("grove feed socket error", event);
    ws.onclose = lost;
  }

  private enqueueSnapshot(events: GroveEvent[]): void {
    this.awaitingCaughtUp = true;
    let fresh = this.seen.filterSnapshot(events);
    if (this.replayPending) {
      this.replayPending = false;
      const { backdrop, steps } = planReplay(fresh);
      if (steps.length > 0) {
        fresh = backdrop;
        this.startReplay(new ReplayGate(steps));
      }
    }
    this.queue.enqueue(fresh);
    // nothing to drain (a reconnect that brought nothing new): caught up already
    if (this.queue.size === 0) this.fireCaughtUp();
  }

  private enqueueLive(events: GroveEvent[]): void {
    this.queue.enqueue(this.gate ? this.gate.addLive(events) : events);
  }

  private startReplay(gate: ReplayGate): void {
    this.gate = gate;
    this.replayBegunAt = Date.now();
    this.emitReplay();
    this.frames.start((dt) => {
      if (this.gate !== gate) return false; // skipped or cancelled
      const before = gate.remaining;
      const due = gate.tick(Math.min(Math.max(dt, 0), MAX_TICK_S), Date.now() / 1000);
      if (due.length > 0) this.queue.enqueue(due);
      if (gate.done) {
        this.endReplay();
        return false;
      }
      if (gate.remaining !== before) this.emitReplay();
      return true;
    });
  }

  private endReplay(): void {
    this.gate = undefined;
    this.emitReplay();
  }

  private emitReplay(): void {
    const gate = this.gate;
    const state: ReplayState = {
      playing: gate !== undefined,
      blockTime: gate?.blockTime ?? null,
      remaining: gate?.remaining ?? 0,
    };
    for (const listener of this.replayListeners) listener(state);
  }

  private fireCaughtUp(): void {
    if (!this.awaitingCaughtUp) return;
    this.awaitingCaughtUp = false;
    for (const listener of this.caughtUpListeners) listener();
  }

  private dispatch(event: GroveEvent): void {
    this.seen.record(event);
    for (const listener of this.listeners) listener(event);
  }

  /** Reload once if the server's protocol differs from this bundle's. */
  private handleHello(serverProtocol: number): void {
    const already = sessionStorage.getItem(RELOAD_KEY) === "1";
    switch (protocolAction(serverProtocol, PROTOCOL_VERSION, already)) {
      case "reload":
        sessionStorage.setItem(RELOAD_KEY, "1");
        location.reload();
        break;
      case "clear":
        sessionStorage.removeItem(RELOAD_KEY);
        break;
      case "none":
        break;
    }
  }

  /** Notify listeners only when the status (or its retry deadline) changes. */
  private setStatus(status: FeedStatus, info: FeedStatusInfo = {}): void {
    if (status === this.status && info.retryAt === this.statusInfo.retryAt) return;
    this.status = status;
    this.statusInfo = info;
    for (const listener of this.statusListeners) listener(status, info);
  }

  /** No message for STALE_AFTER_MS: close the socket so onclose's retry runs
   *  (the server sends no ping, so a half-open socket would otherwise hang). */
  private resetStaleTimer(): void {
    clearTimeout(this.staleTimer);
    this.staleTimer = window.setTimeout(() => this.abandon(), STALE_AFTER_MS);
  }
}
