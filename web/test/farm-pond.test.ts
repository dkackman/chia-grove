import { expect, test } from "vitest";
import { POND, pondDistance, rowZ } from "../src/themes/farm/layout.js";
import { groundHeight, hillHeight } from "../src/themes/farm/terrain.js";
import {
  reedPlacements,
  SHORE_WOBBLE,
  shorePoint,
  waterGeometry,
  WATER_Y,
} from "../src/themes/farm/pond.js";
import { propPlacements } from "../src/themes/farm/props.js";

// The water lies at a fixed height, so the ground must be dead flat under it and
// out past its widest lobe — or the turf pokes through the surface or gapes
// under its edge.
test("the ground is exactly flat under the pond and its shore", () => {
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) {
    for (const inset of [0, 0.5, 1, 1 + SHORE_WOBBLE + 0.1]) {
      const p = shorePoint(a, inset);
      expect(groundHeight(p.x, p.z)).toBe(0);
    }
  }
});

test("the pond sits clear of the field, the camera's drift path and every hill", () => {
  // the camera drifts along z ≈ rowZ(0) + 14 ± 2; the pond's near shore stays behind it
  const nearShore = POND.z - POND.rz * (1 + SHORE_WOBBLE);
  expect(nearShore).toBeGreaterThan(rowZ(0) + 16);
  expect(hillHeight(POND.x, POND.z)).toBe(0);
});

test("the water surface is valid and faces up", () => {
  const geo = waterGeometry();
  const pos = geo.getAttribute("position");
  expect(pos.count).toBeGreaterThan(0);
  for (let i = 0; i < pos.count; i++) expect(pos.getY(i)).toBeCloseTo(WATER_Y, 6);
  const normal = geo.getAttribute("normal");
  for (let i = 0; i < normal.count; i++) expect(normal.getY(i)).toBeGreaterThan(0.99);
});

test("reeds stand on the shore, not out in open water", () => {
  const reeds = reedPlacements();
  expect(reeds.length).toBeGreaterThan(15);
  for (const r of reeds) {
    expect(pondDistance(r.x, r.z)).toBeGreaterThan(0.75);
    expect(pondDistance(r.x, r.z)).toBeLessThan(1.45);
  }
});

test("no boulder, tuft, scrub or bale is scattered into the pond", () => {
  for (const p of propPlacements()) {
    expect(pondDistance(p.x, p.z), `${p.kind} at (${p.x}, ${p.z})`).toBeGreaterThanOrEqual(1.45);
  }
});
