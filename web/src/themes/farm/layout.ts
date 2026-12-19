import { mulberry32, type XZ } from "../shared/util.js";

export const FIELD = {
  rows: 48,
  rowLength: 44, // x extent
  rowSpacing: 0.85, // z gap between rows
  plantSpacing: 0.38,
} as const;

export const ROW_CAPACITY = Math.floor(FIELD.rowLength / FIELD.plantSpacing);

/** Width of a soil strip across the row. Nearly the full row pitch, so plowed
 *  rows read as one worked field with a dark furrow between beds. */
export const STRIP_WIDTH = FIELD.rowSpacing * 0.94;

/** Cross-row offset (fraction of STRIP_WIDTH) for each lap of an overflowing
 *  row: the first lap runs down the bed's centre line, later laps alternate
 *  either side of it so a busy block fills the bed instead of stacking. */
const LAP_Z = [0, 0.25, -0.25, 0.125, -0.125, 0.3, -0.3] as const;

/** Where the `lap`-th pass along an overflowing row sits: a z offset across
 *  the bed and a half-spacing x stagger on odd laps. Exported for testing. */
export function lapOffset(lap: number): { dx: number; dz: number } {
  return {
    dx: lap % 2 === 1 ? FIELD.plantSpacing / 2 : 0,
    dz: LAP_Z[lap % LAP_Z.length] * STRIP_WIDTH,
  };
}

/** Rows centered on z=0; row 0 nearest the camera (+z), later rows toward the barn (−z). */
export function rowZ(row: number): number {
  return ((FIELD.rows - 1) / 2) * FIELD.rowSpacing - row * FIELD.rowSpacing;
}

/** Serpentine: even rows plant left→right (+1), odd rows right→left (−1). */
export function rowDirection(row: number): 1 | -1 {
  return row % 2 === 0 ? 1 : -1;
}

/**
 * Where the i-th spend of a block lands. Busy blocks overflow the row and
 * wrap back along it in further laps, each offset across the bed (crowded rows
 * read as dense blocks, without crops stacking on one another). Jitter is seeded
 * from the coin id so replayed snapshots place crops identically.
 */
export function plantPosition(row: number, indexInRow: number, coinIdHex: string): XZ {
  const rand = mulberry32(parseInt(coinIdHex.slice(0, 8), 16));
  const lap = lapOffset(Math.floor(indexInRow / ROW_CAPACITY));
  const along = (indexInRow % ROW_CAPACITY) * FIELD.plantSpacing + lap.dx;
  const x = rowDirection(row) * (-FIELD.rowLength / 2 + along) + (rand() - 0.5) * 0.22;
  const z = rowZ(row) + lap.dz + (rand() - 0.5) * 0.3;
  return { x, z };
}

/** Radius of the turf disc. Past this, a prop floats over open sky. It lives here
 *  rather than in terrain.ts so that terrain.ts and landscape.ts — which both need
 *  it — do not have to import each other. */
export const TURF_RADIUS = 140;

/**
 * The pond out past the field's near fence: an ellipse [x, z, rx, rz]. The
 * ground is flattened to exactly zero under it and around its shore (see
 * `damp`), so the water can lie at a fixed height like everything on the farm.
 */
export const POND = { x: 9, z: 47, rx: 9, rz: 5.4 } as const;

/** Elliptical distance from the pond's centre: 1 on its nominal shoreline. */
export function pondDistance(x: number, z: number): number {
  return Math.hypot((x - POND.x) / POND.rx, (z - POND.z) / POND.rz);
}

/**
 * How far from the field's centre line a harvest bale lands: just past the
 * swing of the tractor's headland turn (tractor.ts: EDGE_X + TURN_OUT = 25.3).
 */
export const BALE_X = FIELD.rowLength / 2 + 4.6;

/**
 * Where a row's harvest bale lands (bales.ts): off the end the tractor leaves
 * the row by. Rows alternate direction, so bales on one side are two rows
 * (1.7) apart — room for a full-size bale each. Lives here so props.ts can
 * keep its scatter off these spots without importing bales.ts.
 */
export function baleSpot(row: number): XZ {
  return { x: rowDirection(row) * BALE_X, z: rowZ(row) };
}

/** Whether (x, z) is within `clearance` of any row's harvest-bale spot. */
export function nearBaleSpot(x: number, z: number, clearance: number): boolean {
  if (Math.abs(Math.abs(x) - BALE_X) > clearance) return false;
  return z < rowZ(0) + clearance && z > rowZ(FIELD.rows - 1) - clearance;
}
