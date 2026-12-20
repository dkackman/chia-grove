import * as THREE from "three";

/**
 * The colour of a spend that settled an offer (`SproutEvent.trade`). Coral:
 * apart from the board's kind inks (green, sky, rose, violet) and from the
 * mint and solo golds. Each theme marks the spend's own instance with it.
 */
export const TRADE_INK = 0xff6f4f;

const hsl = { h: 0, s: 0, l: 0 };
new THREE.Color(TRADE_INK).getHSL(hsl);
/** TRADE_INK's hue, for themes that keep their own saturation and lightness. */
export const TRADE_HUE = hsl.h;
