import * as THREE from "three";
import type { PriceEvent } from "@grove/shared";
import { PriceSign } from "../shared/price-sign.js";
import { anchorTopRight, type CornerAnchor } from "../shared/screen-anchor.js";
import { formatUsd, trendOf } from "../../ui/price.js";

const GLYPH_FONT = `600 128px ui-serif, Georgia, "Times New Roman", serif`;
const SMALL_FONT = `500 60px ui-serif, Georgia, serif`;
const TEAL = "#7dffc4";
const AMBER = "#ffd79a";
const ROSE = "#ff9fb3";
// room on the canvas's right for the glow halo, so it isn't clipped at the edge
const HALO_PAD = 56;

/**
 * Glowing glyphs on transparent black (additive blending turns them into
 * light), set flush right so the readout hugs the screen corner.
 */
function paintGlyphs(
  ctx: CanvasRenderingContext2D,
  price: PriceEvent | null,
  { width, height }: { width: number; height: number }
): void {
  if (!price) return;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  const x = width - HALO_PAD;
  const glow = (text: string, font: string, color: string, y: number, blur: number) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    // two passes: a wide halo, then a tighter core so the strokes stay legible
    ctx.shadowBlur = blur;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = blur * 0.3;
    ctx.fillText(text, x, y);
  };
  glow(`XCH ${formatUsd(price.usd)}`, GLYPH_FONT, TEAL, height * 0.38, 48);
  if (price.change24h !== null) {
    const trend = trendOf(price.change24h);
    const mark = trend === "up" ? "▲" : trend === "down" ? "▼" : "◆";
    const color = trend === "up" ? TEAL : trend === "down" ? ROSE : AMBER;
    glow(
      `${mark} ${Math.abs(price.change24h).toFixed(1)}% · 24h`,
      SMALL_FONT,
      color,
      height * 0.78,
      26
    );
  }
}

const CANVAS_W = 1024;
const CANVAS_H = 400;
// Upper-right corner, just below the status line. The glyphs' right edge sits
// HALO_PAD texels in from the canvas edge, so `right` is trimmed to match.
const ANCHOR: CornerAnchor = {
  width: 300,
  height: (300 * CANVAS_H) / CANVAS_W,
  right: 16 - (HALO_PAD * 300) / CANVAS_W,
  top: 28,
  minLeft: 56,
};
const GLOW_SECONDS = 2.5;

/**
 * The XCH price written in bioluminescent glyphs, pinned to the upper-right
 * corner of the view. Still a mesh in the scene, so the bloom pass gives it
 * the same soft glow as the meadow; it breathes like the mycelium and flares
 * when a fresh quote arrives.
 */
export class PriceGlyphs {
  private readonly plate: THREE.Mesh;
  private readonly mat: THREE.MeshBasicMaterial;
  private quotedAt = -Infinity;
  private pendingFlash = false;

  constructor(
    scene: THREE.Scene,
    private reducedMotion: boolean
  ) {
    const sign = new PriceSign(CANVAS_W, CANVAS_H, paintGlyphs);
    this.mat = new THREE.MeshBasicMaterial({
      map: sign.texture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false, // a HUD: nothing in the meadow passes in front of it
      fog: false,
      opacity: 0.85,
    });
    this.plate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mat);
    this.plate.renderOrder = 10;
    this.plate.frustumCulled = false;
    scene.add(this.plate);
    // the flash needs scene time, which the quote doesn't carry: stamp it next update
    sign.onQuote(() => (this.pendingFlash = true));
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /** Re-pin to the corner after the camera has moved this frame, and animate the glow. */
  update(t: number, camera: THREE.PerspectiveCamera): void {
    if (this.pendingFlash) {
      this.pendingFlash = false;
      this.quotedAt = t;
    }
    anchorTopRight(this.plate, camera, ANCHOR);
    const flash = Math.max(0, 1 - (t - this.quotedAt) / GLOW_SECONDS);
    const breathe = this.reducedMotion ? 0 : Math.sin(t * 0.8) * 0.06;
    this.mat.opacity = 0.8 + breathe + flash * 0.25;
  }
}
