import type { Visualization } from "../types.js";
import { TIMELORD_GUIDE, TIMELORD_NAMES } from "./guide.js";
import { startTimelord } from "./timelord.js";

export const timelord: Visualization = {
  id: "timelord",
  label: "timelord",
  guide: TIMELORD_GUIDE,
  names: TIMELORD_NAMES,
  start: (canvas, feed) => startTimelord(canvas, feed),
};
