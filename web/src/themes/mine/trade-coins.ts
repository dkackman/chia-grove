import * as THREE from "three";
import type { SproutEvent } from "@grove/shared";
import { TRADE_INK } from "../shared/trades.js";
import { MAX_BLOCK_SLOTS } from "./layout.js";
import { SeatMarkers, type MarkerSpec } from "./seat-markers.js";

/** Coins standing at once: two a block over a full spiral (trades are rare). */
export const TRADE_COIN_CAP = MAX_BLOCK_SLOTS * 2;
const RADIUS = 0.38;

/** A traded spend's coin: coral, keyed `trade:<coinId>`; null for any other spend. Pure. */
export function tradeCoinFor(event: SproutEvent): MarkerSpec | null {
  if (!event.trade) return null;
  return { id: `trade:${event.coinId}`, color: new THREE.Color(TRADE_INK), scale: 1.3 };
}

/**
 * A spend that settled an offer, as a coral coin standing on edge on its
 * block's cell. A tint can't mark it here: the grass texture would multiply
 * coral into mud. Its shape keeps it apart from the winner gems, whose hue can
 * be anything.
 */
export class TradeCoins extends SeatMarkers {
  constructor(scene: THREE.Scene) {
    const coin = new THREE.CylinderGeometry(RADIUS, RADIUS, 0.1, 20);
    coin.rotateX(Math.PI / 2); // on edge: the face looks along z
    super(scene, coin, TRADE_COIN_CAP, RADIUS, new THREE.Quaternion());
  }
}
