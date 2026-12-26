import { sceneSound } from "../sound/scenes.js";
import type { SoundState } from "../sound/soundscape.js";
import { stepTheme, switchTheme, THEMES } from "../themes/index.js";
import type { Visualization } from "../themes/types.js";
import { buildTipJar } from "./tip-jar.js";

type PanelContent = "picker" | "menu";
export type Panel = PanelContent | "guide";

/** One panel at a time: pressing the open one closes it, any other swaps. Pure. */
export function nextPanel(open: Panel | null, pressed: Panel): Panel | null {
  return open === pressed ? null : pressed;
}

export interface SceneBar {
  /** The `?` button, and the `?` and `L` keys. */
  toggleGuide(): void;
  setSound(state: SoundState): void;
  /** Once, after a visitor's first tour: there is more than this scene. */
  pulse(): void;
  /** Called as the guide opens and closes. */
  onGuide(fn: (open: boolean) => void): void;
  isOpen(): boolean;
}

const SOUND_NAME: Record<SoundState, string> = {
  off: "sound off",
  on: "sound on",
  waiting: "sound: tap to start",
};
const SPEAKER = "M2.5 6h2.5l3.5-3v10l-3.5-3h-2.5z";
const WAVES = "M10.8 5.8a3.2 3.2 0 0 1 0 4.4M12.7 3.9a5.9 5.9 0 0 1 0 8.2";
const CROSS = "M11 6l4 4M15 6l-4 4";

/** A speaker, crossed out while the sound is off. */
function soundIcon(state: SoundState): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 17 16");
  svg.setAttribute("aria-hidden", "true");
  for (const [d, cls] of [
    [SPEAKER, "body"],
    [state === "off" ? CROSS : WAVES, "mark"],
  ]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("class", cls);
    svg.append(path);
  }
  return svg;
}
const NUDGE_MS = 7000;
/** A press that travels further than this is a look around, not a click away. */
const CLICK_SLOP_PX = 8;

function button(id: string, text: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.id = id;
  b.textContent = text;
  b.title = label;
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

/**
 * The bar at the top left of every scene: `‹ farm ▾ ›  🔈 ? ⋯`. The scene
 * control is always at full strength, since the other scenes are the thing to
 * find; the tools beside it stay quiet until pointed at.
 */
export function initSceneBar(
  active: Visualization,
  opts: { sound: SoundState; onSound: () => void; onShare: () => void; onReplay: () => void }
): SceneBar {
  const bar = document.getElementById("bar") as HTMLElement;
  let open: Panel | null = null;
  let guideListener: (open: boolean) => void = () => {};

  const labelOf = (id: string) => THEMES.find((theme) => theme.id === id)?.label ?? id;
  const step = (by: 1 | -1) => stepTheme(active.id, by);

  const scenes = document.createElement("div");
  scenes.id = "bar-scenes";
  const scene = button("bar-scene", `${active.label} ▾`, `scene: ${active.label}, choose`, () =>
    press("picker")
  );
  scenes.append(
    button("bar-prev", "‹", `previous scene: ${labelOf(step(-1))}`, () => switchTheme(step(-1))),
    scene,
    button("bar-next", "›", `next scene: ${labelOf(step(1))}`, () => switchTheme(step(1)))
  );

  const tools = document.createElement("div");
  tools.id = "bar-tools";
  const sound = button("bar-sound", "", "sound", opts.onSound);
  const guide = button("bar-guide", "?", "what am I looking at?", () => press("guide"));
  const menu = button("bar-menu", "⋯", "share, replay and credits", () => press("menu"));
  tools.append(sound, guide, menu);

  const panel = document.createElement("div");
  panel.id = "bar-panel";
  panel.hidden = true;
  const openers: Array<[Panel, HTMLButtonElement]> = [
    ["picker", scene],
    ["guide", guide],
    ["menu", menu],
  ];
  for (const [, opener] of openers) {
    opener.setAttribute("aria-expanded", "false");
    opener.setAttribute("aria-controls", "bar-panel");
  }

  guide.setAttribute("aria-controls", "guide");

  // built once, on first opening: the menu holds the tip jar's own state, and
  // the picker's pictures are only downloaded by someone who looks at them
  const built = new Map<PanelContent, HTMLElement>();
  const contentOf = (which: PanelContent): HTMLElement => {
    let el = built.get(which);
    if (!el) {
      el =
        which === "picker"
          ? buildPicker(active.id, () => set(null))
          : buildMenu(active.id, {
              onShare: () => {
                set(null);
                opts.onShare();
              },
              onReplay: opts.onReplay,
            });
      built.set(which, el);
    }
    return el;
  };

  function set(next: Panel | null): void {
    if (next === open) return;
    const before = open;
    open = next;
    for (const [which, opener] of openers) {
      opener.setAttribute("aria-expanded", String(which === open));
    }
    // the guide shows in the scene itself, not in the panel
    panel.hidden = open === null || open === "guide";
    if (open !== null && open !== "guide") panel.replaceChildren(contentOf(open));
    if (before === "guide" || open === "guide") guideListener(open === "guide");
  }
  function press(which: Panel): void {
    set(nextPanel(open, which));
  }

  // capture, so an Esc that closes a panel does nothing else (a pinned card,
  // timelord's return to live, the gallery's zoom)
  addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || open === null) return;
      if (panel.contains(document.activeElement)) {
        openers.find(([which]) => which === open)?.[1].focus();
      }
      set(null);
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    { capture: true }
  );
  // a click outside closes; dragging the view to look around does not
  let down = { x: 0, y: 0 };
  addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }), {
    capture: true,
  });
  addEventListener(
    "pointerup",
    (e) => {
      if (open === null || bar.contains(e.target as Node)) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= CLICK_SLOP_PX) set(null);
    },
    { capture: true }
  );

  const setSound = (state: SoundState) => {
    sound.replaceChildren(soundIcon(state), ...(state === "waiting" ? ["tap"] : []));
    sound.title = `${SOUND_NAME[state]} (M)`;
    sound.setAttribute("aria-label", SOUND_NAME[state]);
    sound.dataset.state = state;
    sound.setAttribute("aria-pressed", String(state === "on"));
  };
  setSound(opts.sound);

  bar.append(scenes, tools, panel);
  bar.hidden = false;
  return {
    toggleGuide: () => press("guide"),
    setSound,
    pulse: () => {
      const nudge = document.createElement("span");
      nudge.id = "bar-nudge";
      nudge.textContent = `${THEMES.length - 1} more scenes`;
      tools.after(nudge);
      bar.classList.add("pulse");
      setTimeout(() => {
        nudge.remove();
        bar.classList.remove("pulse");
      }, NUDGE_MS);
    },
    onGuide: (fn) => (guideListener = fn),
    isOpen: () => open !== null,
  };
}

function buildPicker(activeId: string, onCurrent: () => void): HTMLElement {
  const grid = document.createElement("div");
  grid.className = "scene-grid";
  for (const theme of THEMES) {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.className = "scene-choice";
    choice.dataset.scene = theme.id;
    if (theme.id === activeId) choice.setAttribute("aria-current", "true");
    const picture = document.createElement("img");
    picture.src = `/scenes/${theme.id}.webp`;
    picture.alt = "";
    const name = document.createElement("span");
    name.textContent = theme.label;
    const blurb = document.createElement("span");
    blurb.className = "blurb";
    blurb.textContent = theme.blurb;
    choice.append(picture, name, blurb);
    choice.addEventListener("click", () => {
      if (theme.id === activeId) onCurrent();
      else switchTheme(theme.id);
    });
    grid.append(choice);
  }
  return grid;
}

function buildMenu(
  activeId: string,
  on: { onShare: () => void; onReplay: () => void }
): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "bar-menu";
  const item = (id: string, text: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  };
  menu.append(
    item("menu-share", "share this scene", on.onShare),
    item("menu-replay", "replay the last hour", on.onReplay),
    buildTipJar(),
    // CoinGecko's free API asks for attribution wherever its data is shown
    credit("XCH price data by ", "CoinGecko", "https://www.coingecko.com/en/coins/chia")
  );
  // the Park Service asks for credit; the Freesound clips are CC0, credited out of courtesy
  for (const { name, href } of sceneSound(activeId).credits) {
    menu.append(credit("sounds: ", name, href));
  }
  return menu;
}

function credit(before: string, name: string, href: string): HTMLElement {
  const line = document.createElement("div");
  line.className = "bar-credit";
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = name;
  line.append(before, link);
  return line;
}
