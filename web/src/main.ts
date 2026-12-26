import { GroveFeed } from "./net/feed.js";
import { MomentDirector } from "./moments/director.js";
import { MomentCaption } from "./moments/caption.js";
import { withReplayParam } from "./net/replay.js";
import { Soundscape } from "./sound/soundscape.js";
import {
  BlockLinkTracker,
  readLinkHeight,
  withHeightParam,
  type LinkOutcome,
} from "./ui/deep-link.js";
import { blockHeight } from "./ui/format.js";
import { setBlockLinkHandler, setCardNames } from "./ui/detail-card.js";
import { captureCanvas, shareFileName, shareScene, type ShareResult } from "./ui/share.js";
import type { Visualization, VisualizationHandle } from "./themes/types.js";
import { Guide } from "./guide/guide.js";
import { markSeen, readSeen } from "./guide/tour.js";
import {
  resolveTheme,
  switchTheme,
  THEMES,
  THEME_STORAGE_KEY,
  withThemeParam,
} from "./themes/index.js";
import { attachPicker } from "./ui/picker.js";
import { BlockConsole } from "./ui/console.js";
import { initSceneBar, type SceneBar } from "./ui/scene-bar.js";
import { notePrice } from "./ui/price.js";
import { shortcutFor } from "./ui/shortcuts.js";
import { storage } from "./ui/storage.js";

const canvas = document.getElementById("grove") as HTMLCanvasElement;
const status = document.getElementById("status") as HTMLDivElement;

const entry = resolveTheme(location.search, storage.getItem(THEME_STORAGE_KEY));
// pin the scene in the address bar: share and card links copy location.href
history.replaceState(history.state, "", withThemeParam(location.href, entry.id));
document.documentElement.dataset.scene = entry.id; // the shell's accent (style.css)
let bar: SceneBar | null = null;

// Opt-in sound: the speaker button or M. A remembered "on" (or one the browser
// hasn't started yet) waits for the next gesture: any press but the sound
// controls themselves, which toggle it directly.
const sound = new Soundscape(entry.id);
sound.onChange((s) => bar?.setSound(s));
// Only events the browser counts as user activation can start audio: pointerup
// (a touch pointerdown doesn't count) and keydown other than Escape.
const unlockSound = (e: Event): void => {
  if (sound.state !== "waiting") return;
  const target = e.target as Element | null;
  if (target?.closest?.("#bar-sound")) return;
  if (e instanceof KeyboardEvent && (e.key === "m" || e.key === "M" || e.key === "Escape")) return;
  sound.unlock();
};
addEventListener("pointerup", unlockSound, { capture: true });
addEventListener("keydown", unlockSound, { capture: true });
if (new URLSearchParams(location.search).get("soundcheck") === "1") {
  // the e2e's measured stand-in for listening; its own chunk, never loaded otherwise
  void import("./sound/level-check.js").then((m) => {
    window.__groveSoundCheck = m.renderLevels;
  });
}

// 1–6 switch scene, ? or L toggles the guide, M sound (ignored while typing or with modifiers)
addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.repeat) return;
  const shortcut = shortcutFor(e, THEMES.length);
  if (!shortcut) return;
  if (shortcut.type === "guide") bar?.toggleGuide();
  else if (shortcut.type === "sound") sound.toggle();
  else if (THEMES[shortcut.index].id !== entry.id) switchTheme(THEMES[shortcut.index].id);
  e.preventDefault();
});
const blockConsole = entry.ownLog
  ? null
  : new BlockConsole(document.getElementById("console") as HTMLDivElement);

status.setAttribute("role", "status");
status.setAttribute("aria-live", "polite");
// The label is what's announced; the per-second countdown sits in an
// aria-hidden span so screen readers aren't read a number every second.
const statusLabel = document.createElement("span");
const statusRetry = document.createElement("span");
statusRetry.setAttribute("aria-hidden", "true");
status.append(statusLabel, statusRetry);
let retryTicker: number | undefined;

// A short message on the status line ("block N isn't in this scene", "link
// copied"), after which the line goes back to whatever the feed status says.
let feedLabel = "";
let feedHidden = false;
let flashTimer: number | undefined;
function flashStatus(text: string, ms: number): void {
  clearTimeout(flashTimer);
  statusLabel.textContent = text;
  status.hidden = false;
  flashTimer = window.setTimeout(() => {
    flashTimer = undefined;
    statusLabel.textContent = feedLabel;
    status.hidden = feedHidden;
  }, ms);
}

const feed = new GroveFeed();
feed.onStatus((s, info) => {
  feedHidden = s === "live";
  feedLabel =
    s === "demo" ? "demo" : s === "stale" ? "signal lost" : s === "connecting" ? "connecting" : "";
  if (flashTimer !== undefined) return; // a message is showing; it restores these when done
  status.hidden = feedHidden;
  const label = feedLabel;
  if (statusLabel.textContent !== label) statusLabel.textContent = label;
  clearInterval(retryTicker);
  statusRetry.textContent = "";
  if (s !== "stale") return;
  const tick = () => {
    const secs = info.retryAt === undefined ? 0 : Math.ceil((info.retryAt - Date.now()) / 1000);
    statusRetry.textContent = secs > 0 ? ` · retry in ${secs}s` : " · reconnecting…";
  };
  tick();
  if (info.retryAt !== undefined) retryTicker = window.setInterval(tick, 1000);
});

// Replay (?replay=1): a pill with the replayed block's own time and a skip
// button; when the replay ends the URL drops ?replay so a reload is live.
const replayPill = document.getElementById("replay") as HTMLDivElement;
const replayLabel = document.getElementById("replay-label") as HTMLSpanElement;
document.getElementById("replay-skip")?.addEventListener("click", () => feed.skipReplay());
let replayed = false;
const clock = (unixS: number): string => {
  const d = new Date(unixS * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
feed.onReplay(({ playing, blockTime }) => {
  replayPill.hidden = !playing;
  if (playing) {
    replayed = true;
    replayLabel.textContent = blockTime === null ? "replay" : `replay · ${clock(blockTime)}`;
    return;
  }
  if (!replayed) return;
  replayed = false;
  history.replaceState(history.state, "", withReplayParam(location.href, false));
  flashStatus("back to live", 3000);
});

// first listener, so the shared price store is current before any scene sees the event
feed.onEvent(notePrice);
feed.onEvent((event) => sound.handle(event));
const SHARE_MESSAGES: Record<ShareResult, string | null> = {
  shared: null,
  cancelled: null,
  "copied+downloaded": "link copied · picture saved",
  copied: "link copied",
  downloaded: "picture saved",
};

async function share(themeId: string, label: string): Promise<void> {
  const height = readLinkHeight(location.search);
  const result = await shareScene({
    url: location.href,
    title:
      height === null
        ? `chia grove · ${label}`
        : `chia grove · ${label} · block ${blockHeight(height)}`,
    fileName: shareFileName(themeId, height),
    capture: () => captureCanvas(canvas),
  });
  const message = SHARE_MESSAGES[result];
  if (message) flashStatus(message, 3000);
}

const notHere = (height: number) =>
  flashStatus(`block ${blockHeight(height)} isn't in this scene`, 4000);

/** Mark the block named by `?height=` once the scene has replayed its history. */
function wireDeepLink(handle: VisualizationHandle): void {
  const link = new BlockLinkTracker(
    handle.readsHeightLink ? null : readLinkHeight(location.search)
  );
  const act = (outcome: LinkOutcome): void => {
    if (outcome === null) return;
    if (outcome.kind === "missing" || !handle.focusHeight?.(outcome.height))
      notHere(outcome.height);
  };
  feed.onEvent((event) => {
    if (event.type !== "block") return;
    const outcome = link.noteBlock(event.height);
    // a live block's sprouts follow it in the batch: mark once they've landed
    if (outcome !== null) feed.afterDrain(() => act(outcome));
  });
  feed.onCaughtUp(() => act(link.caughtUp()));
  // a detail card's "link to block N": put the link in the address bar and mark it now
  setBlockLinkHandler((height) => {
    link.clear();
    history.replaceState(history.state, "", withHeightParam(location.href, height));
    if (!handle.focusHeight?.(height)) notHere(height);
  });
}

/** Live moments: a caption for every one the director plays, and the theme's camera beat. */
function wireMoments(handle: VisualizationHandle): void {
  const director = new MomentDirector();
  const caption = new MomentCaption(document.getElementById("moment"));
  feed.onEvent((event) => {
    const moment = director.accept(event, Date.now() / 1000, {
      catchingUp: feed.catchingUp,
      hidden: document.visibilityState === "hidden",
    });
    if (!moment) return;
    caption.show(moment);
    handle.playMoment?.(moment);
  });
}

/** The scene's tags: `?` shows them all, and a first visit gets a short tour. */
function wireGuide(theme: Visualization, handle: VisualizationHandle, bar: SceneBar): void {
  const guide = new Guide(theme.guide, handle, () => bar.isOpen());
  let last = performance.now();
  handle.onFrame(() => {
    const now = performance.now();
    guide.update(Math.min(0.1, (now - last) / 1000));
    last = now;
  });
  bar.onGuide((open) => (open ? guide.show() : guide.hide()));

  const seen = readSeen(storage);
  const params = new URLSearchParams(location.search);
  // a replay or a link to a block has its own thing to show
  if (seen.has(theme.id) || params.has("replay") || params.has("height")) return;
  let started = false;
  feed.onCaughtUp(() => {
    if (started) return; // a reconnect catches up again
    started = true;
    guide.startTour({
      shown: () => markSeen(storage, theme.id),
      ended: () => {
        if (seen.size === 0) bar.pulse();
      },
    });
  });
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    addEventListener(type, () => guide.noteInput(), { capture: true, passive: true });
  }
}

// A chunk that fails to load is almost always a stale tab after a deploy (its
// hashed scene chunk is gone) — reload once for the fresh HTML; if that also
// fails, say so instead of looping.
const RELOAD_KEY = "grove.chunk-reload";
entry.load().then(
  (theme) => {
    sessionStorage.removeItem(RELOAD_KEY);
    bar = initSceneBar(theme, {
      onShare: () => void share(theme.id, theme.label),
      onReplay: () => location.assign(withReplayParam(location.href, true)),
      sound: sound.state,
      onSound: () => sound.toggle(),
    });
    const handle = theme.start(canvas, feed);
    if (!handle.selfManagedInput) attachPicker(canvas, handle);
    wireDeepLink(handle);
    wireMoments(handle);
    setCardNames(theme.names ?? {});
    wireGuide(theme, handle, bar);
    if (blockConsole) feed.onEvent((event) => blockConsole.handle(event));
    feed.start();
  },
  (err: unknown) => {
    console.error("failed to load scene", entry.id, err);
    if (sessionStorage.getItem(RELOAD_KEY) !== entry.id) {
      sessionStorage.setItem(RELOAD_KEY, entry.id);
      location.reload();
      return;
    }
    status.hidden = false;
    statusLabel.textContent = "scene failed to load — try reloading";
  }
);
