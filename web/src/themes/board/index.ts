import type { Visualization } from "../types.js";
import { startBoard } from "./board.js";

export const board: Visualization = {
  id: "board",
  label: "The Big Board",
  legend: [
    ["sw-flap", "row — a coin spend, newest on top"],
    ["sw-kinds", "type colour — XCH / CAT / NFT / DID"],
    ["sw-mint", "★ NEW — NFT mint"],
    ["sw-trade", "TRADED — a spend that settled an offer"],
    ["sw-gauge", "header bar — mempool fill"],
  ],
  start: (canvas, feed) => startBoard(canvas, feed),
};
