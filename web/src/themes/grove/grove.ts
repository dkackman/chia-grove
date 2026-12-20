import * as THREE from "three";
import type { BlockEvent, GroveEvent, MomentEvent, SproutEvent } from "@grove/shared";
import type { GroveFeed } from "../../net/feed.js";
import { type XZ } from "../shared/util.js";
import { createRenderLoop } from "../shared/render-loop.js";
import { createGround } from "./ground.js";
import { blockPosition } from "./layout.js";
import { BlockSlots, isReplayed } from "./blocks.js";
import { FocusColumn } from "./focus-marker.js";
import { cancelOnInput, FocusTimer } from "../shared/focus.js";
import { noteBeat, noteFocus } from "../shared/test-hook.js";
import {
  applyBeatPose,
  beatInputs,
  CameraBeat,
  orbitBeatPose,
  type Pose,
} from "../shared/camera-beat.js";
import { Lantern } from "./lantern.js";
import { COLORS } from "./palette.js";
import { createSky, groveFog } from "./sky.js";
import { createMist, createTreeline } from "./trees.js";
import { moonPhase, readWeatherOverride, SceneWeather } from "../shared/conditions.js";
import { createPostFx } from "../shared/postfx.js";
import { createOrbitControl } from "../shared/orbit.js";
import { createPortraitFraming } from "../shared/portrait.js";

/** Spiral slots wrap so the grove never grows beyond the meadow. */
const MAX_BLOCK_SLOTS = 500;

/**
 * Vertical night-sky gradient: a near-black zenith easing to a faint teal
 * horizon glow, so the dark meadow reads as a silhouette against the sky
 * instead of blending into a flat black void. (Background is not fogged, so
 * the glow stays visible behind the fogged-out far ground.)
 */
function nightSkyGradient(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#03070d"); // zenith
  g.addColorStop(0.25, "#0a2330");
  g.addColorStop(0.4, "#1f5a70"); // horizon glow — sits where the tilted camera puts the horizon
  g.addColorStop(0.58, "#0e2f3c");
  g.addColorStop(1, "#071520");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// NOTE: no explicit return-type annotation — the inferred type must include
// the handler setters (index.ts relies on them).
export function startGrove(canvas: HTMLCanvasElement, feed: GroveFeed) {
  const loop = createRenderLoop(canvas);
  const { renderer } = loop;
  let reducedMotion = loop.reducedMotion;
  const motionListeners: Array<(reduced: boolean) => void> = [];
  loop.onReducedMotionChange((reduced) => {
    reducedMotion = reduced;
    sky.setReducedMotion(reduced);
    ground.setReducedMotion(reduced);
    lantern.setReducedMotion(reduced);
    for (const fn of motionListeners) fn(reduced);
  });

  const orbit = createOrbitControl(canvas);

  const scene = new THREE.Scene();
  scene.background = nightSkyGradient();
  scene.fog = new THREE.FogExp2(COLORS.fog, 0.016);

  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 500);

  scene.add(new THREE.HemisphereLight(0x23402e, 0x050a06, 0.7));

  const sky = createSky(scene, reducedMotion);
  const ground = createGround(scene, reducedMotion);
  createTreeline(scene);
  const mist = createMist(scene);
  // tonight's real moon (checked hourly), and weather from fee pressure:
  // thicker mist and fog, a veiled moon
  const showMoonPhase = () => sky.setMoonPhase(moonPhase(new Date()));
  showMoonPhase();
  setInterval(showMoonPhase, 3_600_000);
  const weather = new SceneWeather(readWeatherOverride(location.search));
  const fog = scene.fog as THREE.FogExp2;
  const lantern = new Lantern(scene);
  lantern.setReducedMotion(reducedMotion);

  // bloom makes the bioluminescent emissives, moon, and fireflies truly glow;
  // ACES rolls the bright additive highlights off instead of clipping to white
  const postfx = createPostFx(renderer, scene, camera, {
    toneMapping: THREE.ACESFilmicToneMapping,
    exposure: 1.15,
    bloomStrength: 0.1,
    bloomRadius: 0.4,
    bloomThreshold: 0.5,
    // darkened corners pull the eye into the glade
    grade: { vignette: 0.32 },
  });

  // wired up by later tasks (flora, fireflies):
  let onSprout = (_event: SproutEvent, _blockPos: XZ) => {};
  let onAmbientExtra = (_mempoolSize: number, _mempoolCost: string) => {};
  /** `live` is false for replayed history (snapshot): skip the fanfare. */
  let onBlockExtra = (_pos: XZ, _event: BlockEvent, _live: boolean) => {};
  let onReorgExtra = (_forkHeight: number) => {};
  let extraUpdate = (_dt: number, _t: number) => {};

  const slots = new BlockSlots(MAX_BLOCK_SLOTS);
  let currentBlockPos = blockPosition(0);

  // a deep-linked block's column of light (focusHeight)
  const focus = new FocusTimer();
  const focusColumn = new FocusColumn(scene);
  cancelOnInput(canvas, focus);
  let sceneTime = 0;
  function focusHeight(height: number): boolean {
    const slot = slots.slotOfHeight(height);
    if (slot === undefined) return false;
    focusColumn.placeAt(blockPosition(slot));
    focus.start(height, sceneTime);
    return true;
  }

  // a live moment's camera beat: a close look at its block's cluster
  const beat = new CameraBeat();
  beatInputs(canvas, beat);
  const beatTarget = new THREE.Vector3();
  const beatPose: Pose = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const baseLook = new THREE.Vector3(0, 2.5, 0);
  function playMoment(moment: MomentEvent): boolean {
    if (reducedMotion || focus.height !== null) return false;
    return beat.request(moment.kind, moment.height, sceneTime);
  }

  feed.onEvent((event: GroveEvent) => {
    switch (event.type) {
      case "block": {
        currentBlockPos = blockPosition(slots.place(event.height, event.timestamp));
        const live = !isReplayed(event.timestamp, Date.now() / 1000);
        lantern.moveTo(currentBlockPos, event.timestamp);
        if (live) {
          ground.ripple(currentBlockPos.x, currentBlockPos.z);
          sky.pulse();
        }
        onBlockExtra(currentBlockPos, event, live);
        break;
      }
      case "sprout":
        onSprout(event, currentBlockPos);
        break;
      case "ambient":
        sky.setNetspace(event.netspace);
        weather.onAmbient(event.mempoolFees, event.mempoolCost);
        onAmbientExtra(event.mempoolSize, event.mempoolCost);
        break;
      case "reorg": {
        // ember ripple from the newest surviving block (the fork point)
        focus.cancelIfAtOrAbove(event.forkHeight);
        slots.rewind(event.forkHeight);
        const slot = slots.current();
        if (slot >= 0) {
          currentBlockPos = blockPosition(slot);
          lantern.moveTo(currentBlockPos, slots.currentTimestamp());
        } else {
          currentBlockPos = blockPosition(0);
          lantern.hide();
        }
        ground.ripple(currentBlockPos.x, currentBlockPos.z, 1);
        onReorgExtra(event.forkHeight);
        break;
      }
    }
  });

  feed.onStatus((status) => sky.setSignalLost(status === "stale"));

  // a phone held upright gets a wider lens and a longer orbit, so the glade
  // keeps its width instead of cropping to a strip of grass
  const framing = createPortraitFraming(camera);

  function update(dt: number, t: number): void {
    sceneTime = t;
    focusColumn.update(focus.level(t), t);
    noteFocus(focus.height);
    const far = framing();
    const angle = (reducedMotion ? 0.8 : t * 0.02) + orbit.getOffset();
    const radius = (34 + (reducedMotion ? 0 : Math.sin(t * 0.07) * 2.5)) * far.distance;
    camera.position.set(
      Math.cos(angle) * radius,
      (13.5 + Math.sin(t * 0.05) * 0.8) * far.height,
      Math.sin(angle) * radius
    );
    camera.lookAt(baseLook);
    const beatSlot = beat.height === null ? undefined : slots.slotOfHeight(beat.height);
    if (beatSlot !== undefined) {
      const p = blockPosition(beatSlot);
      beatTarget.set(p.x, 1, p.z);
    }
    const beatW = beat.update(t, beatSlot !== undefined);
    noteBeat(beat.kind);
    if (beatW > 0) {
      applyBeatPose(
        camera,
        baseLook,
        orbitBeatPose(beatTarget, camera.position, 12, 6, beatPose),
        beatW
      );
    }

    weather.update(dt);
    sky.setWeather(weather.level);
    mist.setWeather(weather.level);
    fog.density = groveFog(weather.level);
    sky.update(dt, t);
    if (!reducedMotion) mist.update(t);
    ground.update(dt);
    lantern.update(t, Date.now() / 1000);
    extraUpdate(dt, t);
  }
  loop.start({ camera, postfx, update });

  // hooks consumed by index.ts (kept on the handle object via closure setters).
  // A plain literal, not Object.assign, so the reducedMotion getter stays live.
  return {
    renderer,
    camera,
    scene,
    setSproutHandler: (fn: typeof onSprout) => (onSprout = fn),
    setAmbientHandler: (fn: typeof onAmbientExtra) => (onAmbientExtra = fn),
    setBlockHandler: (fn: typeof onBlockExtra) => (onBlockExtra = fn),
    setReorgHandler: (fn: typeof onReorgExtra) => (onReorgExtra = fn),
    setUpdateHandler: (fn: typeof extraUpdate) => (extraUpdate = fn),
    isDragging: () => orbit.isDragging(),
    focusHeight,
    playMoment,
    /** live: follows the OS setting */
    get reducedMotion() {
      return reducedMotion;
    },
    onReducedMotionChange: (fn: (reduced: boolean) => void) => void motionListeners.push(fn),
  };
}

export type GroveRuntime = ReturnType<typeof startGrove>;
