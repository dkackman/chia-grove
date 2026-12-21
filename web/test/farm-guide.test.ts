import * as THREE from "three";
import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { cardHeading } from "../src/ui/detail-card.js";
import { CropSystem } from "../src/themes/farm/crops.js";
import { cropLocators, FARM_GUIDE } from "../src/themes/farm/guide.js";
import { tagFinder } from "../src/themes/shared/tags.js";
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

test("each crop tag finds its own kind of crop, and none once they are gone", () => {
  const crops = field();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  const things = crops.things();
  const wheat = new THREE.Vector3();
  const first = Array.from({ length: things.count }, (_, i) => i).find((i) => things.at(i))!;
  expect(things.place(first, wheat)).toBeGreaterThan(0.3);
  camera.position.copy(wheat).add(new THREE.Vector3(0, 0, 6));
  camera.lookAt(wheat);
  camera.updateMatrixWorld();
  let t = 0;
  const tags = cropLocators(
    tagFinder(camera, () => t),
    crops
  );
  const out = new THREE.Vector3();
  expect(tags.wheat(out)).toBe(true);
  expect(out.y).toBeGreaterThan(0.3);
  expect(tags.sunflower(out)).toBe(false);
  crops.clearAbove(0);
  t = 1;
  expect(tags.wheat(out)).toBe(false);
});
