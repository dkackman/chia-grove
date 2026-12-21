import * as THREE from "three";
import { expect, test } from "vitest";
import { joinThings, tagFinder, type Things } from "../src/themes/shared/tags.js";

interface Thing {
  x: number;
  size: number;
  kind: string;
}

/** A row of things at z = 0, seen from z = 10 by a camera looking straight at x = 0. */
function scene(things: Array<Thing | null>) {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  camera.position.set(0, 0, 10);
  camera.updateMatrixWorld();
  const pool: Things<Thing> = {
    get count() {
      return things.length;
    },
    at: (i) => things[i],
    place: (i, out) => {
      out.set(things[i]!.x, 0, 0);
      return things[i]!.size;
    },
  };
  const clock = { t: 0 };
  return { camera, pool, clock, find: tagFinder(camera, () => clock.t) };
}
const thing = (x: number, size = 1, kind = "a"): Thing => ({ x, size, kind });

test("points at the matching thing nearest the asked-for part of the screen", () => {
  const { pool, find } = scene([thing(-2), thing(2), thing(2.2, 1, "b")]);
  const out = new THREE.Vector3();
  expect(find.hold(pool, [0.4, 0])(out)).toBe(true);
  expect(out.x).toBe(2);
  expect(find.hold(pool, [-0.5, 0], (th) => th.kind === "b")(out)).toBe(true);
  expect(out.x).toBe(2.2);
  expect(find.hold(pool, [0, 0], (th) => th.kind === "c")(out)).toBe(false);
});

test("a much bigger thing beats a slightly nearer one", () => {
  const { pool, find } = scene([thing(0, 0.1), thing(0.5, 3)]);
  const out = new THREE.Vector3();
  find.hold(pool, [0, 0])(out);
  expect(out.x).toBe(0.5);
});

test("stays on its thing while a better one turns up, and follows it", () => {
  const things = [thing(-2)];
  const { pool, find } = scene(things);
  const locate = find.hold(pool, [0, 0]);
  const out = new THREE.Vector3();
  locate(out);
  things.push(thing(0));
  things[0]!.x = -1.5;
  expect(locate(out)).toBe(true);
  expect(out.x).toBe(-1.5);
});

test("a slot reused for another thing is not the held one", () => {
  const things = [thing(1), thing(0)];
  const { pool, find } = scene(things);
  const locate = find.hold(pool, [0.2, 0]);
  const out = new THREE.Vector3();
  locate(out);
  expect(out.x).toBe(1);
  things[0] = thing(-2);
  locate(out);
  expect(out.x).toBe(0);
});

test("lets go of a thing that leaves the view or stops matching, and searches at most twice a second", () => {
  const things = [thing(0)];
  const { pool, find, clock } = scene(things);
  const locate = find.hold(pool, [0, 0], (th) => th.kind === "a");
  const out = new THREE.Vector3();
  expect(locate(out)).toBe(true);
  things[0]!.x = 30;
  expect(locate(out)).toBe(false);
  things[0]!.x = 0;
  clock.t = 0.4;
  expect(locate(out)).toBe(false);
  clock.t = 0.6;
  expect(locate(out)).toBe(true);
  things[0]!.kind = "b";
  expect(locate(out)).toBe(false);
});

test("joined pools read as one", () => {
  const a = scene([thing(-1), null]);
  const b = scene([thing(1)]);
  const both = joinThings(a.pool, b.pool);
  const out = new THREE.Vector3();
  expect(both.count).toBe(3);
  expect([0, 1, 2].map((i) => both.at(i)?.x ?? null)).toEqual([-1, null, 1]);
  both.place(2, out);
  expect(out.x).toBe(1);
});

test("a screen spot stays put on screen, and only while it applies", () => {
  const { camera, find } = scene([]);
  let raining = false;
  const locate = find.screen(-0.3, 0.6, () => raining);
  const out = new THREE.Vector3();
  expect(locate(out)).toBe(false);
  raining = true;
  camera.position.set(5, 3, 2);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  expect(locate(out)).toBe(true);
  out.project(camera);
  expect(out.x).toBeCloseTo(-0.3);
  expect(out.y).toBeCloseTo(0.6);
});

test("prefers a thing in plain sight to a better one behind something", () => {
  const { camera, pool } = scene([thing(0), thing(2)]);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
  wall.position.set(0, 0, 5);
  wall.updateMatrixWorld();
  const out = new THREE.Vector3();
  const blockers: THREE.Object3D[] = [wall];
  const find = () =>
    tagFinder(
      camera,
      () => 0,
      () => blockers
    ).hold(
      pool,
      [0, 0]
    )(out);
  expect(find()).toBe(true);
  expect(out.x).toBe(2);

  // everything hidden: still better to point at the best one than at nothing
  wall.scale.set(50, 50, 1);
  wall.updateMatrixWorld();
  expect(find()).toBe(true);
  expect(out.x).toBe(0);
});
