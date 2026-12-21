import * as THREE from "three";

/** Puts what one guide tag points at in `out`; false when there is none in view. */
export type TagLocator = (out: THREE.Vector3) => boolean;

/** A scene's pool of like things (crops, coins, paintings), by slot. */
export interface Things<T> {
  readonly count: number;
  /** What stands in slot `i` now, or null. The same thing is always the same object. */
  at(i: number): T | null;
  /** Put the spot a label should name in `out`; returns the thing's size in world units. */
  place(i: number, out: THREE.Vector3): number;
}

/** How far across the screen a new thing may be, and how far one may drift before it is dropped. */
const PICK_EDGE = 0.8;
const KEEP_EDGE = 0.95;
const RETRY_S = 0.5;
/** How much apparent size (size over distance) counts against being off the spot. */
const SIZE_PULL = 4;
/** How many of the best candidates are checked for something standing in front of them. */
const SIGHT_TRIES = 6;
/** A hit this close to the thing is the thing itself, or what it stands against. */
const SIGHT_SLACK = 0.7;

/** Several pools as one. Their counts must not change (a pool's cap, not its fill). */
export function joinThings<T>(...pools: ReadonlyArray<Things<T>>): Things<T> {
  const slot = <R>(i: number, read: (pool: Things<T>, i: number) => R): R => {
    let p = 0;
    while (i >= pools[p].count) i -= pools[p++].count;
    return read(pools[p], i);
  };
  return {
    count: pools.reduce((n, pool) => n + pool.count, 0),
    at: (i) => slot(i, (pool, j) => pool.at(j)),
    place: (i, out) => slot(i, (pool, j) => pool.place(j, out)),
  };
}

/**
 * Makes the locators behind a scene's `locateTag`. `clock` is scene seconds;
 * `blockers` is what can hide a thing, in a scene crowded enough to need it.
 */
export function tagFinder(
  camera: THREE.PerspectiveCamera,
  clock: () => number,
  blockers?: () => THREE.Object3D[]
) {
  const ndc = new THREE.Vector3();
  const inView = (p: THREE.Vector3, edge: number): boolean => {
    ndc.copy(p).project(camera);
    // behind the camera, z projects past the far plane
    return ndc.z <= 1 && Math.abs(ndc.x) <= edge && Math.abs(ndc.y) <= edge;
  };
  const raycaster = new THREE.Raycaster();
  const inSight = (p: THREE.Vector3, solid: THREE.Object3D[]): boolean => {
    const distance = p.distanceTo(camera.position);
    raycaster.set(
      camera.position,
      raycaster.ray.direction.copy(p).sub(camera.position).normalize()
    );
    raycaster.far = distance - SIGHT_SLACK;
    return raycaster.intersectObjects(solid, false).length === 0;
  };

  return {
    /**
     * One matching thing, kept until it goes or leaves the view; then the best
     * one near `near`, the part of the screen (in NDC) this tag prefers. A
     * scene spreads its tags' spots out so they don't all crowd one corner.
     */
    hold<T>(
      things: Things<T>,
      near: readonly [x: number, y: number],
      match: (thing: T) => boolean = () => true
    ): TagLocator {
      let held: { i: number; thing: T } | null = null;
      let retryAt = -Infinity;
      const at = new THREE.Vector3();
      return (out) => {
        if (held && things.at(held.i) === held.thing && match(held.thing)) {
          things.place(held.i, out);
          if (inView(out, KEEP_EDGE)) return true;
        }
        held = null;
        if (clock() < retryAt) return false;
        const best: Array<{ i: number; thing: T; score: number }> = [];
        const keep = blockers ? SIGHT_TRIES : 1;
        for (let i = 0; i < things.count; i++) {
          const thing = things.at(i);
          if (!thing || !match(thing)) continue;
          const size = things.place(i, at);
          if (!inView(at, PICK_EDGE)) continue;
          // a big one up close makes a better example than a speck at the back
          const score =
            Math.hypot(ndc.x - near[0], ndc.y - near[1]) -
            (SIZE_PULL * size) / at.distanceTo(camera.position);
          if (best.length === keep && score >= best[keep - 1].score) continue;
          let rank = best.length;
          while (rank > 0 && best[rank - 1].score > score) rank--;
          best.splice(rank, 0, { i, thing, score });
          if (best.length > keep) best.pop();
        }
        const solid = blockers?.();
        const seen = solid && best.find(({ i }) => (things.place(i, at), inSight(at, solid)));
        held = seen ?? best[0] ?? null;
        if (!held) {
          retryAt = clock() + RETRY_S;
          return false;
        }
        things.place(held.i, out);
        return true;
      };
    },

    /** A fixed spot on the screen, for what fills the sky; only while `when` holds. */
    screen(x: number, y: number, when: () => boolean = () => true): TagLocator {
      return (out) => {
        if (!when()) return false;
        out.set(x, y, 0.5).unproject(camera);
        return true;
      };
    },

    /** Whether a point is comfortably on screen. */
    inView: (p: THREE.Vector3) => inView(p, KEEP_EDGE),
  };
}
export type TagFinder = ReturnType<typeof tagFinder>;

/** Whether tags about how to get around should speak of touch rather than mouse and keys. */
export const TOUCH = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

/** A handle's `locateTag` from one locator per tag id; a tag without one is listed in words. */
export function locateFrom(
  locators: Readonly<Record<string, TagLocator>>
): (id: string, out: THREE.Vector3) => boolean {
  return (id, out) => locators[id]?.(out) ?? false;
}
