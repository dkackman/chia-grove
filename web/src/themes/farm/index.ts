import * as THREE from "three";
import type { MomentEvent } from "@grove/shared";
import type { Visualization } from "../types.js";
import { glowTexture } from "../shared/textures.js";
import { createRenderLoop } from "../shared/render-loop.js";
import { Motes } from "../shared/motes.js";
import { createPostFx } from "../shared/postfx.js";
import { createOrbitControl } from "../shared/orbit.js";
import { createPortraitFraming } from "../shared/portrait.js";
import { baleSpot, FIELD, rowZ } from "./layout.js";
import { CropTags, FARM_GUIDE } from "./guide.js";
import { FARM } from "./palette.js";
import { CropSystem } from "./crops.js";
import { Bales } from "./bales.js";
import { PASS_SECONDS, Tractor } from "./tractor.js";
import { createField } from "./field.js";
import { createMarketSign } from "./market-sign.js";
import { createScenery } from "./scenery.js";
import { createProps } from "./props.js";
import { createPond } from "./pond.js";
import { createFarmSky, SUN_DIR } from "./sky.js";
import { createTerrain, groundHeight } from "./terrain.js";
import { chaseCount, Chickens } from "./chickens.js";
import { Turbines } from "./turbines.js";
import { applyCloudShadows } from "./clouds.js";
import { blockAgeSeconds, isReplayBlock, RowPlanner } from "./rows.js";
import { FocusFlag } from "./focus-flag.js";
import { cancelOnInput, FocusTimer } from "../shared/focus.js";
import { noteBeat, noteFocus } from "../shared/test-hook.js";
import { applyBeatPose, beatInputs, CameraBeat, type Pose } from "../shared/camera-beat.js";
import {
  localHour,
  rainAmount,
  readHourOverride,
  readWeatherOverride,
  SceneWeather,
} from "../shared/conditions.js";
import { Rain } from "../shared/rain.js";

/** Fee pressure at which the sky visibly clouds over (rain follows at 0.5). */
const WEATHER_SEEN = 0.4;

export const farm: Visualization = {
  id: "farm",
  label: "farm",
  guide: FARM_GUIDE,
  names: { xch: "wheat", cat: "gourd", nft: "sunflower", did: "scarecrow" },
  start(canvas, feed) {
    const loop = createRenderLoop(canvas);
    const { renderer } = loop;
    let reducedMotion = loop.reducedMotion;
    const orbit = createOrbitControl(canvas);

    const scene = new THREE.Scene();
    // the sky dome (sky.ts) covers the background; this is only a fallback
    scene.background = new THREE.Color(FARM.haze);
    scene.fog = new THREE.FogExp2(FARM.haze, 0.003);

    const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 500);
    scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x4a6238, 0.8));

    // no tone-map curve, so the bright daylight palette is preserved; a high
    // threshold means only the sun and the brightest highlights bloom softly
    const postfx = createPostFx(renderer, scene, camera, {
      bloomStrength: 0.12,
      bloomRadius: 0.35,
      bloomThreshold: 0.85,
      // the low sun leaves the turf mostly sky-lit and the haze greys the
      // middle distance; a touch of saturation and contrast restores the
      // late-afternoon warmth without retinting the painted landscape
      grade: { saturation: 1.22, contrast: 1.08, vignette: 0.16 },
    });

    const sky = createFarmSky(scene, reducedMotion);
    // the light follows the visitor's own clock (or a ?hour= pin), checked each minute
    const pinnedHour = readHourOverride(location.search);
    let hour = 12;
    const setHour = () => sky.setHour((hour = pinnedHour ?? localHour(new Date())));
    setHour();
    if (pinnedHour === null) setInterval(setHour, 60_000);
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    createTerrain(scene, anisotropy);
    const field = createField(scene, reducedMotion, anisotropy);
    createScenery(scene);
    createProps(scene);
    createPond(scene);
    createMarketSign(scene);
    const glow = glowTexture();
    const crops = new CropSystem(scene, glow);
    // a slow device past the last pixel-ratio step trades the wheat's kernels
    // and awns for a simpler ear before it loses bloom (see quality.ts)
    loop.onQualityChange((level) => crops.setSimpleGeometry(level.simpleGeometry));
    // when the field wraps, the row the tractor re-plows is harvested as it
    // passes and leaves a bale at the row's end
    const bales = new Bales(scene, glow);
    crops.onHarvest = (row, count) => bales.drop(row, count, clockT, reducedMotion);
    const tractor = new Tractor(scene, reducedMotion, glow);
    // weather: mempool fee pressure builds cloud, dims the sun, then rains
    const weather = new SceneWeather(readWeatherOverride(location.search));
    const rain = new Rain({
      cap: 3000,
      color: 0xd6dde6,
      width: 0.022,
      length: 0.7,
      speed: 18,
      radius: 22,
      // stands on the field (floor 0) and reaches past the camera, which
      // rises to ~11 units (higher on an upright phone)
      height: 26,
      floor: 0,
      opacity: 0.38,
      seed: 0xfa12,
    });
    rain.setReducedMotion(reducedMotion);
    scene.add(rain.mesh);
    loop.onQualityChange((level) => rain.setSimple(level.simpleGeometry));
    loop.onReducedMotionChange((reduced) => {
      reducedMotion = reduced;
      tractor.setReducedMotion(reduced);
      rain.setReducedMotion(reduced);
    });
    const chickens = new Chickens(scene, reducedMotion ? 40 : 120);
    const turbines = new Turbines(scene, reducedMotion);
    // pollen drifting in the sun, centred over the rows — atmosphere only
    const motes = new Motes(scene, {
      count: reducedMotion ? 35 : 100,
      color: 0xfff0c0,
      size: 0.2,
      opacity: 0.3,
      radius: 26,
      centerZ: -2,
      minY: 0.6,
      maxY: 9,
      windX: 1,
      windZ: 0.6,
      windSpeed: 0.6,
      gust: 0.45,
      rise: 0.12,
      motion: reducedMotion ? 0.12 : 1,
    });

    // every lit material, built above, takes the drifting cloud shadows
    applyCloudShadows(scene);

    const rows = new RowPlanner(FIELD.rows);
    let plantIndex = 0;
    let clockT = 0;

    // a deep-linked block's pennant (focusHeight)
    const focus = new FocusTimer();
    const focusFlag = new FocusFlag(scene);
    cancelOnInput(canvas, focus);
    function focusHeight(height: number): boolean {
      const row = rows.rowOfHeight(height);
      if (row === undefined) return false;
      focusFlag.placeAtRow(row);
      focus.start(height, clockT);
      return true;
    }

    // a live moment's camera beat: low over the block's row, looking along it
    const beat = new CameraBeat();
    beatInputs(canvas, beat);
    const beatPose: Pose = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    const baseLook = new THREE.Vector3(0, 2.4, -6);
    function playMoment(moment: MomentEvent): boolean {
      if (reducedMotion || focus.height !== null) return false;
      return beat.request(moment.kind, moment.height, clockT);
    }

    feed.onEvent((event) => {
      switch (event.type) {
        case "block": {
          const row = rows.next(event.height);
          // re-plowing the marked block's row harvests it: the marker goes too
          if (focus.height !== null && rows.rowOfHeight(focus.height) === undefined) focus.cancel();
          // the field wrapped (or a reorg rewound onto this row): what still
          // stands there is harvested as the tractor re-plows it
          crops.harvestRow(row);
          plantIndex = 0;
          const now = Date.now();
          if (isReplayBlock(event.timestamp, now)) {
            // snapshot history: no pass, no hens, no gust — the row simply
            // appears plowed as long ago as the block was made
            const passStart = tractor.startRow(row, clockT, blockAgeSeconds(event.timestamp, now));
            field.plow(row, passStart, clockT);
            break;
          }
          const passStart = tractor.startRow(row, clockT);
          field.plow(row, passStart, clockT);
          chickens.chase(
            rowZ(row),
            passStart + PASS_SECONDS + 2,
            chaseCount(event.mempoolIncluded, chickens.visibleCount())
          );
          turbines.gust(clockT);
          break;
        }
        case "sprout":
          crops.plant(event, rows.currentRow, plantIndex);
          plantIndex += 1;
          break;
        case "ambient":
          sky.setNetspace(event.netspace);
          chickens.setMempool(event.mempoolSize);
          weather.onAmbient(event.mempoolFees, event.mempoolCost);
          break;
        case "reorg":
          // rewind so the replacement blocks re-plow the invalidated rows
          focus.cancelIfAtOrAbove(event.forkHeight);
          rows.rewind(event.forkHeight);
          crops.clearAbove(event.forkHeight);
          break;
      }
    });
    feed.onStatus((status) => sky.setSignalLost(status === "stale"));

    // upright phones: wider lens, camera further back, so the rows keep their length
    const framing = createPortraitFraming(camera);

    function update(dt: number, t: number): void {
      clockT = t;
      const far = framing();

      // drift along the field's near edge, looking across the rows at the barn
      const autoX = reducedMotion ? 8 : Math.sin(t * 0.02) * 16;
      const autoZ = rowZ(0) + 14 + (reducedMotion ? 0 : Math.cos(t * 0.013) * 2);

      // rotate the drift position around the look target (0, _, -6) on the XZ
      // plane by the user's accumulated orbit offset
      const ltX = 0,
        ltZ = -6;
      const dx = (autoX - ltX) * far.distance;
      const dz = (autoZ - ltZ) * far.distance;
      const a = orbit.getOffset();
      const cosA = Math.cos(a),
        sinA = Math.sin(a);
      camera.position.set(
        ltX + dx * cosA - dz * sinA,
        (11 + Math.sin(t * 0.05) * 0.6) * far.height,
        ltZ + dx * sinA + dz * cosA
      );
      camera.lookAt(baseLook);
      const beatRow = beat.height === null ? undefined : rows.rowOfHeight(beat.height);
      if (beatRow !== undefined) {
        const z = rowZ(beatRow);
        beatPose.look.set(0, 0.5, z);
        beatPose.pos.set(3, 6, z + 9);
      }
      const beatW = beat.update(t, beatRow !== undefined);
      noteBeat(beat.kind);
      applyBeatPose(camera, baseLook, beatPose, beatW);

      weather.update(dt);
      sky.setWeather(weather.level);
      rain.setIntensity(rainAmount(weather.level));
      rain.setBrightness(sky.brightness);
      rain.update(t, camera);
      sky.update(dt, t);
      field.update(t);
      tractor.update(t);
      crops.update(t, dt, tractor);
      bales.update(t);
      chickens.update(t, dt, tractor.position(t));
      turbines.update(t, dt);
      motes.update(t, dt);
      focusFlag.update(focus.level(t), t, reducedMotion);
      noteFocus(focus.height);
    }
    loop.start({ camera, postfx, update });

    // what each guide tag points at (guide.ts holds the crops' side of it)
    const cropTags = new CropTags(crops, camera);
    const seen = new THREE.Vector3();
    const inView = (p: THREE.Vector3) => {
      seen.copy(p).project(camera);
      return seen.z <= 1 && Math.abs(seen.x) < 0.95 && Math.abs(seen.y) < 0.95;
    };
    function locateTag(id: string, out: THREE.Vector3): boolean {
      if (cropTags.has(id)) return cropTags.locate(id, clockT, out);
      switch (id) {
        case "tractor": {
          const at = tractor.position(clockT);
          if (at) out.set(at.x, 1.4, at.z);
          return at !== null;
        }
        case "chickens":
          chickens.locate(out);
          return true;
        case "bale":
          // the newest one in view: bales stand at both ends of the field
          for (const row of [...bales.standingRows()].reverse()) {
            const { x, z } = baleSpot(row);
            if (inView(out.set(x, groundHeight(x, z) + 1, z))) return true;
          }
          return false;
        case "daylight":
          out.copy(SUN_DIR).multiplyScalar(200).add(camera.position);
          return hour > 6 && hour < 19 && weather.level < WEATHER_SEEN;
        case "weather":
          // the open sky, away from the sun
          out.set(-0.3, 0.62, 0.5).unproject(camera);
          return weather.level >= WEATHER_SEEN;
        default:
          return false;
      }
    }

    return {
      camera,
      onFrame: loop.onFrame,
      isDragging: () => orbit.isDragging(),
      pickables: () => crops.pickables(),
      metaFor: (object, instanceId) => crops.metaFor(object, instanceId),
      setHovered: (object, instanceId) => crops.setHovered(object, instanceId),
      focusHeight,
      playMoment,
      locateTag,
    };
  },
};
