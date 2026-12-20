import * as THREE from "three";
import type { BlockEvent, GroveEvent, MomentEvent, SproutEvent } from "@grove/shared";
import type { GroveFeed } from "../../net/feed.js";
import type { XZ } from "../shared/util.js";
import { createRenderLoop } from "../shared/render-loop.js";
import { createOrbitControl } from "../shared/orbit.js";
import { createPortraitFraming } from "../shared/portrait.js";
import { createPostFx } from "../shared/postfx.js";
import {
  chunkElevation,
  chunkPosition,
  spiralRadius,
  BlockCursor,
  MAX_BLOCK_SLOTS,
} from "./layout.js";
import {
  applyBeatPose,
  beatInputs,
  CameraBeat,
  orbitBeatPose,
  type Pose,
} from "../shared/camera-beat.js";
import { noteBeat } from "../shared/test-hook.js";
import { createMineSky } from "./sky.js";
import { createWater } from "./water.js";
import { createClouds } from "./clouds.js";
import { rainAmount, readWeatherOverride, SceneWeather } from "../shared/conditions.js";
import { Rain } from "../shared/rain.js";

/** Blocks older than this are replay/catch-up, not live — no per-block fanfare. */
const REPLAY_AGE_MS = 120_000;

export function startMine(canvas: HTMLCanvasElement, feed: GroveFeed) {
  const loop = createRenderLoop(canvas);
  const { renderer } = loop;
  let reducedMotion = loop.reducedMotion;
  // weather: fee pressure greys the sky and, past the middle, rains
  const weather = new SceneWeather(readWeatherOverride(location.search));
  const rain = new Rain({
    cap: 5000,
    color: 0x7fa2e0,
    width: 0.12,
    length: 1.3,
    speed: 30,
    radius: 75,
    height: 70,
    floor: -2, // just under the waterline
    opacity: 0.5,
    seed: 0x3a1e,
  });
  rain.setReducedMotion(reducedMotion);
  loop.onReducedMotionChange((reduced) => {
    reducedMotion = reduced;
    rain.setReducedMotion(reduced);
  });
  loop.onQualityChange((level) => rain.setSimple(level.simpleGeometry));

  const orbit = createOrbitControl(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 600);

  // Fill light does the job of Minecraft's fixed per-face shading: block sides
  // facing away from the sun still read as lit dirt, never black. It follows
  // the day-night cycle in update() so nights stay dark and moody.
  const hemi = new THREE.HemisphereLight(0xdcecff, 0x8f8272, 1);
  scene.add(hemi);
  scene.add(rain.mesh);
  const sky = createMineSky(scene, reducedMotion);
  const water = createWater(scene);
  const clouds = createClouds(scene, scene.fog as THREE.FogExp2, reducedMotion);

  const postfx = createPostFx(renderer, scene, camera, {
    toneMapping: THREE.ACESFilmicToneMapping,
    exposure: 1.05,
    bloomStrength: 0.07,
    bloomRadius: 0.5,
    bloomThreshold: 0.82,
    grade: { saturation: 1.1, vignette: 0.14 },
  });

  // wired up by later tasks (island/cats/structures/vfx via index.ts)
  let onSprout = (_event: SproutEvent, _chunk: XZ, _height: number) => {};
  let onAmbientExtra = (_mempoolSize: number) => {};
  let onBlockExtra = (
    _chunk: XZ,
    _index: number,
    _height: number,
    _live: boolean,
    _event: BlockEvent
  ) => {};
  let onReorgExtra = (_forkHeight: number, _forkChunk: XZ | null) => {};
  let onContentFlag = (_launcherId: string) => {};
  let extraUpdate = (_dt: number, _t: number) => {};

  // block height → spiral slot; `cursor.filled` (how far the spiral has
  // populated) drives camera framing, and a reorg rewinds it to the fork's slot
  const cursor = new BlockCursor();
  let currentChunk = chunkPosition(0);

  feed.onEvent((event: GroveEvent) => {
    switch (event.type) {
      case "block": {
        const index = cursor.advance(event.height);
        currentChunk = chunkPosition(index);
        // snapshot replay (and catch-up after a reconnect) delivers old blocks
        // in a burst — flag them so per-block fanfare stays quiet
        const live = event.timestamp * 1000 > Date.now() - REPLAY_AGE_MS;
        onBlockExtra(currentChunk, index, event.height, live, event);
        break;
      }
      case "sprout":
        onSprout(event, currentChunk, event.height);
        break;
      case "ambient":
        sky.setNetspace(event.netspace);
        weather.onAmbient(event.mempoolFees, event.mempoolCost);
        onAmbientExtra(event.mempoolSize);
        break;
      case "reorg": {
        // rewind the build cursor so the replacement chain rebuilds from the
        // fork's chunk (not past bare orphaned ones), and aim the creeper there
        const forkIndex = cursor.rewind(event.forkHeight);
        onReorgExtra(event.forkHeight, forkIndex === null ? null : chunkPosition(forkIndex));
        break;
      }
      case "content-flag":
        onContentFlag(event.launcherId);
        break;
    }
  });
  feed.onStatus((status) => sky.setSignalLost(status === "stale"));

  // Camera distance tracks the island's *current* extent so a young island
  // isn't stranded in the center of the view and a full one still fits frame:
  // the island is one solid disc, so the camera stands 1.6 radii out and 0.7 up,
  // which keeps both its near and far shore in a 55° frame. The spiral grows as
  // sqrt(blocks) so the camera trails it. MIN_CAM_DIST floors it so the first
  // few blocks aren't framed from underwater.
  const MIN_CAM_DIST = 10;
  let camDist = MIN_CAM_DIST;
  // upright phones: wider lens and a longer stand-off, so the whole disc still fits
  const framing = createPortraitFraming(camera);
  // a live moment's camera beat: a close look at its block's cell
  const beat = new CameraBeat();
  beatInputs(canvas, beat);
  const beatTarget = new THREE.Vector3();
  const beatPose: Pose = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const baseLook = new THREE.Vector3(0, 3, 0);
  let sceneT = 0;

  function update(dt: number, t: number): void {
    sceneT = t;
    const far = framing();
    // Reduced-motion: frame the full island statically (no per-block dolly, in
    // keeping with the fixed angle below). Otherwise ease toward the current
    // fill so a sparse island isn't stranded in the center of the view.
    const target = reducedMotion
      ? spiralRadius(MAX_BLOCK_SLOTS)
      : Math.max(MIN_CAM_DIST, spiralRadius(cursor.filled));
    camDist += (target - camDist) * (reducedMotion ? 1 : Math.min(1, dt * 0.8));

    const angle = (reducedMotion ? 0.8 : t * 0.015) + orbit.getOffset();
    // the slow drift only ever backs away from the 1.6-radius framing distance
    const radius =
      (camDist * 1.6 + (reducedMotion ? 0 : (1 + Math.sin(t * 0.06)) * 3)) * far.distance;
    camera.position.set(
      Math.cos(angle) * radius,
      (camDist * 0.7 + (reducedMotion ? 0 : Math.sin(t * 0.04) * 1.2)) * far.height,
      Math.sin(angle) * radius
    );
    camera.lookAt(baseLook);
    const beatIndex = beat.height === null ? undefined : cursor.indexOfHeight(beat.height);
    if (beatIndex !== undefined) {
      const chunk = chunkPosition(beatIndex);
      beatTarget.set(chunk.x, chunkElevation(chunk) + 1, chunk.z);
    }
    const beatW = beat.update(t, beatIndex !== undefined);
    noteBeat(beat.kind);
    if (beatW > 0) {
      applyBeatPose(
        camera,
        baseLook,
        orbitBeatPose(beatTarget, camera.position, 14, 9, beatPose),
        beatW
      );
    }

    weather.update(dt);
    sky.setWeather(weather.level);
    sky.update(dt, t, camera);
    rain.setIntensity(rainAmount(weather.level));
    rain.setBrightness(0.35 + 0.65 * sky.daylight);
    rain.update(t, camera);
    hemi.intensity = 0.55 + 0.5 * sky.daylight;
    clouds.update(t, camera, sky.cloudColor);
    water.update(t);
    extraUpdate(dt, t);
  }
  loop.start({ camera, postfx, update });

  return Object.assign(
    { renderer, camera, scene, sky, water },
    {
      setSproutHandler: (fn: typeof onSprout) => (onSprout = fn),
      setAmbientHandler: (fn: typeof onAmbientExtra) => (onAmbientExtra = fn),
      setBlockHandler: (fn: typeof onBlockExtra) => (onBlockExtra = fn),
      setReorgHandler: (fn: typeof onReorgExtra) => (onReorgExtra = fn),
      setContentFlagHandler: (fn: typeof onContentFlag) => (onContentFlag = fn),
      setUpdateHandler: (fn: typeof extraUpdate) => (extraUpdate = fn),
      isDragging: () => orbit.isDragging(),
      /** live: the OS setting can flip while the scene runs */
      isReducedMotion: () => reducedMotion,
      /** how far the spiral has populated (≤ MAX_BLOCK_SLOTS) */
      filledBlocks: () => cursor.filled,
      /** where the block at `height` stands, if the island still holds it */
      /** Start a moment's beat unless reduced motion or `busy` (a deep-link focus showing). */
      playMoment: (moment: MomentEvent, busy: boolean): boolean => {
        if (reducedMotion || busy) return false;
        return beat.request(moment.kind, moment.height, sceneT);
      },
      chunkOfHeight: (height: number) => {
        const index = cursor.indexOfHeight(height);
        return index === undefined ? undefined : chunkPosition(index);
      },
    }
  );
}

export type MineRuntime = ReturnType<typeof startMine>;
