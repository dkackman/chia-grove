import type { Visualization } from "../types.js";
import { startGallery } from "./gallery.js";
import { GALLERY_GUIDE } from "./guide.js";

export const gallery: Visualization = {
  id: "gallery",
  label: "gallery",
  guide: GALLERY_GUIDE,
  start: (canvas, feed) => startGallery(canvas, feed),
};
