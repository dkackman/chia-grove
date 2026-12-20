import type { BlockWin } from "@grove/shared";
import { winColor } from "../shared/winners.js";
/** Solari departure-board palette: warm characters on near-black flaps. */
export const BOARD = {
  backdrop: 0x05070a, // room behind the board
  housing: 0x050506, // near-black frame showing through the gaps as recessed slots
  flapFace: 0x3c3c42, // gray flap card (atlas bakes the actual shading in)
  flapText: 0xf2bc1c, // golden-amber characters (the shader's ink color)
  live: 0x3ad17a, // the LIVE indicator
} as const;

/**
 * Ink for a row's TYPE field, by spend kind — the one splash of colour on an
 * otherwise amber board, like the coloured status flap on a station's
 * departures. Pale enough to sit beside the amber, distinct enough to scan a
 * column for "where are the NFTs".
 */
export const KIND_INK = {
  xch: 0x5fdc8f, // Chia green
  cat: 0x63c8f5, // sky
  nft: 0xf78fc4, // rose
  did: 0xb9a2ff, // violet
} as const;

/** `hex` as a multiplier of the amber ink (`flapText`): the grid's per-cell
 *  tint scales the ink, so this is what turns amber into `hex`. Pure. */
export function inkTint(hex: number): [number, number, number] {
  const ch = (v: number, shift: number) => ((v >> shift) & 0xff) / 255;
  return [16, 8, 0].map((s) => ch(hex, s) / ch(BOARD.flapText, s)) as [number, number, number];
}

/**
 * The ink for a block's `▸` marker: the colour of the farm that won the block
 * (its own win is the last of `rewards`), gold for a solo win. Null — plain
 * ink — when the winner isn't known. Pure.
 */
export function blockMarkInk(
  rewards: readonly BlockWin[] | undefined
): [number, number, number] | null {
  const own = rewards?.at(-1);
  return own ? inkTint(winColor(own).getHex()) : null;
}
