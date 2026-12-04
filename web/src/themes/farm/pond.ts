import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FARM } from "./palette.js";
import { POND } from "./layout.js";
import { mulberry32 } from "../shared/util.js";

/** Fixed seed — the pond must be identical on every reload and every replay. */
const SEED = 0x90d5eed;

/** The water's height. The ground under the pond is exactly zero (terrain.ts),
 *  and this clears the painted landscape overlay (y = 0.02) by enough that the
 *  two never fight at a grazing angle. */
export const WATER_Y = 0.07;

/** How far the shoreline wanders in and out of the nominal ellipse, as a
 *  fraction of its radius at that angle. Exported so tests can bound it. */
export const SHORE_WOBBLE = 0.12;

/** The shoreline's radius scale at angle `a`: a couple of slow lobes, so the
 *  pond reads as dug by nature rather than drawn with a compass. */
export function shoreScale(a: number): number {
  return 1 + SHORE_WOBBLE * (0.6 * Math.sin(2 * a + 0.7) + 0.4 * Math.sin(3 * a - 1.9));
}

/** A point on the shoreline at angle `a`, inset by `inset` (1 = the shore itself). */
export function shorePoint(a: number, inset = 1): { x: number; z: number } {
  const k = shoreScale(a) * inset;
  return { x: POND.x + Math.cos(a) * POND.rx * k, z: POND.z + Math.sin(a) * POND.rz * k };
}

/**
 * The water surface: a fan from the centre to a wobbly shoreline, shaded by
 * vertex colour from deep blue in the middle to a pale, silty edge. Built in
 * world space.
 */
export function waterGeometry(): THREE.BufferGeometry {
  const SEGMENTS = 48;
  const deep = new THREE.Color(FARM.waterDeep);
  const shallow = new THREE.Color(FARM.waterShallow);
  const positions: number[] = [POND.x, WATER_Y, POND.z];
  const colors: number[] = [deep.r, deep.g, deep.b];
  // a mid ring, so the deep-to-shallow gradient holds its colour across most of
  // the surface and only lightens near the edge
  for (const [inset, color] of [
    [0.6, deep.clone().lerp(shallow, 0.25)],
    [1, shallow],
  ] as const) {
    for (let i = 0; i < SEGMENTS; i++) {
      const p = shorePoint((i / SEGMENTS) * Math.PI * 2, inset);
      positions.push(p.x, WATER_Y, p.z);
      colors.push(color.r, color.g, color.b);
    }
  }
  const index: number[] = [];
  const ring = (r: number, i: number) => 1 + r * SEGMENTS + (i % SEGMENTS);
  for (let i = 0; i < SEGMENTS; i++) {
    // counter-clockwise seen from above, so the faces point up
    index.push(0, ring(0, i + 1), ring(0, i));
    index.push(ring(0, i), ring(0, i + 1), ring(1, i + 1));
    index.push(ring(0, i), ring(1, i + 1), ring(1, i));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** One reed clump: a fan of thin blades, some carrying a cattail head. */
function reedClump(rand: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const reed = new THREE.Color(FARM.reed);
  const tail = new THREE.Color(FARM.cattail);
  const paint = (geo: THREE.BufferGeometry, color: THREE.Color) => {
    const flat = geo.toNonIndexed();
    const n = flat.getAttribute("position").count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
    flat.setAttribute("color", new THREE.BufferAttribute(c, 3));
    flat.deleteAttribute("uv");
    return flat;
  };
  const blades = 4 + Math.floor(rand() * 4);
  for (let i = 0; i < blades; i++) {
    const h = 0.9 + rand() * 0.9;
    const lean = (rand() - 0.5) * 0.5;
    const yaw = rand() * Math.PI * 2;
    const shade = reed.clone().multiplyScalar(0.8 + rand() * 0.35);
    const blade = new THREE.ConeGeometry(0.055, h, 3);
    blade.translate(0, h / 2, 0);
    blade.rotateZ(lean);
    blade.rotateY(yaw);
    parts.push(paint(blade, shade));
    if (rand() < 0.4) {
      // a cattail: a brown sausage most of the way up its own stem
      const head = new THREE.CylinderGeometry(0.06, 0.06, 0.26, 5);
      head.translate(0, h * 0.8, 0);
      head.rotateZ(lean);
      head.rotateY(yaw);
      parts.push(paint(head, tail));
    }
  }
  return mergeGeometries(parts);
}

export interface ReedPlacement {
  x: number;
  z: number;
  s: number;
}

/**
 * Reed clumps around the shore, thickest on the far (south) bank and thin on
 * the field side so the water stays visible from across the field. Pure, so a
 * test can check none of them stands in open water.
 */
export function reedPlacements(): ReedPlacement[] {
  const rand = mulberry32(SEED);
  const out: ReedPlacement[] = [];
  const COUNT = 90;
  for (let i = 0; i < COUNT; i++) {
    const a = rand() * Math.PI * 2;
    // sin(a) > 0 is the far bank (+z, away from the field)
    const keep = 0.25 + 0.75 * Math.max(0, Math.sin(a));
    const ri = rand();
    const rs = rand();
    if (rand() > keep) continue;
    const p = shorePoint(a, 0.94 + ri * 0.16);
    out.push({ x: p.x, z: p.z, s: 0.7 + rs * 0.6 });
  }
  return out;
}

/** The pond: water, reeds and cattails, a few lily pads and shore stones. Static. */
export function createPond(scene: THREE.Scene): void {
  const rand = mulberry32(SEED ^ 0x5a5a);

  const water = new THREE.Mesh(
    waterGeometry(),
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.12,
      metalness: 0.1,
      // still water mostly shows the sky: a cool emissive lift keeps it from
      // reading as a dark hole when the sun is behind the viewer
      emissive: FARM.waterGlow,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
  );
  scene.add(water);

  const reeds = reedPlacements().map(({ x, z, s }) => {
    const clump = reedClump(rand);
    clump.scale(s, s, s);
    clump.translate(x, 0, z);
    return clump;
  });

  // lily pads: flat green discs with a notch, floating on the deeper water
  const lily = new THREE.Color(FARM.lilyPad);
  for (let i = 0; i < 9; i++) {
    const a = rand() * Math.PI * 2;
    const p = shorePoint(a, 0.35 + rand() * 0.45);
    const r = 0.22 + rand() * 0.16;
    const pad = new THREE.CircleGeometry(r, 9, 0.5, Math.PI * 2 - 0.5).toNonIndexed();
    pad.rotateX(-Math.PI / 2);
    pad.rotateY(rand() * Math.PI * 2);
    pad.translate(p.x, WATER_Y + 0.015, p.z);
    const shade = lily.clone().multiplyScalar(0.85 + rand() * 0.3);
    const n = pad.getAttribute("position").count;
    const c = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) c.set([shade.r, shade.g, shade.b], k * 3);
    pad.setAttribute("color", new THREE.BufferAttribute(c, 3));
    pad.deleteAttribute("uv");
    reeds.push(pad);
  }

  scene.add(
    new THREE.Mesh(
      mergeGeometries(reeds),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.85,
        flatShading: true,
        side: THREE.DoubleSide,
      })
    )
  );

  // a few stones on the near bank, half sunk, where cattle would come to drink
  const stones: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (rand() - 0.5) * 2.2; // the field side (−z)
    const p = shorePoint(a, 1.02 + rand() * 0.12);
    const s = 0.25 + rand() * 0.35;
    const stone = new THREE.IcosahedronGeometry(s, 0);
    stone.scale(1.3, 0.6, 1);
    stone.rotateY(rand() * Math.PI);
    stone.translate(p.x, s * 0.15, p.z);
    stones.push(stone);
  }
  scene.add(
    new THREE.Mesh(
      mergeGeometries(stones),
      new THREE.MeshStandardMaterial({ color: FARM.rock, roughness: 1, flatShading: true })
    )
  );
}
