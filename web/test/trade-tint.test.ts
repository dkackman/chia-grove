import * as THREE from "three";
import { expect, test, vi } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { TRADE_HUE, TRADE_INK } from "../src/themes/shared/trades.js";

// glowTexture draws on a <canvas>; the node test env has no DOM
vi.mock("../src/themes/shared/textures.js", () => ({ glowTexture: () => new THREE.Texture() }));

const { FloraSystem } = await import("../src/themes/grove/flora.js");
const { CropSystem } = await import("../src/themes/farm/crops.js");
const { Tractor, PASS_SECONDS } = await import("../src/themes/farm/tractor.js");
const { spendColor } = await import("../src/themes/timelord/spend-color.js");

const spend = (kind: SproutEvent["kind"], trade: boolean): SproutEvent => ({
  type: "sprout",
  kind,
  height: 1,
  coinId: "3a5c9e01" + "7b".repeat(28),
  amount: "200001000",
  assetId: kind === "cat" ? "cc".repeat(32) : undefined,
  ...(trade ? { trade: true } : {}),
});

/** The colour of the one planted instance across `meshes`. */
function plantedColor(meshes: THREE.Object3D[]): THREE.Color {
  for (const m of meshes) {
    const mesh = m as THREE.InstancedMesh;
    if (mesh.count > 0 && mesh.instanceColor) {
      const c = new THREE.Color();
      mesh.getColorAt(mesh.count - 1, c);
      return c;
    }
  }
  throw new Error("nothing planted");
}
const hue = (c: THREE.Color) => c.getHSL({ h: 0, s: 0, l: 0 }).h;

test("grove: a traded XCH blade and CAT mushroom wear the trade hue; plain ones don't", () => {
  for (const kind of ["xch", "cat"] as const) {
    const plain = new FloraSystem(new THREE.Scene());
    plain.plant(spend(kind, false), { x: 0, z: 0 }, 0);
    const traded = new FloraSystem(new THREE.Scene());
    traded.plant(spend(kind, true), { x: 0, z: 0 }, 0);
    expect(hue(plantedColor(traded.pickables()))).toBeCloseTo(TRADE_HUE, 2);
    expect(Math.abs(hue(plantedColor(plain.pickables())) - TRADE_HUE)).toBeGreaterThan(0.05);
  }
});

test("grove: a traded blade is red-dominant (the shader's trade test); plain grass never is", () => {
  const traded = new FloraSystem(new THREE.Scene());
  traded.plant(spend("xch", true), { x: 0, z: 0 }, 0);
  const c = plantedColor(traded.pickables());
  expect(c.r).toBeGreaterThan(c.g);
  for (let i = 0; i < 200; i++) {
    const plain = new FloraSystem(new THREE.Scene());
    const e = spend("xch", false);
    e.coinId = (i * 2654435761).toString(16).padStart(16, "0").slice(-16).repeat(4);
    plain.plant(e, { x: 0, z: 0 }, 0);
    const p = plantedColor(plain.pickables());
    expect(p.r).toBeLessThan(p.g);
  }
});

test("farm: traded wheat and gourds wear the trade hue", () => {
  for (const kind of ["xch", "cat"] as const) {
    const scene = new THREE.Scene();
    const tractor = new Tractor(scene);
    const crops = new CropSystem(scene, new THREE.Texture());
    tractor.startRow(0, 0);
    crops.plant(spend(kind, true), 0, 0);
    crops.update(PASS_SECONDS + 0.1, 0.1, tractor);
    expect(hue(plantedColor(crops.pickables()))).toBeCloseTo(TRADE_HUE, 2);
  }
});

test("timelord: a traded coin or gem is TRADE_INK; a plain one keeps its colour", () => {
  const want = new THREE.Color().setHex(TRADE_INK, THREE.SRGBColorSpace);
  for (const kind of ["xch", "cat"] as const) {
    expect(spendColor(spend(kind, true), new THREE.Color()).equals(want)).toBe(true);
    expect(spendColor(spend(kind, false), new THREE.Color()).equals(want)).toBe(false);
  }
});
