import * as THREE from "three";
import type { BlockWin } from "@grove/shared";

/**
 * Who won a block, for every theme. A win names a farm by its reward puzzle
 * hashes; solo means the farmer keeps the pool reward too. The pool hash is
 * usually a plot NFT's own singleton, so it identifies a farm, never a pool —
 * nothing here names a pool.
 */

/** Gold, for the rare solo win. */
export const SOLO_GOLD = 0xf2c14e;

export const isSolo = (w: BlockWin): boolean => w.farmer === w.pool;

/** A short, ASCII id for the farm: the farmer hash's first 6 hex. */
export const farmId = (w: BlockWin): string => w.farmer.slice(0, 6);

/** Gold for solo; otherwise a hue stable per farm (by its pool hash). */
export function winColor(w: BlockWin): THREE.Color {
  if (isSolo(w)) return new THREE.Color(SOLO_GOLD);
  const hue = (parseInt(w.pool.slice(0, 6), 16) || 0) / 0xffffff;
  return new THREE.Color().setHSL(hue, 0.55, 0.6);
}

/**
 * One line of text for a block's winners: `won by 9fbde1 · solo` for one,
 * `3 blocks won · 2 farms · 1 solo` for more (the solo part only when there is
 * one). Empty when the winners aren't known.
 */
export function winnersLine(rewards: readonly BlockWin[] | undefined): string {
  if (!rewards?.length) return "";
  if (rewards.length === 1) {
    const w = rewards[0]!;
    return `won by ${farmId(w)}${isSolo(w) ? " · solo" : ""}`;
  }
  const farms = new Set(rewards.map((w) => w.pool)).size;
  const solos = rewards.filter(isSolo).length;
  const parts = [`${rewards.length} blocks won`, `${farms} farm${farms === 1 ? "" : "s"}`];
  if (solos > 0) parts.push(`${solos} solo`);
  return parts.join(" · ");
}
