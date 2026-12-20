import * as THREE from "three";
import type { SproutEvent } from "@grove/shared";
import { catColor } from "../shared/cat-color.js";
import { TRADE_INK } from "../shared/trades.js";
import { coinColor } from "./layout.js";

/**
 * A coin's or gem's colour: XCH by amount (`coinColor`), a CAT by its asset
 * (`catColor`), and TRADE_INK for a spend that settled an offer. Writes `out`.
 */
export function spendColor(event: SproutEvent, out: THREE.Color): THREE.Color {
  if (event.trade) return out.setHex(TRADE_INK, THREE.SRGBColorSpace);
  if (event.kind === "cat") {
    const hsl = catColor(event.assetId ?? event.coinId);
    return out.setHSL(hsl.h, 0.85, 0.58, THREE.SRGBColorSpace);
  }
  const [r, g, b] = coinColor(event.amount);
  return out.setRGB(r, g, b, THREE.SRGBColorSpace);
}
