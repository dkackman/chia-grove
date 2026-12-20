import { switchTheme, THEMES } from "../themes/index.js";
import { NATURE } from "../sound/nature.js";
import type { Visualization } from "../themes/types.js";
import { SMALL_SCREEN } from "./small-screen.js";

const COLLAPSED_KEY = "grove.legend.collapsed";

export interface LegendHandle {
  /** Collapse or expand the legend (same as clicking its toggle). */
  toggle(): void;
  /** Relabel the sound button ("sound: on", …); a no-op without one. */
  setSoundLabel(text: string): void;
}

export function initLegend(
  active: Visualization,
  opts: {
    onShare?: () => void;
    onReplay?: () => void;
    sound?: { label: string; onToggle: () => void };
  } = {}
): LegendHandle {
  const legend = document.getElementById("legend") as HTMLDivElement;

  const header = document.createElement("button");
  header.id = "legend-toggle";
  header.type = "button";
  header.setAttribute("aria-controls", "legend-body");

  const body = document.createElement("div");
  body.id = "legend-body";

  const picker = document.createElement("label");
  picker.id = "legend-scene";
  picker.append("scene");
  const select = document.createElement("select");
  select.id = "scene-selector";
  for (const theme of THEMES) {
    const option = document.createElement("option");
    option.value = theme.id;
    option.textContent = theme.label;
    option.selected = theme.id === active.id;
    select.appendChild(option);
  }
  wireThemeSelect(select, active.id);
  picker.appendChild(select);

  const list = document.createElement("ul");
  for (const [swatchClass, label] of active.legend) {
    const item = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = `sw ${swatchClass}`;
    item.append(swatch, label);
    list.appendChild(item);
  }
  body.append(picker, list, buildPriceCredit());
  if (NATURE[active.id]) body.append(buildSoundCredit());
  if (opts.onShare) {
    const share = document.createElement("button");
    share.type = "button";
    share.id = "legend-share";
    share.textContent = "share this scene";
    share.addEventListener("click", opts.onShare);
    body.append(share);
  }
  if (opts.onReplay) {
    const replay = document.createElement("button");
    replay.type = "button";
    replay.id = "legend-replay";
    replay.textContent = "replay the last hour";
    replay.addEventListener("click", opts.onReplay);
    body.append(replay);
  }
  let soundButton: HTMLButtonElement | null = null;
  if (opts.sound) {
    soundButton = document.createElement("button");
    soundButton.type = "button";
    soundButton.id = "legend-sound";
    soundButton.textContent = opts.sound.label;
    soundButton.addEventListener("click", opts.sound.onToggle);
    body.append(soundButton);
  }
  body.append(buildTipJar());

  // first visit on a phone (upright or on its side): start as the ⓘ button — open, the legend covers
  // nearly half the screen (the log does the same, see console.ts)
  const stored = localStorage.getItem(COLLAPSED_KEY);
  let collapsed = stored === null ? matchMedia(SMALL_SCREEN).matches : stored === "1";
  const render = () => {
    body.hidden = collapsed;
    header.setAttribute("aria-expanded", String(!collapsed));
    header.setAttribute("aria-label", collapsed ? "Show legend" : "Hide legend");
    if (collapsed) {
      header.textContent = "ⓘ";
    } else {
      // title left, ✕ pushed to the right edge (the button is a flex row)
      const title = document.createElement("span");
      title.textContent = "chia grove";
      const close = document.createElement("span");
      close.textContent = "✕";
      close.setAttribute("aria-hidden", "true");
      header.replaceChildren(title, close);
    }
    legend.classList.toggle("collapsed", collapsed);
  };
  const toggle = () => {
    collapsed = !collapsed;
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
    render();
  };
  header.addEventListener("click", toggle);

  legend.append(header, body);
  render();
  legend.hidden = false;
  return {
    toggle,
    setSoundLabel: (text) => {
      if (soundButton) soundButton.textContent = text;
    },
  };
}

/**
 * Switching scenes reloads the page, so only switch on an explicit commit. On
 * Windows/Linux, arrow keys on a *closed* <select> change its value and fire
 * `change` on every press — that must not reload. Such a change is dispatched
 * in the same task as its keydown, so a flag cleared by a 0 ms timeout tells it
 * apart from a pick made in an opened list (mouse, touch, or Enter in macOS's
 * popup), which commits immediately. A keyboard-browsed value commits on Enter
 * or when focus leaves the select.
 */
function wireThemeSelect(select: HTMLSelectElement, activeId: string): void {
  let fromKey = false;
  let committed = false;
  const commit = () => {
    if (committed || select.value === activeId) return;
    committed = true;
    switchTheme(select.value);
  };
  select.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
      return;
    }
    if (e.key === "Escape") {
      select.value = activeId; // abandon a keyboard-browsed choice
      return;
    }
    fromKey = true;
    setTimeout(() => (fromKey = false), 0);
  });
  select.addEventListener("change", () => {
    if (!fromKey) commit();
  });
  select.addEventListener("blur", commit);
}

// CoinGecko's free API asks for attribution wherever its data is shown; every
// scene shows the XCH/USD quote, so the credit lives in the shared legend.
function buildPriceCredit(): HTMLDivElement {
  const credit = document.createElement("div");
  credit.id = "legend-credit";
  const link = document.createElement("a");
  link.href = "https://www.coingecko.com/en/coins/chia";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "CoinGecko";
  credit.append("XCH price data by ", link);
  return credit;
}

// The recorded nature sounds (farm, grove) are public domain; the National Park
// Service asks for credit.
function buildSoundCredit(): HTMLDivElement {
  const credit = document.createElement("div");
  credit.id = "legend-sound-credit";
  const link = document.createElement("a");
  link.href = "https://www.nps.gov/subjects/sound/gallery.htm";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "National Park Service";
  credit.append("nature sounds: ", link);
  return credit;
}

// xchtip.app embeddable tip widget. The script boots on load, finds its own
// <script> tag, and mounts the button inline right after it — so injecting it
// into our own container lands the button here in the legend.
//
// It's loaded only when someone asks for it: the widget pulls further
// third-party code (esm.sh, WalletConnect) that most visitors never need, so
// until that click nothing leaves this origin for it.
export const TIP_SCRIPT_SRC = "https://xchtip.app/embed/xch-tip.js";

export function buildTipJar(): HTMLDivElement {
  const tip = document.createElement("div");
  tip.id = "legend-tip";

  const open = document.createElement("button");
  open.type = "button";
  open.id = "legend-tip-open";
  open.textContent = "tip the grove (XCH)";
  open.addEventListener("click", () => {
    open.disabled = true;
    open.textContent = "loading tip jar…";

    const script = document.createElement("script");
    script.src = TIP_SCRIPT_SRC;
    script.async = true;
    script.dataset.recipient = "xch1tjmpazqs9vnylc40ygw4xtq6e760nha3l8cw8kp3jx5rrq79krxqs5pg0g";
    script.dataset.asset = "xch";
    script.dataset.scheme = "green";
    script.dataset.variant = "inline";
    script.addEventListener("load", () => open.remove());
    script.addEventListener("error", () => {
      script.remove();
      open.disabled = false;
      open.textContent = "tip jar unavailable — retry";
    });
    tip.appendChild(script);
  });
  tip.appendChild(open);

  return tip;
}
