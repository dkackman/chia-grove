import * as THREE from "three";
import type { SproutEvent } from "@grove/shared";
import type { GuideTag } from "../types.js";
import type { CropRef, CropSystem } from "./crops.js";

/** Farm's tags, most important first. */
export const FARM_GUIDE: readonly GuideTag[] = [
  { id: "wheat", name: "wheat", meaning: "XCH spend" },
  { id: "tractor", name: "tractor", meaning: "new block" },
  { id: "chickens", name: "chickens", meaning: "mempool" },
  { id: "gourd", name: "gourd", meaning: "CAT transfer" },
  { id: "sunflower", name: "sunflower", meaning: "NFT" },
  { id: "scarecrow", name: "scarecrow", meaning: "DID activity" },
  { id: "bale", name: "bale", meaning: "a harvested block" },
  { id: "daylight", name: "daylight", meaning: "your local time" },
  { id: "weather", name: "clouds and rain", meaning: "fee pressure" },
  { id: "trade", name: "coral crop", meaning: "settled an offer" },
];

type Match = (e: SproutEvent) => boolean;
const plain = (e: SproutEvent) => !e.trade;

// Which crops each tag may point at, and the part of the screen (in NDC) it
// would like one from: spread out, so the tags don't all crowd one corner.
const CROPS: Record<string, { match: Match; near: readonly [number, number] }> = {
  wheat: { match: (e) => e.kind === "xch" && plain(e), near: [0.15, -0.3] },
  gourd: { match: (e) => e.kind === "cat" && plain(e), near: [-0.05, -0.6] },
  sunflower: { match: (e) => e.kind === "nft", near: [-0.4, -0.4] },
  scarecrow: { match: (e) => e.kind === "did", near: [0.3, -0.5] },
  trade: { match: (e) => e.trade === true && e.kind !== "nft", near: [-0.6, -0.5] },
};
/** How far across the screen a new crop may be, and how far one may drift before it is dropped. */
const PICK_EDGE = 0.8;
const KEEP_EDGE = 0.95;
const RETRY_S = 0.5;
/** How much apparent size (height over distance) counts against being off the spot. */
const SIZE_PULL = 4;

const inView = (p: THREE.Vector3, edge: number) =>
  p.z <= 1 && Math.abs(p.x) <= edge && Math.abs(p.y) <= edge;

/**
 * Keeps each crop tag on one crop: the same one until it is harvested, removed
 * or drifts out of view, then the nearest to where the tag likes to be.
 */
export class CropTags {
  private readonly held = new Map<string, CropRef>();
  private readonly retryAt = new Map<string, number>();
  private readonly ndc = new THREE.Vector3();

  constructor(
    private readonly crops: CropSystem,
    private readonly camera: THREE.PerspectiveCamera
  ) {}

  has(id: string): boolean {
    return id in CROPS;
  }

  locate(id: string, t: number, out: THREE.Vector3): boolean {
    const held = this.held.get(id);
    if (held && this.crops.topOf(held, out)) {
      if (inView(this.ndc.copy(out).project(this.camera), KEEP_EDGE)) return true;
    }
    this.held.delete(id);
    if (t < (this.retryAt.get(id) ?? -Infinity)) return false;
    const { match, near } = CROPS[id];
    const found = this.crops.find((event, top) => {
      if (!match(event)) return null;
      const p = this.ndc.copy(top).project(this.camera);
      if (!inView(p, PICK_EDGE)) return null;
      // a tall crop up close makes a better example than a speck at the back
      const size = top.y / top.distanceTo(this.camera.position);
      return Math.hypot(p.x - near[0], p.y - near[1]) - SIZE_PULL * size;
    });
    if (!found) {
      this.retryAt.set(id, t + RETRY_S);
      return false;
    }
    this.held.set(id, found);
    return this.crops.topOf(found, out);
  }
}
