import { expect, test } from "vitest";
import { project, TagLayout, type Rect } from "../src/guide/layout.js";
import * as THREE from "three";

const PHONE = { w: 390, h: 844 };
const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const tag = (id: string, x: number, y: number) => ({ id, w: 150, h: 24, at: { x, y } });

test("placed tags never overlap each other, a blocked area, or the screen's edge", () => {
  const bar: Rect = { x: 0, y: 0, w: 300, h: 60 };
  const tags = Array.from({ length: 12 }, (_, i) =>
    tag(`t${i}`, 20 + ((i * 97) % 350), 70 + ((i * 61) % 500))
  );
  const placed = [...new TagLayout().update(tags, PHONE, [bar], 0).values()];
  expect(placed.length).toBeGreaterThanOrEqual(8);
  placed.forEach((a, i) => {
    expect(overlap(a, bar)).toBe(false);
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(PHONE.w);
    expect(a.y + a.h).toBeLessThanOrEqual(PHONE.h);
    for (const b of placed.slice(i + 1)) expect(overlap(a, b)).toBe(false);
  });
});

test("when only one fits, the more important tag gets the room", () => {
  const view = { w: 180, h: 60 };
  const placed = new TagLayout().update([tag("first", 90, 50), tag("second", 90, 50)], view, [], 0);
  expect([...placed.keys()]).toEqual(["first"]);
});

test("a tag keeps its side while it fits there, even once a nearer side frees up", () => {
  const layout = new TagLayout();
  const free = new TagLayout().update([tag("a", 200, 300)], PHONE, [], 0).get("a")!;
  const a = layout.update([tag("a", 200, 300)], PHONE, [free], 0).get("a")!;
  expect(a).not.toEqual(free);
  const b = layout.update([tag("a", 201, 300)], PHONE, [], 0.1).get("a")!;
  expect(b.x - a.x).toBeCloseTo(1);
  expect(b.y).toBeCloseTo(a.y);
});

test("something not in view is not placed", () => {
  const placed = new TagLayout().update([{ id: "a", w: 100, h: 20, at: null }], PHONE, [], 0);
  expect(placed.size).toBe(0);
});

test("a tag that lost its place waits a second before it tries again", () => {
  const layout = new TagLayout();
  const everywhere: Rect = { x: 0, y: 0, w: 390, h: 844 };
  const tags = [tag("a", 200, 300)];
  expect(layout.update(tags, PHONE, [everywhere], 0).size).toBe(0);
  expect(layout.update(tags, PHONE, [], 0.5).size).toBe(0);
  expect(layout.update(tags, PHONE, [], 1.1).size).toBe(1);
});

test("a point behind the camera is not in view", () => {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.updateMatrixWorld();
  expect(project(new THREE.Vector3(0, 0, -5), camera, 100, 100)).toEqual({ x: 50, y: 50 });
  expect(project(new THREE.Vector3(0, 0, 5), camera, 100, 100)).toBeNull();
  expect(project(new THREE.Vector3(50, 0, -5), camera, 100, 100)).toBeNull();
});

test("a label keeps off the point another tag names", () => {
  // a's favourite spot, up and to the right, would sit on b's point
  const a = tag("a", 100, 300);
  const b = tag("b", 180, 276);
  const placed = new TagLayout().update([a, b], PHONE, [], 0);
  const r = placed.get("a")!;
  const covers = r.x < 180 && r.x + r.w > 180 && r.y < 276 && r.y + r.h > 276;
  expect(covers).toBe(false);
  expect(placed.has("b")).toBe(true);
});
