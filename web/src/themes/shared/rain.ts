import * as THREE from "three";
import { mulberry32 } from "./util.js";

export interface RainOptions {
  /** Most drops drawn (intensity 1, full quality). */
  cap: number;
  color: number;
  /** Streak width and length, world units. */
  width: number;
  length: number;
  /** Fall speed, world units per second. */
  speed: number;
  /** Half-width of the box of rain around the camera. */
  radius: number;
  /** Height of the box; it stands on `floor`, so drops land on the ground. */
  height: number;
  /** World y the drops fall to (default 0). */
  floor?: number;
  opacity: number;
  seed: number;
}

/** Drops drawn for an intensity: the cap's share, halved at simpler quality. */
export function rainCount(intensity: number, cap: number, simple: boolean): number {
  if (!Number.isFinite(intensity)) return 0;
  const share = Math.min(1, Math.max(0, intensity));
  return Math.round(cap * share * (simple ? 0.5 : 1));
}

const VERTEX = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform vec3 uCam;
uniform float uRadius;
uniform float uHeight;
uniform float uFloor;
uniform float uSpeed;
uniform float uWidth;
uniform float uLength;
varying float vAlong;
varying float vDist;
void main() {
  float span = uRadius * 2.0;
  // anchored in the world (drops don't slide as the camera moves), wrapped
  // into the box around the camera
  vec2 anchor = aSeed.xz * span;
  vec2 off = mod(anchor - uCam.xz + uRadius, span) - uRadius;
  float fall = mod(aSeed.y * uHeight + uTime * uSpeed, uHeight);
  vec3 center = vec3(uCam.x + off.x + fall * 0.06, uFloor + uHeight - fall, uCam.z + off.y);
  // billboard around the vertical: the camera's right vector, kept level
  vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]) + vec3(1e-5, 0.0, 0.0));
  vec3 world = center + right * position.x * uWidth + vec3(0.0, position.y * uLength, 0.0);
  vAlong = position.y + 0.5;
  vDist = length(off);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uRadius;
varying float vAlong;
varying float vDist;
void main() {
  // thin at both ends, gone at the box's edge and right at the lens
  float ends = sin(vAlong * 3.14159);
  float reach = (1.0 - smoothstep(0.55 * uRadius, uRadius, vDist)) * smoothstep(0.8, 2.5, vDist);
  gl_FragColor = vec4(uColor, uOpacity * ends * reach);
}
`;

/**
 * Rain as one instanced streak per drop in a box that follows the camera; the
 * fall lives in the vertex shader, so a frame costs one uniform write. Built
 * whole at construction (no objects appear mid-run) and hidden while dry.
 */
export class Rain {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.InstancedBufferGeometry;
  private readonly uniforms;
  private intensity = 0;
  private simple = false;
  private reducedMotion = false;

  constructor(private readonly opts: RainOptions) {
    const plane = new THREE.PlaneGeometry(1, 1);
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = plane.index;
    this.geometry.setAttribute("position", plane.getAttribute("position"));
    const random = mulberry32(opts.seed);
    const seeds = new Float32Array(opts.cap * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = random();
    this.geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 3));
    this.geometry.instanceCount = 0;
    plane.dispose();

    this.uniforms = {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uRadius: { value: opts.radius },
      uHeight: { value: opts.height },
      uFloor: { value: opts.floor ?? 0 },
      uSpeed: { value: opts.speed },
      uWidth: { value: opts.width },
      uLength: { value: opts.length },
      uColor: { value: new THREE.Color(opts.color) },
      uOpacity: { value: opts.opacity },
    };
    this.mesh = new THREE.Mesh(
      this.geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.mesh.frustumCulled = false; // positioned in the vertex shader
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
  }

  setIntensity(intensity: number): void {
    this.intensity = intensity;
    this.apply();
  }

  /** The quality governor's simpler-geometry step halves the drops. */
  setSimple(on: boolean): void {
    this.simple = on;
    this.apply();
  }

  /** Scale the drops' colour with the scene's light (dim rain at night). */
  setBrightness(brightness: number): void {
    this.uniforms.uColor.value.set(this.opts.color).multiplyScalar(brightness);
  }

  setReducedMotion(on: boolean): void {
    this.reducedMotion = on;
    this.apply();
  }

  update(t: number, camera: THREE.Camera): void {
    if (!this.mesh.visible) return;
    // wrap at one fall period (seamless): raw t × speed would lose float32
    // precision in a page left open for a day
    this.uniforms.uTime.value = t % (this.opts.height / this.opts.speed);
    camera.getWorldPosition(this.uniforms.uCam.value);
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }

  private apply(): void {
    const count = this.reducedMotion ? 0 : rainCount(this.intensity, this.opts.cap, this.simple);
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
  }
}
