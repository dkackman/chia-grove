import * as THREE from "three";
import { FARM } from "./palette.js";
import { CLOUD_GLSL, cloudTime, cloudUniforms } from "./clouds.js";
import { safeBigInt } from "../shared/util.js";

/**
 * Where the sun is: a late-afternoon sun low over the far right of the field,
 * just high enough to clear the hills and low enough to sit inside the camera's
 * frame. The key light shines from exactly this direction and the sky dome
 * paints its disc here, so the glow you see is where the light comes from.
 */
export const SUN_DIR = new THREE.Vector3(0.1, 0.13, -0.99).normalize();

/** Sky dome radius — inside the camera's far plane (500), outside the turf disc. */
const DOME_RADIUS = 420;

/** Key (sun) and fill intensities at the default netspace (sunTarget = 1). */
const KEY_INTENSITY = 1.9;
const FILL_INTENSITY = 1.05;

/** Netspace in EiB (0 for anything unparsable). */
export function netspaceEib(netspaceBytes: string): number {
  return Number(safeBigInt(netspaceBytes) >> 50n) / 1024;
}

/** Sun strength range the netspace trend maps onto. */
export const SUN_MIN = 0.75;
export const SUN_MAX = 1.3;
/** Strength change per unit of relative netspace change (1% → ±0.2). */
const TREND_GAIN = 20;
/** Per-sample weight of the slowly-following baseline (ambient arrives every
 *  ~10 s, so the baseline lags by roughly a quarter of an hour). */
export const BASELINE_RATE = 0.01;

/**
 * Netspace → sun strength, relative to the session's own baseline: absolute
 * netspace barely moves in a session, so a fixed EiB scale left the sun
 * effectively constant. Growing netspace brightens the afternoon, shrinking
 * dims it, across [SUN_MIN, SUN_MAX]; at the baseline it is 1.
 */
export function trendStrength(eib: number, baselineEib: number): number {
  if (!(baselineEib > 0) || !(eib > 0)) return 1;
  const trend = eib / baselineEib - 1;
  return Math.min(SUN_MAX, Math.max(SUN_MIN, 1 + trend * TREND_GAIN));
}

/** Cloud cover: weather (0..1) builds cloud, signal loss is always a full overcast. */
export function farmCover(signalLost: boolean, weather: number): number {
  return Math.max(signalLost ? 1 : 0, 0.85 * weather);
}

/** Sun strength under the weather's cloud: down to 60% in a storm. */
export function farmSunDim(weather: number): number {
  return 1 - 0.4 * weather;
}

/** How much of the storm look a weather level gets: none until it clouds over. */
export function stormAmount(weather: number): number {
  const x = Math.min(1, Math.max(0, (weather - 0.35) / 0.55));
  return x * x * (3 - 2 * x);
}

const STORM_FOG = new THREE.Color(0x8a929b);

/** The farm's light at one hour of the visitor's day. */
export interface FarmLight {
  zenith: THREE.Color;
  horizon: THREE.Color;
  haze: THREE.Color;
  /** The disc: the sun by day, a pale moon at night (same place in the sky). */
  sun: THREE.Color;
  keyColor: THREE.Color;
  fillColor: THREE.Color;
  /** Multipliers on the key and fill intensities. */
  key: number;
  fill: number;
  /** 0 by day, 1 at night (stars). */
  night: number;
}

interface Keyframe {
  hour: number;
  zenith: number;
  horizon: number;
  haze: number;
  sun: number;
  keyColor: number;
  fillColor: number;
  key: number;
  fill: number;
  night: number;
}

const NIGHT = {
  zenith: 0x0d1733,
  horizon: 0x2a3858,
  haze: 0x34456a,
  sun: 0xdfe6ff,
  keyColor: 0x9fb6e8,
  fillColor: 0x4a5c8c,
  key: 0.34,
  fill: 0.42,
  night: 1,
};
const DAWN = {
  zenith: 0x6f8cc8,
  horizon: 0xe9c6bd,
  haze: 0xffb79c,
  sun: 0xffd2a6,
  keyColor: 0xffc9a0,
  fillColor: 0xb9c6e8,
  key: 0.72,
  fill: 0.7,
  night: 0,
};
const DAY = {
  zenith: FARM.skyZenith,
  horizon: FARM.haze,
  haze: FARM.skyWarmHaze,
  sun: FARM.sun,
  keyColor: FARM.sunLight,
  fillColor: FARM.skyFill,
  key: 1,
  fill: 1,
  night: 0,
};
const DUSK = {
  zenith: 0x4f65a3,
  horizon: 0xeab08f,
  haze: 0xff9a5c,
  sun: 0xffa868,
  keyColor: 0xffae74,
  fillColor: 0x9fa8d8,
  key: 0.82,
  fill: 0.62,
  night: 0,
};

/** Hours (local, 0..24) at which each look is exact; blended smoothly between. */
const KEYFRAMES: Keyframe[] = [
  { hour: 0, ...NIGHT },
  { hour: 4.5, ...NIGHT },
  { hour: 6.5, ...DAWN },
  { hour: 9, ...DAY },
  { hour: 16, ...DAY },
  { hour: 18.5, ...DUSK },
  { hour: 20.5, ...NIGHT },
  { hour: 24, ...NIGHT },
];

/** The farm's light at a local hour; midday (9–16) is exactly the farm's own palette. */
export function daylightAt(hour: number): FarmLight {
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
  let i = 0;
  while (i < KEYFRAMES.length - 2 && h >= KEYFRAMES[i + 1].hour) i++;
  const a = KEYFRAMES[i];
  const b = KEYFRAMES[i + 1];
  const x = Math.min(1, Math.max(0, (h - a.hour) / (b.hour - a.hour)));
  const k = x * x * (3 - 2 * x);
  const color = (from: number, to: number) => new THREE.Color(from).lerp(new THREE.Color(to), k);
  const num = (from: number, to: number) => from + (to - from) * k;
  return {
    zenith: color(a.zenith, b.zenith),
    horizon: color(a.horizon, b.horizon),
    haze: color(a.haze, b.haze),
    sun: color(a.sun, b.sun),
    keyColor: color(a.keyColor, b.keyColor),
    fillColor: color(a.fillColor, b.fillColor),
    key: num(a.key, b.key),
    fill: num(a.fill, b.fill),
    night: num(a.night, b.night),
  };
}

export interface FarmSky {
  update(dt: number, t: number): void;
  setNetspace(bytes: string): void;
  setSignalLost(lost: boolean): void;
  /** Eased weather level, 0 (clear) .. 1 (storm). */
  setWeather(level: number): void;
  /** The visitor's local hour (0..24): sets the time of day's light. */
  setHour(hour: number): void;
  /** 1 by day, lower at night: for things lit by the sky, like the rain. */
  readonly brightness: number;
}

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  // follow the camera so the dome is always "at infinity"
  vec4 world = vec4(position + cameraPosition, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uHaze;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uSun;
uniform float uStorm;
uniform float uNight;
varying vec3 vDir;
${CLOUD_GLSL}
float skyClouds(vec2 p) {
  float n = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    n += a * farmNoise(p);
    p = p * 2.07 + vec2(13.1, -7.7);
    a *= 0.5;
  }
  // the feed going quiet rolls an overcast in: more, greyer cloud; a storm
  // closes the last gaps
  float c = max(uCloudCover, uStorm);
  return smoothstep(0.52 - 0.34 * c - 0.2 * uStorm, 0.74 - 0.2 * c - 0.1 * uStorm, n / 0.97);
}
void main() {
  vec3 dir = normalize(vDir);
  float up = max(dir.y, 0.0);
  float sunDot = max(dot(dir, uSunDir), 0.0);

  // zenith blue down to a pale horizon; the band just above the horizon is
  // warmed by the low sun, strongest on the sun's side of the sky
  vec3 sky = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.4, up), 0.6));
  float haze = (1.0 - smoothstep(0.0, 0.12, up)) * (0.25 + 0.75 * pow(sunDot, 4.0));
  sky = mix(sky, uHaze, haze * 0.8);

  // fair-weather clouds on a flattened dome, so they bunch up toward the
  // horizon; a second sample nudged toward the sun shades their far sides
  vec2 cp = dir.xz / (up + 0.1) * 0.9 + vec2(0.021, 0.007) * uCloudTime;
  float cover = skyClouds(cp);
  float shade = skyClouds(cp + uSunDir.xz * 0.08);
  float cloud = cover * smoothstep(0.0, 0.08, up);
  vec3 cloudLit = mix(vec3(0.74, 0.78, 0.86), vec3(1.0, 0.98, 0.95), clamp(1.0 - (shade - cover) * 2.5 - shade * 0.35, 0.0, 1.0));
  // toward the sun a cloud is backlit: its thick heart goes grey-blue while
  // its thin edges catch a silver lining
  float backlit = pow(sunDot, 8.0);
  cloudLit = mix(cloudLit, vec3(0.66, 0.7, 0.8), backlit * smoothstep(0.3, 1.0, cover) * 0.55);
  cloudLit += uSunColor * pow(sunDot, 24.0) * (1.0 - cover) * 0.45 * uSun;
  cloudLit = mix(cloudLit, vec3(0.6, 0.62, 0.66), uCloudCover * 0.6);
  // by night the clouds are dark shapes, silvered only near the moon
  cloudLit = mix(cloudLit, cloudLit * vec3(0.2, 0.24, 0.34) + uSunColor * pow(sunDot, 16.0) * 0.25, uNight);
  sky = mix(sky, cloudLit, cloud);
  // and a flat, washed-out sky behind it
  sky = mix(sky, vec3(dot(sky, vec3(0.3, 0.59, 0.11))) * 0.92, uCloudCover * 0.45);
  // storm: heavy slate cloud, darker toward the zenith
  vec3 slate = mix(vec3(0.5, 0.53, 0.57), vec3(0.3, 0.33, 0.38), smoothstep(0.0, 0.5, up));
  sky = mix(sky, slate * (0.85 + 0.3 * cover) * (1.0 - 0.93 * uNight), uStorm * 0.75);

  // night: a field of small stars wherever the cloud is thin
  if (uNight > 0.0) {
    vec2 g = vec2(atan(dir.z, dir.x) * 180.0, up * 260.0);
    vec2 cell = floor(g);
    float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    float star = step(0.985, h) * (1.0 - smoothstep(0.05, 0.35, length(fract(g) - 0.5)));
    sky += vec3(0.85, 0.9, 1.0) * star * (0.5 + 0.5 * fract(h * 97.0)) * uNight * (1.0 - cloud) * smoothstep(0.02, 0.15, up) * (1.0 - uStorm);
  }

  // sun: a soft glow, a tighter halo and a bright disc
  float glow = pow(sunDot, 48.0) * 0.1 + pow(sunDot, 1200.0) * 0.4;
  float disc = smoothstep(0.9997, 0.99983, sunDot);
  // a heavy overcast swallows the disc and most of its glow
  float veil = 1.0 - 0.9 * smoothstep(0.3, 0.9, uCloudCover);
  sky += uSunColor * (glow * (1.0 - cloud * 0.7) + disc * 2.6 * (1.0 - cloud * 0.85)) * uSun * veil;

  // below the horizon (past the turf's rim) settle into the fog colour
  sky = mix(sky, uHorizon, 1.0 - smoothstep(-0.04, 0.0, dir.y));
  gl_FragColor = vec4(sky, 1.0);
}
`;

export function createFarmSky(scene: THREE.Scene, reducedMotion = false): FarmSky {
  const domeUniforms = {
    uZenith: { value: new THREE.Color(FARM.skyZenith) },
    uHorizon: { value: new THREE.Color(FARM.haze) },
    uHaze: { value: new THREE.Color(FARM.skyWarmHaze) },
    uSunColor: { value: new THREE.Color(FARM.sun) },
    uSunDir: { value: SUN_DIR.clone() },
    uSun: { value: 1 },
    uStorm: { value: 0 },
    uNight: { value: 0 },
    uCloudTime: cloudUniforms.uCloudTime,
    uCloudCover: cloudUniforms.uCloudCover,
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(DOME_RADIUS, 48, 24),
    new THREE.ShaderMaterial({
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      uniforms: domeUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  dome.frustumCulled = false; // it follows the camera in the vertex shader
  dome.renderOrder = -1;
  scene.add(dome);

  // key light from the sun itself: warm and low, so it rakes across the soil
  // ridges and rims the crops
  const sunLight = new THREE.DirectionalLight(FARM.sunLight, KEY_INTENSITY);
  sunLight.position.copy(SUN_DIR).multiplyScalar(100);
  scene.add(sunLight);

  // soft fill from high behind the camera: the bright afternoon sky bouncing
  // back onto the faces the low sun can't reach, keeping the scene readable
  const fillLight = new THREE.DirectionalLight(FARM.skyFill, FILL_INTENSITY);
  fillLight.position.set(-30, 80, 60);
  scene.add(fillLight);

  const fog = scene.fog instanceof THREE.FogExp2 ? scene.fog : null;
  const clearDensity = fog ? fog.density : 0;
  let light = daylightAt(12);
  const stormFog = new THREE.Color();
  // fog takes the hour's horizon colour, then thickens and greys with a storm
  // (darker at night); clear midday leaves it exactly as constructed
  function applyAir(): void {
    if (!fog) return;
    const storm = stormAmount(weather);
    stormFog.copy(STORM_FOG).multiplyScalar(1 - 0.9 * light.night);
    fog.color.copy(light.horizon).lerp(stormFog, storm * 0.6);
    fog.density = clearDensity * (1 + 0.8 * storm);
    if (scene.background instanceof THREE.Color) scene.background.copy(fog.color);
  }

  let sunTarget = 1.0;
  let baseline = 0;
  let signalLost = false;
  let weather = 0;
  let level = 1.0;
  let lostCover = 0;
  const cloudSpeed = reducedMotion ? 0.25 : 1;
  let cloudClock = 0;

  return {
    update(dt, _t) {
      // signal lost: overcast (uCloudCover, below) and a dimmer sun behind it,
      // both eased in here; the weather arrives already eased (SceneWeather),
      // so it applies directly and a page opened mid-storm shows the storm
      const target = signalLost ? sunTarget * 0.5 : sunTarget;
      level += (target - level) * Math.min(dt, 1);
      const sun = level * farmSunDim(weather);
      sunLight.intensity = KEY_INTENSITY * sun * light.key;
      fillLight.intensity = FILL_INTENSITY * (0.55 + 0.45 * sun) * light.fill;
      domeUniforms.uSun.value = sun;
      lostCover += ((signalLost ? 1 : 0) - lostCover) * Math.min(dt * 0.5, 1);
      cloudUniforms.uCloudCover.value = Math.max(lostCover, farmCover(false, weather));
      cloudClock += dt * cloudSpeed;
      cloudUniforms.uCloudTime.value = cloudTime(cloudClock);
    },
    setNetspace(bytes) {
      const eib = netspaceEib(bytes);
      if (!(eib > 0)) return;
      baseline = baseline > 0 ? baseline + (eib - baseline) * BASELINE_RATE : eib;
      sunTarget = trendStrength(eib, baseline);
    },
    setSignalLost(lost) {
      signalLost = lost;
    },
    setWeather(next) {
      weather = next;
      domeUniforms.uStorm.value = stormAmount(next);
      applyAir();
    },
    get brightness() {
      return 1 - 0.6 * light.night;
    },
    setHour(hour) {
      light = daylightAt(hour);
      domeUniforms.uZenith.value.copy(light.zenith);
      domeUniforms.uHorizon.value.copy(light.horizon);
      domeUniforms.uHaze.value.copy(light.haze);
      domeUniforms.uSunColor.value.copy(light.sun);
      domeUniforms.uNight.value = light.night;
      sunLight.color.copy(light.keyColor);
      fillLight.color.copy(light.fillColor);
      applyAir();
    },
  };
}
