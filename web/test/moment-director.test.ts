import { expect, test } from "vitest";
import type { BlockEvent, MomentEvent } from "@grove/shared";
import { MomentDirector } from "../src/moments/director.js";

const NOW = 1_800_000_000;
const blockAt = (height: number, timestamp = NOW): BlockEvent => ({
  type: "block",
  height,
  headerHash: "aa",
  timestamp,
  spendCount: 1,
  fees: "0",
});
const moment = (height: number, kind = "whale"): MomentEvent => ({
  type: "moment",
  kind,
  height,
  amount: "1",
});

/** A director that has just seen live block `height` at `now`. */
function after(d: MomentDirector, height: number, now: number, age = 0): void {
  d.accept(blockAt(height, now - age), now, false);
}

test("plays a known moment right after its live block", () => {
  const d = new MomentDirector();
  after(d, 10, NOW);
  expect(d.accept(moment(10), NOW, false)).toEqual(moment(10));
});

test("ignores unknown kinds", () => {
  const d = new MomentDirector();
  after(d, 10, NOW);
  expect(d.accept(moment(10, "comet"), NOW, false)).toBeNull();
});

test("ignores a moment of a block older than 120 s", () => {
  const d = new MomentDirector();
  after(d, 10, NOW, 121);
  expect(d.accept(moment(10), NOW, false)).toBeNull();
});

test("ignores anything dispatched while a snapshot is still draining", () => {
  const d = new MomentDirector();
  d.accept(blockAt(10), NOW, true);
  expect(d.accept(moment(10), NOW, true)).toBeNull();
  // and a live block that arrived during catch-up doesn't arm it either
  expect(d.accept(moment(10), NOW, false)).toBeNull();
});

test("plays one moment per block", () => {
  const d = new MomentDirector();
  after(d, 10, NOW);
  expect(d.accept(moment(10, "whale"), NOW, false)).not.toBeNull();
  expect(d.accept(moment(10, "fees"), NOW, false)).toBeNull();
});

test("a moment whose height is not the last block is ignored", () => {
  const d = new MomentDirector();
  after(d, 10, NOW);
  expect(d.accept(moment(9), NOW, false)).toBeNull();
});

test("60 s between any two beats", () => {
  const d = new MomentDirector();
  after(d, 10, NOW);
  d.accept(moment(10, "whale"), NOW, false);
  after(d, 11, NOW + 30);
  expect(d.accept(moment(11, "fees"), NOW + 30, false)).toBeNull();
  after(d, 12, NOW + 61);
  expect(d.accept(moment(12, "fees"), NOW + 61, false)).not.toBeNull();
});

test("600 s between beats of the same kind", () => {
  const d = new MomentDirector();
  after(d, 10, NOW);
  d.accept(moment(10, "fees"), NOW, false);
  after(d, 11, NOW + 300);
  expect(d.accept(moment(11, "fees"), NOW + 300, false)).toBeNull();
  after(d, 12, NOW + 601);
  expect(d.accept(moment(12, "fees"), NOW + 601, false)).not.toBeNull();
});

test("a hidden tab neither plays a moment nor spends the cooldowns", () => {
  const d = new MomentDirector();
  d.accept(blockAt(10), NOW, { catchingUp: false, hidden: true });
  expect(d.accept(moment(10), NOW, { catchingUp: false, hidden: true })).toBeNull();
  after(d, 11, NOW + 5);
  expect(d.accept(moment(11), NOW + 5, false)).not.toBeNull();
});

test("a visible, caught-up feed plays (options form)", () => {
  const d = new MomentDirector();
  const open = { catchingUp: false, hidden: false };
  d.accept(blockAt(10), NOW, open);
  expect(d.accept(moment(10), NOW, open)).not.toBeNull();
});
