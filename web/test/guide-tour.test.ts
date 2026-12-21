import { expect, test } from "vitest";
import { markSeen, readSeen, tourTags } from "../src/guide/tour.js";

const IDS = ["a", "b", "c", "d", "e", "f", "g", "h"];

test("the tour shows the main tags in groups of three, two and two, then ends", () => {
  expect(tourTags(IDS, 0)).toEqual(["a", "b", "c"]);
  expect(tourTags(IDS, 5.1)).toEqual(["d", "e"]);
  expect(tourTags(IDS, 14.9)).toEqual(["f", "g"]);
  expect(tourTags(IDS, 15.1)).toBeNull();
});

test("a scene with few tags in view has a shorter tour", () => {
  expect(tourTags(["a", "b"], 1)).toEqual(["a", "b"]);
  expect(tourTags(["a", "b"], 5.1)).toBeNull();
  expect(tourTags([], 0)).toBeNull();
});

test("seen scenes are remembered; junk and a blocked storage are harmless", () => {
  const m = new Map<string, string>();
  const store = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
  expect(readSeen(store).size).toBe(0);
  markSeen(store, "farm");
  markSeen(store, "grove");
  expect([...readSeen(store)]).toEqual(["farm", "grove"]);
  const broken = {
    getItem: (): string | null => {
      throw new Error("blocked");
    },
    setItem: (): void => {
      throw new Error("blocked");
    },
  };
  expect(readSeen(broken).size).toBe(0);
  expect(() => markSeen(broken, "farm")).not.toThrow();
  expect(readSeen({ ...store, getItem: () => ",,," }).size).toBe(0);
});
