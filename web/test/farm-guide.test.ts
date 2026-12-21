import * as THREE from "three";
import { expect, test } from "vitest";
import type { SproutEvent } from "@grove/shared";
import { cardHeading } from "../src/ui/detail-card.js";
import { CropSystem } from "../src/themes/farm/crops.js";
import { CropTags, FARM_GUIDE } from "../src/themes/farm/guide.js";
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

test("a crop tag holds its crop until it goes or leaves the view, then takes another", () => {
  const crops = field();
  const [a, b] = [10, 11].map((h) => crops.find((meta) => (meta.height === h ? 0 : null))!);
  const [atA, atB, out] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  crops.topOf(a, atA);
  crops.topOf(b, atB);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  const lookAt = (p: THREE.Vector3) => {
    camera.position.copy(p).add(new THREE.Vector3(0, 0, 6));
    camera.lookAt(p);
    camera.updateMatrixWorld();
  };
  const tags = new CropTags(crops, camera);
  lookAt(atA);
  expect(tags.locate("wheat", 0, out)).toBe(true);
  const first = out.clone();
  expect(tags.locate("wheat", 0.1, out)).toBe(true);
  expect(out.equals(first)).toBe(true);

  // facing away: nothing to point at, and no new search for half a second
  camera.lookAt(camera.position.clone().add(new THREE.Vector3(0, 0, 10)));
  camera.updateMatrixWorld();
  expect(tags.locate("wheat", 0.2, out)).toBe(false);
  lookAt(atA);
  expect(tags.locate("wheat", 0.5, out)).toBe(false);
  expect(tags.locate("wheat", 0.8, out)).toBe(true);

  // everything removed: false, not the place where a crop used to be
  crops.clearAbove(0);
  expect(tags.locate("wheat", 0.9, out)).toBe(false);
});
