import * as THREE from "three";
import { expect, test } from "vitest";
import { BALE_CAP, Bales, baleScale } from "../src/themes/farm/bales.js";
import { BALE_X, FIELD, baleSpot, rowDirection, rowZ } from "../src/themes/farm/layout.js";
import { propPlacements } from "../src/themes/farm/props.js";
import { EDGE_X, TURN_OUT } from "../src/themes/farm/tractor.js";

test("a bale lands off the end the tractor leaves the row by, clear of its turn", () => {
  for (let row = 0; row < FIELD.rows; row++) {
    const { x, z } = baleSpot(row);
    expect(Math.sign(x)).toBe(rowDirection(row));
    expect(z).toBe(rowZ(row));
    // the biggest bale's near side stays outside the headland turn's swing
    expect(Math.abs(x) - 0.62 * baleScale(1e6)).toBeGreaterThan(EDGE_X + TURN_OUT);
  }
  expect(BALE_X).toBeGreaterThan(FIELD.rowLength / 2);
});

test("neighbouring bales on one side do not overlap", () => {
  const biggest = 0.62 * 2 * baleScale(1e6);
  expect(Math.abs(baleSpot(0).z - baleSpot(2).z)).toBeGreaterThan(biggest);
});

test("no boulder, scrub or scenery bale stands where a harvest bale lands", () => {
  const solid = propPlacements().filter((p) => p.kind !== "tuft");
  for (let row = 0; row < FIELD.rows; row++) {
    const spot = baleSpot(row);
    for (const p of solid) expect(Math.hypot(p.x - spot.x, p.z - spot.z)).toBeGreaterThan(1.4);
  }
});

test("bale size grows with the harvest, within bounds", () => {
  expect(baleScale(0)).toBeCloseTo(0.7);
  expect(baleScale(1)).toBeGreaterThan(baleScale(0));
  expect(baleScale(40)).toBeGreaterThan(baleScale(5));
  expect(baleScale(120)).toBeCloseTo(1.2);
  expect(baleScale(5000)).toBeCloseTo(1.2);
});

test("a bale drops, settles at its size and stands", () => {
  const bales = new Bales(new THREE.Scene(), new THREE.Texture());
  expect(bales.sizeAt(4, 0)).toBe(0);
  bales.drop(4, 30, 10);
  expect(bales.sizeAt(4, 10)).toBe(0);
  expect(bales.sizeAt(4, 10.2)).toBeGreaterThan(0);
  expect(bales.sizeAt(4, 20)).toBeCloseTo(baleScale(30));
  expect(bales.standingRows()).toEqual([4]);
  bales.update(20);
});

test("an empty harvest, or a row off the field, drops nothing", () => {
  const bales = new Bales(new THREE.Scene(), new THREE.Texture());
  bales.drop(4, 0, 1);
  bales.drop(-1, 10, 1);
  bales.drop(FIELD.rows, 10, 1);
  expect(bales.standingRows()).toEqual([]);
});

test("past the cap the oldest bale is carted off", () => {
  const bales = new Bales(new THREE.Scene(), new THREE.Texture());
  for (let row = 0; row < BALE_CAP; row++) expect(bales.drop(row, 10, row)).toBeNull();
  expect(bales.drop(BALE_CAP, 10, 100)).toBe(0);
  expect(bales.standingRows()).toEqual(Array.from({ length: BALE_CAP }, (_, i) => i + 1));
  expect(bales.sizeAt(0, 100)).toBeGreaterThan(0); // still leaving
  bales.update(100.3);
  expect(bales.sizeAt(0, 100.3)).toBeGreaterThan(0);
  bales.update(102);
  expect(bales.sizeAt(0, 102)).toBe(0); // gone, slot freed
});

test("a row harvested again replaces its bale without growing the pile", () => {
  const bales = new Bales(new THREE.Scene(), new THREE.Texture());
  bales.drop(2, 5, 0);
  bales.drop(7, 5, 1);
  bales.drop(2, 100, 2);
  expect(bales.standingRows()).toEqual([7, 2]);
  expect(bales.sizeAt(2, 50)).toBeCloseTo(baleScale(100));
});

test("reduced motion places and removes bales without animation", () => {
  const bales = new Bales(new THREE.Scene(), new THREE.Texture());
  bales.drop(1, 20, 5, true);
  expect(bales.sizeAt(1, 5)).toBeCloseTo(baleScale(20));
  for (let row = 2; row < 2 + BALE_CAP; row++) bales.drop(row, 20, 6, true);
  expect(bales.sizeAt(1, 6)).toBe(0);
});
