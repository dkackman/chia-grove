import type { Visualization } from "../types.js";
import { startBoard } from "./board.js";
import { BOARD_GUIDE } from "./guide.js";

export const board: Visualization = {
  id: "board",
  label: "The Big Board",
  guide: BOARD_GUIDE,
  start: (canvas, feed) => startBoard(canvas, feed),
};
