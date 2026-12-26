import { storage } from "../ui/storage.js";
import type { Visualization } from "./types.js";

/**
 * A registered theme: just enough to list it (scene picker, 1–6 shortcuts) and
 * resolve it, with the scene itself behind `load()`. Only one theme runs per
 * page load (switching reloads), so each is its own dynamic-import chunk —
 * a visitor downloads the scene they're looking at, not all six.
 */
export interface ThemeEntry {
  id: string;
  label: string;
  /** One line for the scene picker. */
  blurb: string;
  /** The scene is itself a list of blocks, so the shell's log would only repeat it. */
  ownLog?: true;
  load(): Promise<Visualization>;
}

export const THEMES: readonly ThemeEntry[] = [
  {
    id: "grove",
    label: "grove",
    blurb: "a night meadow that grows with every spend",
    load: () => import("./grove/index.js").then((m) => m.grove),
  },
  {
    id: "farm",
    label: "farm",
    blurb: "each block plows a row, each spend is a crop",
    load: () => import("./farm/index.js").then((m) => m.farm),
  },
  {
    id: "gallery",
    label: "gallery",
    blurb: "new NFTs, framed and hung as they move",
    load: () => import("./gallery/index.js").then((m) => m.gallery),
  },
  {
    id: "mine",
    label: "mineworld",
    blurb: "every block raises new land on a voxel island",
    load: () => import("./mine/index.js").then((m) => m.mine),
  },
  {
    id: "board",
    label: "The Big Board",
    blurb: "a split-flap departure board of live spends",
    ownLog: true,
    load: () => import("./board/index.js").then((m) => m.board),
  },
  {
    id: "timelord",
    label: "timelord",
    blurb: "the chain as a helix of time, block by block",
    load: () => import("./timelord/index.js").then((m) => m.timelord),
  },
];
export const THEME_STORAGE_KEY = "grove.theme";

/** Pure (no DOM access) so it's unit-testable: URL param wins, then stored, then grove. */
export function resolveTheme(search: string, stored: string | null): ThemeEntry {
  const requested = new URLSearchParams(search).get("theme") ?? stored;
  return THEMES.find((theme) => theme.id === requested) ?? THEMES[0];
}

/** `href` with `?theme=` set, so a copied or shared link opens the same scene
 * even when the theme came from localStorage. */
export function withThemeParam(href: string, id: string): string {
  const url = new URL(href);
  url.searchParams.set("theme", id);
  return url.toString();
}

/** The id `by` places along from `id` in the scene list, wrapping. Pure. */
export function stepTheme(id: string, by: 1 | -1): string {
  const at = THEMES.findIndex((theme) => theme.id === id);
  return THEMES[(at + by + THEMES.length) % THEMES.length].id;
}

/** Persist + reload; the snapshot replay repopulates the new scene. */
export function switchTheme(id: string): void {
  storage.setItem(THEME_STORAGE_KEY, id);
  const url = new URL(location.href);
  url.searchParams.set("theme", id);
  location.assign(url.toString());
}
