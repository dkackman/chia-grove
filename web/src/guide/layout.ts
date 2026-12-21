import * as THREE from "three";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}

/** One label to place: its size, and the screen point it names (null = not in view). */
export interface TagBox {
  id: string;
  w: number;
  h: number;
  at: Point | null;
}

/** Room kept between labels, and between a label and the screen's edge. */
const GAP = 6;
const RETRY_S = 1;
/** Half the size of the clear spot kept around each tag's point. */
const DOT = 6;

// Where a label may sit around its point, nearest first: how far away, and in
// which direction. Above comes first, since things stand on the ground.
const SPOTS: ReadonlyArray<readonly [dx: number, dy: number]> = [28, 56, 92, 140].flatMap((r) =>
  (
    [
      [0.5, -0.87],
      [-0.5, -0.87],
      [0, -1],
      [1, -0.2],
      [-1, -0.2],
      [0.6, 0.8],
      [-0.6, 0.8],
    ] as const
  ).map(([x, y]) => [x * r, y * r] as const)
);

const touches = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP;

/** A label's rect at one spot: its nearest edge or corner faces the point. */
function rectAt(tag: TagBox, at: Point, [dx, dy]: readonly [number, number]): Rect {
  const side = Math.sign(Math.abs(dx) < 1 ? 0 : dx);
  return {
    x: at.x + dx + (side === 0 ? -tag.w / 2 : side < 0 ? -tag.w : 0),
    y: at.y + dy - tag.h / 2,
    w: tag.w,
    h: tag.h,
  };
}

/**
 * Places labels beside the things they name, most important first, with no
 * overlaps. A label holds its side for as long as it still fits there, so a
 * drifting camera doesn't make labels hop; one with nowhere to go is left out
 * (the caller lists it elsewhere) and waits a moment before trying again.
 */
export class TagLayout {
  private readonly spot = new Map<string, number>();
  private readonly retryAt = new Map<string, number>();

  update(
    tags: readonly TagBox[],
    view: { w: number; h: number },
    blocked: readonly Rect[],
    nowS: number
  ): Map<string, Rect> {
    const placed = new Map<string, Rect>();
    const taken = [...blocked];
    const fits = (r: Rect) =>
      r.x >= GAP &&
      r.y >= GAP &&
      r.x + r.w <= view.w - GAP &&
      r.y + r.h <= view.h - GAP &&
      !taken.some((other) => overlaps(r, other));

    // a label over another tag's point would hide what that tag names, so
    // that is a last resort
    const points = tags.flatMap(({ id, at }) =>
      at ? [{ id, x: at.x - DOT, y: at.y - DOT, w: DOT * 2, h: DOT * 2 }] : []
    );
    const clear = (r: Rect, own: string) =>
      fits(r) && !points.some((p) => p.id !== own && touches(r, p));

    for (const tag of tags) {
      if (!tag.at) {
        this.spot.delete(tag.id);
        continue;
      }
      if (nowS < (this.retryAt.get(tag.id) ?? -Infinity)) continue;
      const at = tag.at;
      const rects = SPOTS.map((spot) => rectAt(tag, at, spot));
      const held = this.spot.get(tag.id);
      let index = held !== undefined && clear(rects[held], tag.id) ? held : -1;
      if (index < 0) index = rects.findIndex((r) => clear(r, tag.id));
      if (index < 0) index = held !== undefined && fits(rects[held]) ? held : rects.findIndex(fits);
      if (index < 0) {
        this.spot.delete(tag.id);
        this.retryAt.set(tag.id, nowS + RETRY_S);
        continue;
      }
      this.spot.set(tag.id, index);
      const rect = rects[index];
      placed.set(tag.id, rect);
      taken.push(rect);
    }
    return placed;
  }
}

const ndc = new THREE.Vector3();

/** Where a world point falls on a `w`×`h` screen, or null when it is off it or behind the camera. */
export function project(
  world: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  w: number,
  h: number
): Point | null {
  ndc.copy(world).project(camera);
  // behind the camera, z projects past the far plane
  if (ndc.z > 1 || Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return null;
  return { x: ((ndc.x + 1) / 2) * w, y: ((1 - ndc.y) / 2) * h };
}
