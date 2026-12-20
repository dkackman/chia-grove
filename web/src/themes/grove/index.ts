import type { Visualization } from "../types.js";
import { Motes } from "../shared/motes.js";
import { startGrove } from "./grove.js";
import { FloraSystem } from "./flora.js";
import { Fireflies } from "./fireflies.js";
import { PriceGlyphs } from "./price-glyphs.js";
import { WinMotes } from "./win-motes.js";

export const grove: Visualization = {
  id: "grove",
  label: "grove",
  legend: [
    ["sw-grass", "grass — XCH spend (taller = larger)"],
    ["sw-cat", "mushroom — CAT transfer (color = asset)"],
    ["sw-nft", "bloom — NFT (ringed, brighter = mint)"],
    ["sw-did", "wisp — DID activity"],
    ["sw-firefly", "fireflies — mempool"],
    ["sw-moon", "moonlight — netspace (phase — tonight's real moon)"],
    ["sw-mist", "mist — fee pressure"],
    ["sw-ripple", "ripple — new block"],
    ["sw-win", "rising light — who won the block (gold = solo)"],
    ["sw-trade", "coral grass or mushroom — a spend that settled an offer"],
    ["sw-moon", "lantern — newest block (dims while waiting)"],
    ["sw-reorg", "ember ripple — reorg (removed blocks wither)"],
  ],
  start(canvas, feed) {
    const runtime = startGrove(canvas, feed);
    const flora = new FloraSystem(runtime.scene, runtime.reducedMotion);
    const clockRef = { t: 0 };
    runtime.setSproutHandler((event, blockPos) => flora.plant(event, blockPos, clockRef.t));
    const priceGlyphs = new PriceGlyphs(runtime.scene, runtime.reducedMotion);
    const winMotes = new WinMotes(runtime.scene);
    const fireflies = new Fireflies(runtime.scene, runtime.reducedMotion ? 150 : 400);
    fireflies.setReducedMotion(runtime.reducedMotion);
    runtime.onReducedMotionChange((reduced) => {
      flora.setReducedMotion(reduced);
      fireflies.setReducedMotion(reduced);
      priceGlyphs.setReducedMotion(reduced);
    });
    // faint luminescent spores drifting on the night breeze — atmosphere only
    const motes = new Motes(runtime.scene, {
      count: runtime.reducedMotion ? 35 : 100,
      color: 0xbfeccb,
      size: 0.14,
      opacity: 0.2,
      radius: 48,
      minY: 0.6,
      maxY: 12,
      windX: 1,
      windZ: 0.6,
      windSpeed: 0.5,
      gust: 0.45,
      rise: 0.22,
      motion: runtime.reducedMotion ? 0.12 : 1,
    });
    runtime.setAmbientHandler((mempoolSize, mempoolCost) =>
      fireflies.setMempool(mempoolSize, mempoolCost)
    );
    runtime.setBlockHandler((pos, event, live) => {
      // replayed history: no dives or gusts (the swarm size still follows)
      if (!live) return;
      fireflies.onBlock(pos, clockRef.t, event.mempoolIncluded, event.mempoolRemaining);
      if (!runtime.reducedMotion) {
        flora.gust(clockRef.t);
        winMotes.release(pos, event.rewards, clockRef.t);
      }
    });
    runtime.setReorgHandler((forkHeight) => {
      flora.clearAbove(forkHeight);
      winMotes.clear();
      if (!runtime.reducedMotion) flora.gust(clockRef.t);
      fireflies.scatter(clockRef.t);
    });
    const frameCallbacks: Array<() => void> = [];
    runtime.setUpdateHandler((dt, t) => {
      clockRef.t = t;
      flora.update(t, dt);
      fireflies.update(t, dt);
      motes.update(t, dt);
      winMotes.update(t);
      priceGlyphs.update(t, runtime.camera);
      for (const fn of frameCallbacks) fn();
    });
    return {
      camera: runtime.camera,
      onFrame: (fn) => frameCallbacks.push(fn),
      isDragging: () => runtime.isDragging(),
      pickables: () => flora.pickables(),
      metaFor: (object, instanceId) => flora.metaFor(object, instanceId),
      setHovered: (object, instanceId) => flora.setHovered(object, instanceId),
      focusHeight: (height) => runtime.focusHeight(height),
      playMoment: (moment) => runtime.playMoment(moment),
    };
  },
};
