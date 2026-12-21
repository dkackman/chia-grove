import * as THREE from "three";
import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { cardHeading } from "../src/ui/detail-card.js";
import { CropSystem } from "../src/themes/farm/crops.js";
import { FARM_GUIDE } from "../src/themes/farm/guide.js";
import { PASS_SECONDS, Tractor } from "../src/themes/farm/tractor.js";

const sprout = (kind: SproutEvent["kind"], coinId: string, height: number): SproutEvent => ({
  type: "sprout",
  kind,
  height,
  coinId,
  amount: "1000000000000",
});

function field() {
  const scene = new THREE.Scene();
  const tractor = new Tractor(scene);
  const crops = new CropSystem(scene, new THREE.Texture());
  tractor.startRow(5, 0);
  crops.plant(sprout("xch", "00000001" + "00".repeat(28), 10), 0, 0);
  crops.plant(sprout("xch", "00000002" + "00".repeat(28), 11), 1, 0);
  crops.update(PASS_SECONDS + 1, 0.1, tractor);
  return crops;
}

test("find picks the best standing crop and skips the ones turned down", () => {
  const crops = field();
  const best = crops.find((meta) => (meta.kind === "xch" ? -meta.height : null));
  expect(best?.event.height).toBe(11);
  expect(crops.find((meta) => (meta.kind === "did" ? 0 : null))).toBeNull();
});

test("a found crop no longer stands once its block is gone", () => {
  const crops = field();
  const ref = crops.find((meta) => -meta.height)!;
  const top = new THREE.Vector3();
  expect(crops.topOf(ref, top)).toBe(true);
  expect(top.y).toBeGreaterThan(0.3);
  crops.clearAbove(11);
  expect(crops.topOf(ref, top)).toBe(false);
  expect(crops.find((meta) => -meta.height)?.event.height).toBe(10);
});

test("farm's tags are the design's, most important first", () => {
  expect(FARM_GUIDE.map((t) => `${t.name}: ${t.meaning}`)).toEqual([
    "wheat: XCH spend",
    "tractor: new block",
    "chickens: mempool",
    "gourd: CAT transfer",
    "sunflower: NFT",
    "scarecrow: DID activity",
    "bale: a harvested block",
    "daylight: your local time",
    "clouds and rain: fee pressure",
    "coral crop: settled an offer",
  ]);
});

test("a card is headed by the thing in the scene, then what it is", () => {
  const names = { xch: "wheat", nft: "sunflower" };
  expect(cardHeading(sprout("xch", "aa", 1), names)).toBe("wheat: XCH spend");
  expect(cardHeading({ ...sprout("nft", "aa", 1), mint: true }, names)).toBe("sunflower: NFT mint");
  expect(cardHeading(sprout("did", "aa", 1), names)).toBe("DID");
});
