import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32 } from "../shared/util.js";

/** Inner edge of the tree ring: just outside the block spiral's last cluster. */
export const TREELINE_INNER = 60;
/** Outer edge: inside the ground disc (radius 70) so no trunk hangs off it. */
export const TREELINE_OUTER = 69;
const TREE_COUNT = 150;

export interface TreeSpec {
  x: number;
  z: number;
  height: number;
  /** canopy radius at its widest tier */
  spread: number;
  rotY: number;
}

/**
 * Seeded placement for the ring of conifers that encloses the meadow. Angles
 * are jittered around an even spacing (so there is never a gap that shows the
 * bare disc edge) and the taller trees sit toward the back of the ring.
 */
export function treeSpecs(count = TREE_COUNT, seed = 0x67726f76): TreeSpec[] {
  const rand = mulberry32(seed);
  const specs: TreeSpec[] = [];
  for (let i = 0; i < count; i++) {
    const angle = ((i + (rand() - 0.5) * 0.9) / count) * Math.PI * 2;
    const depth = rand();
    const radius = TREELINE_INNER + depth * (TREELINE_OUTER - TREELINE_INNER);
    const height = 5.5 + rand() * 8 + depth * 4;
    specs.push({
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      height,
      spread: height * (0.16 + rand() * 0.07),
      rotY: rand() * Math.PI * 2,
    });
  }
  return specs;
}

/** One conifer, base at y = 0: skirts to the ground so no sky shows under the ring. */
function coniferGeometry(spec: TreeSpec): THREE.BufferGeometry {
  const { height: h, spread } = spec;
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(spread * 0.1, spread * 0.16, h * 0.3, 5);
  trunk.translate(0, h * 0.15, 0);
  parts.push(trunk);
  // tiers: [base height, tier height, radius] as fractions of the tree
  const tiers = [
    [0.03, 0.52, 1],
    [0.34, 0.42, 0.74],
    [0.6, 0.4, 0.48],
  ] as const;
  for (const [base, tall, r] of tiers) {
    const cone = new THREE.ConeGeometry(spread * r, h * tall, 7);
    cone.translate(0, h * (base + tall / 2), 0);
    parts.push(cone);
  }
  const tree = mergeGeometries(parts);
  tree.rotateY(spec.rotY);
  tree.translate(spec.x, 0, spec.z);
  return tree;
}

/**
 * The grove itself: a ring of dark conifers around the meadow. Static scenery
 * merged into one draw call. Nearly black under the scene fog, the far side of
 * the ring reads as a tree-line silhouette against the horizon glow and the
 * aurora (and hides the hard edge of the ground disc); the near side is behind
 * the orbiting camera.
 */
export function createTreeline(scene: THREE.Scene): THREE.Mesh {
  const geometry = mergeGeometries(treeSpecs().map(coniferGeometry));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0x0c2a1d, roughness: 1, flatShading: true })
  );
  mesh.raycast = () => {};
  scene.add(mesh);
  return mesh;
}

/** Radius of the mist band: just inside the innermost trunks. */
export const MIST_RADIUS = TREELINE_INNER - 2;
const MIST_HEIGHT = 7;

/**
 * Ground mist pooled along the foot of the tree ring: an open cylinder just
 * inside the trunks, densest just above the ground and thinning upward, in slow drifting
 * banks. It lifts the trees' feet off the meadow — the far ring then reads as
 * trunks standing in haze behind the glade rather than one flat cut-out — and
 * catches a little of the horizon glow. Unfogged (it *is* the haze) and unlit.
 */
export function createMist(scene: THREE.Scene): {
  update(t: number): void;
  /** Weather 0..1: the banks thicken and climb. */
  setWeather(level: number): void;
} {
  const geometry = new THREE.CylinderGeometry(MIST_RADIUS, MIST_RADIUS, MIST_HEIGHT, 96, 1, true);
  geometry.translate(0, MIST_HEIGHT / 2, 0);
  const uniforms = { uTime: { value: 0 }, uWeather: { value: 0 } };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uWeather;
        varying vec2 vUv;
        void main() {
          // u wraps the ring: whole-number frequencies keep the seam invisible
          float a = vUv.x * 6.2831853;
          float banks = 0.55
            + 0.25 * sin(a * 5.0 + uTime * 0.021)
            + 0.14 * sin(a * 13.0 - uTime * 0.034 + 1.7)
            + 0.08 * sin(a * 29.0 + uTime * 0.05 + 4.1);
          // each bank rises to its own height; dense at the ground, gone by the top
          float top = (0.45 + 0.5 * banks) * (1.0 + 0.4 * uWeather);
          float body = 1.0 - smoothstep(0.0, top, vUv.y);
          // ...and feathered into the fogged ground at its foot, or the band's
          // base draws a bright hard rim along the meadow's far edge
          float foot = smoothstep(0.0, 0.22, vUv.y);
          float alpha = body * body * foot * (0.35 + 0.65 * banks) * 0.22 * (1.0 + 1.2 * uWeather);
          gl_FragColor = vec4(vec3(0.12, 0.34, 0.37) * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide, // seen from inside the ring only
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, // premultiplied
      blendDst: THREE.OneMinusSrcAlphaFactor,
    })
  );
  mesh.raycast = () => {};
  mesh.renderOrder = -1; // behind the flora's glows and wisps
  scene.add(mesh);
  return {
    update(t: number): void {
      uniforms.uTime.value = t;
    },
    setWeather(level: number): void {
      uniforms.uWeather.value = level;
    },
  };
}
