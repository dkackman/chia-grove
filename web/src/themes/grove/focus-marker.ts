import * as THREE from "three";
import type { XZ } from "../shared/util.js";

/**
 * A deep-linked block's marker: a soft column of light rising from its
 * cluster, brightest at the ground and fading upward, breathing gently.
 * Additive and unfogged-looking so it reads from anywhere on the orbit; its
 * strength follows the shared FocusTimer level.
 */
export class FocusColumn {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uColor: { value: new THREE.Color(0xc8f4ff) },
    uLevel: { value: 0 },
    uTime: { value: 0 },
  };

  constructor(scene: THREE.Scene) {
    const geometry = new THREE.CylinderGeometry(0.7, 1.2, 12, 24, 1, true);
    geometry.translate(0, 7, 0);
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vFacing;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // 1 where the surface faces the camera, 0 at the silhouette: soft edges
          vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uLevel;
        uniform float uTime;
        varying vec2 vUv;
        varying float vFacing;
        void main() {
          float rise = pow(1.0 - vUv.y, 1.6);           // bright at the ground, gone at the top
          float breathe = 0.8 + 0.2 * sin(uTime * 2.0 - vUv.y * 6.0);
          float soft = pow(vFacing, 2.0);
          gl_FragColor = vec4(uColor * rise * soft * breathe * uLevel * 0.22, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  placeAt(pos: XZ): void {
    this.mesh.position.set(pos.x, 0, pos.z);
  }

  update(level: number, t: number): void {
    this.mesh.visible = level > 0;
    this.uniforms.uLevel.value = level;
    this.uniforms.uTime.value = t;
  }
}
