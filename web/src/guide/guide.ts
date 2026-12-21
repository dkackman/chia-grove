import * as THREE from "three";
import type { GuideTag, VisualizationHandle } from "../themes/types.js";
import { project, TagLayout, type Point, type Rect } from "./layout.js";
import { tourTags } from "./tour.js";

/** What tags must keep clear of, wherever a scene or screen size puts it. */
const BLOCKERS =
  "#bar, #bar-panel, #status, #console, #card.visible, #moment, #replay, #guide-strip, " +
  "#board-nav, #timelord-hud, .gallery-label.visible, .gallery-play.visible";
const BLOCKERS_S = 0.5;
/** A scene that has just filled in gets a moment to be looked at first. */
const TOUR_DELAY_S = 1.5;
const SVG = "http://www.w3.org/2000/svg";

interface Tour {
  /** The first tags are on screen: the visitor has seen it. */
  shown: () => void;
  /** Over, on its own or by input. */
  ended: () => void;
}

interface TagView {
  tag: GuideTag;
  label: HTMLElement;
  line: SVGLineElement;
  dot: SVGCircleElement;
  w: number;
  h: number;
}

/**
 * The scene's own explanations: a small label on each thing, tied to it by a
 * line, in HTML over the canvas. Shown all at once when asked for (`show`), or
 * a few at a time on a first visit (`startTour`).
 */
export class Guide {
  private mode: "off" | "asked" | "tour" = "off";
  private elapsed = 0;
  private now = 0;
  private tourIds: string[] | null = null;
  private tour: Tour | null = null;
  private readonly views: TagView[];
  private readonly root = document.createElement("div");
  private readonly strip = document.createElement("div");
  private stripText = "";
  private layout = new TagLayout();
  private blocked: Rect[] = [];
  private blockedAt = -Infinity;
  private readonly world = new THREE.Vector3();

  constructor(
    tags: readonly GuideTag[],
    private readonly handle: Pick<VisualizationHandle, "camera" | "locateTag">,
    /** Something else is open over the scene: a tour waits for it to close. */
    private readonly busy: () => boolean
  ) {
    this.root.id = "guide";
    this.strip.id = "guide-strip";
    this.strip.className = "guide-strip";
    this.strip.hidden = true;
    const lines = document.createElementNS(SVG, "svg");
    lines.setAttribute("aria-hidden", "true");
    this.root.append(lines);
    this.views = tags.map((tag) => {
      const label = document.createElement("div");
      label.className = "guide-tag";
      label.dataset.tag = tag.id;
      const name = document.createElement("b");
      name.textContent = tag.name;
      label.append(name, `: ${tag.meaning}`);
      const line = document.createElementNS(SVG, "line");
      const dot = document.createElementNS(SVG, "circle");
      dot.setAttribute("r", "2.5");
      lines.append(line, dot);
      this.root.append(label);
      return { tag, label, line, dot, w: 0, h: 0 };
    });
    document.body.append(this.root, this.strip);
  }

  /** Every tag that fits, until `hide`. */
  show(): void {
    if (this.mode === "tour") {
      // asked before the tour got going: this shows it all, so it counts as seen
      if (this.elapsed < 0) this.tour?.shown();
      this.endTour();
    }
    this.begin("asked");
  }

  hide(): void {
    this.mode = "off";
    this.draw([]);
    this.setStrip([]);
  }

  /** A few tags at a time, once, when the visitor has a moment to look. */
  startTour(tour: Tour): void {
    if (this.mode !== "off") return;
    this.begin("tour");
    this.elapsed = -TOUR_DELAY_S;
    this.tourIds = null;
    this.tour = tour;
  }

  /** The visitor did something: a tour under way ends, one still to come waits. */
  noteInput(): void {
    if (this.mode !== "tour") return;
    if (this.elapsed < 0) this.elapsed = -TOUR_DELAY_S;
    else this.endTour();
  }

  private endTour(): void {
    const tour = this.tour;
    this.tour = null;
    this.hide();
    tour?.ended();
  }

  private begin(mode: "asked" | "tour"): void {
    this.mode = mode;
    this.elapsed = 0;
    this.layout = new TagLayout();
    this.blockedAt = -Infinity;
    for (const view of this.views) {
      view.w = view.label.offsetWidth;
      view.h = view.label.offsetHeight;
    }
  }

  /** Call once a frame, after the camera has moved. */
  update(dt: number): void {
    if (this.mode === "off") return;
    this.now += dt;
    if (this.mode === "tour" && this.elapsed < 0 && this.busy()) return;
    this.elapsed += dt;
    if (this.elapsed < 0) return;
    if (this.mode === "asked") {
      const placed = this.draw(this.views);
      this.setStrip(this.views.filter((view) => !placed.has(view.tag.id)));
      return;
    }
    // settled once, so a thing leaving the view doesn't reshuffle the groups
    if (!this.tourIds) {
      this.tourIds = this.views.filter((view) => this.locate(view)).map((view) => view.tag.id);
      this.tour?.shown();
    }
    const ids = tourTags(this.tourIds, this.elapsed);
    if (!ids) return this.endTour();
    this.draw(this.views.filter((view) => ids.includes(view.tag.id)));
  }

  private locate(view: TagView): Point | null {
    if (!this.handle.locateTag(view.tag.id, this.world)) return null;
    return project(this.world, this.handle.camera, innerWidth, innerHeight);
  }

  private draw(wanted: readonly TagView[]): Map<string, Rect> {
    const points = new Map<string, Point | null>();
    for (const view of wanted) points.set(view.tag.id, this.locate(view));
    const placed = this.layout.update(
      wanted.map(({ tag, w, h }) => ({ id: tag.id, w, h, at: points.get(tag.id) ?? null })),
      { w: innerWidth, h: innerHeight },
      wanted.length > 0 ? this.blockers() : [],
      this.now
    );
    for (const { tag, label, line, dot } of this.views) {
      const rect = placed.get(tag.id);
      const at = points.get(tag.id);
      const on = rect !== undefined && at !== null && at !== undefined;
      for (const el of [label, line, dot]) el.classList.toggle("on", on);
      if (!on) continue;
      label.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
      line.setAttribute("x1", String(at.x));
      line.setAttribute("y1", String(at.y));
      line.setAttribute("x2", String(Math.max(rect.x, Math.min(at.x, rect.x + rect.w))));
      line.setAttribute("y2", String(Math.max(rect.y, Math.min(at.y, rect.y + rect.h))));
      dot.setAttribute("cx", String(at.x));
      dot.setAttribute("cy", String(at.y));
    }
    return placed;
  }

  /** What has no room, or nothing to point at right now, listed in one line. */
  private setStrip(views: readonly TagView[]): void {
    const text = views.map(({ tag }) => `${tag.name}: ${tag.meaning}`).join(" · ");
    if (text === this.stripText) return;
    this.stripText = text;
    this.strip.textContent = text && `also · ${text}`;
    this.strip.hidden = text === "";
    this.blockedAt = -Infinity; // the strip's new size is something to keep clear of
  }

  private blockers(): Rect[] {
    if (this.now - this.blockedAt < BLOCKERS_S) return this.blocked;
    this.blockedAt = this.now;
    this.blocked = [...document.querySelectorAll(BLOCKERS)]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height }));
    return this.blocked;
  }
}
