import * as THREE from "three";
import { expect, test } from "vitest";
import { ORE_PER_BLOCK, WinOre, oreFor } from "../src/themes/mine/win-ore.js";
import { SOLO_GOLD } from "../src/themes/shared/winners.js";

const win = (height: number, solo = false) => ({
  height,
  farmer: "a".repeat(64),
  pool: solo ? "a".repeat(64) : "b".repeat(64),
});
const seat = { col: 0, row: 0, layer: 1 };
const chunk = { x: 0, z: 0 };

test("ore per win, own win first, gold and larger for solo; none without winners", () => {
  expect(oreFor(10, undefined)).toEqual([]);
  const ore = oreFor(10, [win(8), win(10, true)]);
  expect(ore.map((o) => o.id)).toEqual(["win:10:10", "win:10:8"]);
  expect(ore[0]!.color.getHex()).toBe(SOLO_GOLD);
  expect(ore[0]!.scale).toBeGreaterThan(ore[1]!.scale);
  expect(
    oreFor(
      10,
      Array.from({ length: 9 }, (_, i) => win(i))
    )
  ).toHaveLength(ORE_PER_BLOCK);
});

test("a reorg clears the invalidated blocks' ore; a lapped slot clears its old ore by id", () => {
  const ore = new WinOre(new THREE.Scene());
  for (const [h, spec] of [
    [10, oreFor(10, [win(10)])[0]!],
    [11, oreFor(11, [win(11)])[0]!],
    [12, oreFor(12, [win(12)])[0]!],
  ] as const)
    ore.place(spec, h, chunk, seat);
  expect(ore.count).toBe(3);
  ore.clearAbove(12);
  expect(ore.count).toBe(2);
  ore.clearIds(new Set(["win:10:10"]));
  expect(ore.count).toBe(1);
});

test("the gem ring holds a full spiral of mainnet blocks (about 3 wins each) without dropping any", () => {
  const ore = new WinOre(new THREE.Scene());
  for (let h = 0; h < 200; h++)
    for (const spec of oreFor(h, [win(h * 3), win(h * 3 + 1), win(h * 3 + 2)]))
      ore.place(spec, h, chunk, seat);
  expect(ore.count).toBe(600);
});
