import type { AmbientEvent, GroveEvent, Hello, Batch, PriceEvent } from "@grove/shared";
import { PRICE_STALE_SECONDS } from "@grove/shared";
import { PROTOCOL_VERSION } from "@grove/shared";
import type { RingBuffer } from "./ring-buffer.js";
import { log } from "../logger.js";

const SOFT_LIMIT = 64 * 1024;
const HARD_LIMIT = 1024 * 1024;
const OPEN = 1;

/** Minimal surface of the ws WebSocket used by the hub (test seam). */
export interface WireSocket {
  send(data: string): void;
  close(): void;
  terminate(): void;
  readonly bufferedAmount: number;
  readonly readyState: number;
}

export class Hub {
  private clients = new Set<WireSocket>();
  private lastAmbient: AmbientEvent | null = null;
  private lastPrice: PriceEvent | null = null;

  constructor(
    private readonly buffer: RingBuffer<GroveEvent>,
    private readonly appVersion: string,
    /** `onHistory` sees every published history event (not ambient or price) —
     *  the persistent history's feed. */
    private readonly opts: { onHistory?: (events: GroveEvent[]) => void } = {}
  ) {}

  /** Put history restored from disk back in the buffer: no send, no record. */
  restore(events: GroveEvent[]): void {
    for (const event of events) this.buffer.push(event);
  }

  /**
   * Drop the whole history (a gap too long to backfill) and tell connected
   * clients to drop theirs: a reorg from height 0 invalidates every block.
   */
  forget(): void {
    this.buffer.clear();
    this.publish([{ type: "reorg", forkHeight: 0 }]);
  }

  add(socket: WireSocket): void {
    if (socket.readyState !== OPEN) return;
    const hello: Hello = {
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      appVersion: this.appVersion,
    };
    socket.send(JSON.stringify(hello));
    const events: GroveEvent[] = this.buffer.snapshot();
    if (this.lastAmbient) events.push(this.lastAmbient);
    // a quote left over from a long price-API outage would read as current
    const price = this.lastPrice;
    if (price && Date.now() / 1000 - price.at <= PRICE_STALE_SECONDS) events.push(price);
    socket.send(JSON.stringify({ type: "snapshot", events }));
    this.clients.add(socket);
  }

  remove(socket: WireSocket): void {
    this.clients.delete(socket);
  }

  get size(): number {
    return this.clients.size;
  }

  publish(events: GroveEvent[]): void {
    if (events.length === 0) return;
    const history: GroveEvent[] = [];
    for (const event of events) {
      // ambient and price are sticky state, not history: only the latest rides
      // along in a new client's snapshot, so they never crowd the ring buffer
      if (event.type === "ambient") this.lastAmbient = event;
      else if (event.type === "price") this.lastPrice = event;
      else {
        this.buffer.push(event);
        history.push(event);
      }
    }
    if (history.length > 0) this.opts.onHistory?.(history);
    // One framed message per publish call (one stringify, one send per client).
    // Ambient/price are published on their own and stay droppable under
    // backpressure; block/reorg batches are only dropped by terminating a dead socket.
    const batch: Batch = { type: "batch", events };
    const data = JSON.stringify(batch);
    const droppable = events.every((e) => e.type === "ambient" || e.type === "price");
    for (const socket of [...this.clients]) {
      if (socket.readyState !== OPEN || socket.bufferedAmount > HARD_LIMIT) {
        log.warn(
          { clients: this.clients.size, buffered: socket.bufferedAmount },
          "ws: client terminated (buffer overflow)"
        );
        socket.terminate();
        this.clients.delete(socket);
        continue;
      }
      if (droppable && socket.bufferedAmount > SOFT_LIMIT) continue;
      socket.send(data);
    }
  }
}
