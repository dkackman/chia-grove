import * as THREE from "three";
import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { CropSystem, wheatGeometries } from "../src/themes/farm/crops.js";
import { PASS_SECONDS, Tractor } from "../src/themes/farm/tractor.js";

const sprout = (kind: SproutEvent["kind"], coinId: string, height = 1): SproutEvent => ({
  type: "sprout",
  kind,
  height,
  coinId,
  amount: "1000000000000",
});

test("crops wait for the tractor and plant once it passes", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  // a bare Texture keeps the test off the DOM (no canvas needed)
  const crops = new CropSystem(scene, new THREE.Texture());

  tractor.startRow(0, 0);
  crops.plant(sprout("xch", "00000001" + "00".repeat(28)), 0, 0); // near row start
  crops.plant(sprout("cat", "00000002" + "00".repeat(28)), 0, 100); // near row end
  expect(crops.pendingCount()).toBe(2);

  crops.update(0.2, 0.2, tractor); // tractor barely started
  expect(crops.pendingCount()).toBeGreaterThan(0);

  crops.update(PASS_SECONDS + 0.1, 0.1, tractor); // pass complete
  expect(crops.pendingCount()).toBe(0);
});

function activeHeights(crops: CropSystem): number[] {
  const heights: number[] = [];
  for (const mesh of crops.pickables()) {
    const count = (mesh as THREE.InstancedMesh).count;
    for (let i = 0; i < count; i++) {
      const meta = crops.metaFor(mesh, i);
      if (meta) heights.push(meta.height);
    }
  }
  return heights.sort((a, b) => a - b);
}

test("clearAbove removes planted and pending crops from reorged blocks", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());

  // rows 0-2 are behind the tractor, so these plant immediately
  tractor.startRow(5, 0);
  crops.plant(sprout("xch", "00000001" + "00".repeat(28), 10), 0, 0);
  crops.plant(sprout("nft", "00000002" + "00".repeat(28), 11), 1, 0);
  crops.plant(sprout("cat", "00000003" + "00".repeat(28), 12), 2, 0);
  crops.update(0.01, 0.01, tractor);
  expect(activeHeights(crops)).toEqual([10, 11, 12]);
  const litGlows = () =>
    scene.children.filter((o) => o instanceof THREE.Sprite && o.material.opacity > 0).length;
  expect(litGlows()).toBe(1); // the planted sunflower's glow

  // still queued on the unplowed current row, from a reorged block
  crops.plant(sprout("did", "00000004" + "00".repeat(28), 12), 5, 100);
  expect(crops.pendingCount()).toBe(1);

  crops.clearAbove(11);
  expect(activeHeights(crops)).toEqual([10]);
  expect(crops.pendingCount()).toBe(0);
  expect(litGlows()).toBe(0); // culled sunflower's glow is extinguished
});

test("re-plowing a row harvests it as the tractor passes, then reports the row", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  const harvested: Array<[number, number]> = [];
  crops.onHarvest = (row, count) => harvested.push([row, count]);
  tractor.startRow(9, 0);
  crops.plant(sprout("xch", "00000001" + "00".repeat(28), 10), 0, 0); // row 0, near its start
  crops.plant(sprout("nft", "00000002" + "00".repeat(28), 10), 0, 100); // row 0, near its end
  crops.plant(sprout("cat", "00000003" + "00".repeat(28), 11), 1, 0);
  crops.update(0.01, 0.01, tractor);
  expect(activeHeights(crops)).toEqual([10, 10, 11]);

  // the field wrapped: row 0 is plowed again for a new block. A fresh tractor
  // has no headland route to drive, so the pass starts at once.
  const plow = new Tractor(scene);
  crops.harvestRow(0);
  const start = plow.startRow(0, 100);
  expect(crops.reapingCount()).toBe(2);
  expect(activeHeights(crops)).toEqual([10, 10, 11]); // nothing cut before the plow moves

  crops.update(start + PASS_SECONDS * 0.2, 0.1, plow); // past the near crop only
  expect(activeHeights(crops)).toEqual([10, 11]);
  expect(harvested).toEqual([]);

  crops.update(start + PASS_SECONDS + 0.1, 0.1, plow); // pass complete
  expect(activeHeights(crops)).toEqual([11]);
  expect(crops.reapingCount()).toBe(0);
  expect(harvested).toEqual([[0, 2]]);
  const visibleGlows = scene.children.filter((o) => o instanceof THREE.Sprite && o.visible);
  // the tractors' own sprites are hidden while unused, so any visible sprite
  // would be the cut sunflower's stale glow
  expect(visibleGlows.length).toBe(0);
});

test("a row with nothing standing reports no harvest", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  let harvests = 0;
  crops.onHarvest = () => harvests++;
  crops.harvestRow(3);
  tractor.startRow(3, 0);
  crops.update(PASS_SECONDS + 1, 0.1, tractor);
  expect(harvests).toBe(0);
});

test("crops of the new block sprout behind the plow while the old row is cut ahead of it", () => {
  const scene = new THREE.Scene();
  const first = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  first.startRow(0, 0);
  crops.plant(sprout("xch", "00000001" + "00".repeat(28), 10), 0, 100); // far end
  crops.update(PASS_SECONDS + 1, 0.1, first);

  const plow = new Tractor(scene);
  crops.harvestRow(0);
  const start = plow.startRow(0, 100);
  crops.plant(sprout("xch", "00000002" + "00".repeat(28), 58), 0, 0); // near end, new block
  crops.update(start + PASS_SECONDS * 0.2, 0.1, plow);
  // the new crop is up, the old one at the far end still stands
  expect(activeHeights(crops)).toEqual([10, 58]);
  crops.update(start + PASS_SECONDS + 0.1, 0.1, plow);
  expect(activeHeights(crops)).toEqual([58]);
});

test("a reorged block's crops awaiting harvest leave no bale", () => {
  const scene = new THREE.Scene();
  const first = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  const harvested: Array<[number, number]> = [];
  crops.onHarvest = (row, count) => harvested.push([row, count]);
  first.startRow(0, 0);
  crops.plant(sprout("xch", "00000001" + "00".repeat(28), 10), 0, 0);
  crops.update(PASS_SECONDS + 1, 0.1, first);

  const plow = new Tractor(scene);
  crops.harvestRow(0);
  plow.startRow(0, 100);
  crops.clearAbove(10); // block 10 is orphaned before the plow reaches its crop
  expect(crops.reapingCount()).toBe(0);
  crops.update(100 + PASS_SECONDS + 1, 0.1, plow);
  expect(harvested).toEqual([]);
  expect(activeHeights(crops)).toEqual([]);
});

test("sunflower glows stay hidden until their sunflower is planted", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  const glows = () => scene.children.filter((o) => o instanceof THREE.Sprite && o.visible).length;
  expect(glows()).toBe(0);
  tractor.startRow(5, 0);
  crops.plant(sprout("nft", "00000002" + "00".repeat(28), 11), 1, 0);
  crops.update(0.01, 0.01, tractor);
  expect(glows()).toBe(1);
});

test("a wilt dips only the crops on the recent rows", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  tractor.startRow(9, 0);
  crops.plant(sprout("cat", "00000001" + "00".repeat(28), 10), 0, 0); // old row
  crops.plant(sprout("cat", "00000002" + "00".repeat(28), 17), 7, 0); // recent row
  crops.update(0.01, 0.01, tractor);
  crops.update(5, 0.1, tractor); // fully grown
  crops.wilt(5, [8, 7, 6]);
  expect(crops.wiltingCount()).toBe(1);

  const heightOf = (h: number): number => {
    for (const mesh of crops.pickables()) {
      const m = mesh as THREE.InstancedMesh;
      for (let i = 0; i < m.count; i++) {
        if (crops.metaFor(mesh, i)?.height === h) {
          const matrix = new THREE.Matrix4();
          m.getMatrixAt(i, matrix);
          return new THREE.Vector3().setFromMatrixColumn(matrix, 1).length();
        }
      }
    }
    return NaN;
  };
  const before = [heightOf(10), heightOf(17)];
  crops.update(5.3, 0.1, tractor);
  expect(heightOf(10)).toBeCloseTo(before[0], 5); // old row untouched
  expect(heightOf(17)).toBeLessThan(before[1]); // recent row dips
  crops.update(8, 0.1, tractor); // wilt over: restored
  expect(heightOf(17)).toBeCloseTo(before[1], 5);
});

test("crops on older rows plant immediately", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());

  tractor.startRow(5, 0);
  crops.plant(sprout("nft", "00000003" + "00".repeat(28)), 4, 0);
  crops.update(0.01, 0.01, tractor);
  expect(crops.pendingCount()).toBe(0);
});

const triangles = (g: THREE.BufferGeometry) =>
  (g.index ? g.index.count : g.getAttribute("position").count) / 3;

test("the low-detail wheat is the same three shapes at a fraction of the triangles", () => {
  const full = wheatGeometries();
  const simple = wheatGeometries(true);
  expect(simple.length).toBe(full.length);
  for (let i = 0; i < full.length; i++) {
    expect(triangles(simple[i])).toBeLessThan(triangles(full[i]) / 3);
    // same stems and leans: the bounding boxes match closely, so a swap moves nothing
    full[i].computeBoundingBox();
    simple[i].computeBoundingBox();
    const a = full[i].boundingBox!;
    const b = simple[i].boundingBox!;
    expect(b.min.y).toBeCloseTo(a.min.y, 1);
    expect(b.max.y).toBeCloseTo(a.max.y, 0);
  }
});

test("swapping wheat detail keeps every planted crop in place", () => {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  tractor.startRow(3, 0);
  for (let i = 0; i < 6; i++) {
    crops.plant(sprout("xch", `0000000${i}` + "00".repeat(28)), 0, i);
  }
  crops.update(1, 1, tractor);
  const before = activeHeights(crops);
  expect(before.length).toBe(6);
  const meshes = crops.pickables() as THREE.InstancedMesh[];
  const matrices = meshes.map((m) => Array.from(m.instanceMatrix.array));
  const geometries = meshes.map((m) => m.geometry);

  crops.setSimpleGeometry(true);
  expect(crops.simpleGeometry).toBe(true);
  expect(activeHeights(crops)).toEqual(before);
  meshes.forEach((m, i) => expect(Array.from(m.instanceMatrix.array)).toEqual(matrices[i]));

  crops.setSimpleGeometry(false);
  expect(crops.simpleGeometry).toBe(false);
  meshes.forEach((m, i) => expect(m.geometry).toBe(geometries[i]));
});
