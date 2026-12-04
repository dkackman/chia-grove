import * as THREE from "three";
import type { PriceEvent } from "@grove/shared";
import { PriceSign } from "../shared/price-sign.js";
import { anchorTopRight, type CornerAnchor } from "../shared/screen-anchor.js";
import { formatUsd, trendOf } from "../../ui/price.js";

// 5×7 bitmap glyphs ("#" = lit) for just the characters a price tag needs, so
// the tag gets real pixel type instead of a blurred, nearest-sampled system font.
const FONT: Record<string, readonly string[]> = {
  "0": [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
  "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  "2": [" ### ", "#   #", "    #", "  ## ", " #   ", "#    ", "#####"],
  "3": [" ### ", "#   #", "    #", "  ## ", "    #", "#   #", " ### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  "6": ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
  "7": ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
  "9": [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
  X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "],
  H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  $: ["  #  ", " ####", "# #  ", " ### ", "  # #", "#### ", "  #  "],
  ".": ["     ", "     ", "     ", "     ", "     ", " ##  ", " ##  "],
  ",": ["     ", "     ", "     ", "     ", " ##  ", "  #  ", " #   "],
  "%": ["##  #", "##  #", "   # ", "  #  ", " #   ", "#  ##", "#  ##"],
  "-": ["     ", "     ", "     ", "#####", "     ", "     ", "     "],
  "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
  "▲": ["     ", "  #  ", " ### ", "#####", "     ", "     ", "     "],
  "▼": ["     ", "     ", "#####", " ### ", "  #  ", "     ", "     "],
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
};
const ADVANCE = 6; // 5 px glyph + 1 px tracking

// Minecraft's chat colours (§6 gold, §a green, §c red, §f white) and its text
// shadow: the same colour at a quarter brightness, offset one pixel down-right.
const GOLD = "#ffaa00";
const GREEN = "#55ff55";
const RED = "#ff5555";
const WHITE = "#ffffff";
const shadowOf = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const q = (c: number) => (c >> 2).toString(16).padStart(2, "0");
  return `#${q((n >> 16) & 255)}${q((n >> 8) & 255)}${q(n & 255)}`;
};

type Run = { text: string; color: string };

/** Lay out colour runs as pixel glyphs from `left`; unknown characters draw as blanks. */
function drawRuns(ctx: CanvasRenderingContext2D, runs: Run[], left: number, top: number): void {
  let x = left;
  for (const { text, color } of runs) {
    for (const ch of text) {
      const rows = FONT[ch] ?? FONT[" "];
      for (const [fill, dx] of [
        [shadowOf(color), 1],
        [color, 0],
      ] as const) {
        ctx.fillStyle = fill;
        for (let y = 0; y < 7; y++) {
          for (let gx = 0; gx < 5; gx++) {
            if (rows[y][gx] === "#") ctx.fillRect(x + gx + dx, top + y + dx, 1, 1);
          }
        }
      }
      x += ADVANCE;
    }
  }
}

function paintNametag(
  ctx: CanvasRenderingContext2D,
  price: PriceEvent | null,
  { width, height }: { width: number; height: number }
): void {
  const runs: Run[] = [{ text: "XCH ", color: GOLD }];
  if (!price) {
    runs.push({ text: "$?", color: WHITE });
  } else {
    runs.push({ text: formatUsd(price.usd), color: WHITE });
    const trend = trendOf(price.change24h);
    if (price.change24h !== null && trend !== "flat") {
      runs.push({
        text: ` ${trend === "up" ? "▲" : "▼"}${Math.abs(price.change24h).toFixed(1)}%`,
        color: trend === "up" ? GREEN : RED,
      });
    }
  }
  // the nametag plate hugs the text, like the game's, flush with the canvas's
  // right edge so the tag's right side lines up with the screen corner
  const textW = runs.reduce((n, r) => n + r.text.length, 0) * ADVANCE - 1;
  const plateW = textW + 4;
  ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
  ctx.fillRect(width - plateW, 0, plateW, height);
  drawRuns(ctx, runs, width - plateW + 2, Math.floor((height - 8) / 2));
}

const CANVAS_W = 128;
const CANVAS_H = 11;
// Upper-right corner, just below the status line, at ~2.4 screen px per
// texel; on narrow phones it shrinks to leave the legend button clear.
const ANCHOR: CornerAnchor = {
  width: CANVAS_W * 2.4,
  height: CANVAS_H * 2.4,
  right: 16,
  top: 38,
  minLeft: 64,
};

/**
 * A nametag carrying the XCH price — the floating-label idiom players know
 * from the game — pinned in the upper-right corner of the view. It is still a
 * sprite in the scene (pixel font, chat colours, text shadow), just held at a
 * fixed spot in front of the orbiting camera.
 */
export class PriceNametag {
  private readonly sprite: THREE.Sprite;

  constructor(scene: THREE.Scene) {
    const sign = new PriceSign(CANVAS_W, CANVAS_H, paintNametag, { pixelated: true });
    this.sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: sign.texture,
        transparent: true,
        depthTest: false, // drawn over everything, like a HUD
        fog: false,
        toneMapped: false,
      })
    );
    this.sprite.renderOrder = 10;
    this.sprite.frustumCulled = false;
    this.sprite.visible = false;
    sign.onQuote(() => (this.sprite.visible = true));
    scene.add(this.sprite);
  }

  /** Re-pin to the corner after the camera has moved this frame. */
  update(camera: THREE.PerspectiveCamera): void {
    anchorTopRight(this.sprite, camera, ANCHOR);
  }
}
