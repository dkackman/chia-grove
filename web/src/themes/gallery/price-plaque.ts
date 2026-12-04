import * as THREE from "three";
import type { PriceEvent } from "@grove/shared";
import { GALLERY } from "./palette.js";
import { WALL } from "./layout.js";
import { RAIL_Y } from "./wall-shader.js";
import { PriceSign } from "../shared/price-sign.js";
import { formatUsd, trendOf } from "../../ui/price.js";

const hex = (c: number) => "#" + c.toString(16).padStart(6, "0");
const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`;

/** Museum wall-text: small caps title, the figure set large, a quiet caption. */
function paintPlaque(
  ctx: CanvasRenderingContext2D,
  price: PriceEvent | null,
  { width, height }: { width: number; height: number }
): void {
  ctx.fillStyle = hex(GALLERY.matIvory);
  ctx.fillRect(0, 0, width, height);
  // engraved brass border, inset like a mounted label
  ctx.strokeStyle = hex(GALLERY.brass);
  ctx.lineWidth = 6;
  ctx.strokeRect(9, 9, width - 18, height - 18);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(19, 19, width - 38, height - 38);

  ctx.fillStyle = "#2b2622";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = `500 22px ${SERIF}`;
  ctx.letterSpacing = "4px";
  ctx.fillText("VALUATION · XCH / USD", 40, 50);
  ctx.letterSpacing = "0px";

  ctx.font = `italic 600 64px ${SERIF}`;
  ctx.fillText(price ? formatUsd(price.usd) : "—", 40, 108);

  if (price && price.change24h !== null) {
    const trend = trendOf(price.change24h);
    ctx.textAlign = "right";
    ctx.font = `500 30px ${SERIF}`;
    ctx.fillStyle = trend === "up" ? "#2f5d3a" : trend === "down" ? "#7a2e2a" : "#4a4440";
    const verb = trend === "up" ? "up" : trend === "down" ? "down" : "unchanged";
    const amount = trend === "flat" ? "" : ` ${Math.abs(price.change24h).toFixed(1)}%`;
    ctx.fillText(`${verb}${amount}, 24 h`, width - 40, 110);
  }
}

const PLAQUE_W = 2.4;
const PLAQUE_H = 0.7;
// between the lamp hoods (top ≈ 8.55) and the painted picture rail
const PLAQUE_Y = 9.0;

/**
 * A brass-edged ivory plaque hung on two wires from the picture rail, giving
 * the XCH price as a museum "valuation" card. It glides along the wall with
 * the camera, so it stays in view while the wall pans, and simply drops out of
 * frame when a piece is focused.
 */
export class PricePlaque {
  private readonly group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    const sign = new PriceSign(560, 164, paintPlaque);
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(PLAQUE_W, PLAQUE_H),
      // unlit, like the art planes, and held under the bloom threshold
      new THREE.MeshBasicMaterial({ map: sign.texture, color: 0xa6a299, toneMapped: false })
    );
    this.group.add(plaque);

    // hanging wires, slightly splayed up to the rail
    const wireMat = new THREE.LineBasicMaterial({
      color: GALLERY.brass,
      transparent: true,
      opacity: 0.6,
    });
    const top = RAIL_Y - PLAQUE_Y;
    const wires = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-PLAQUE_W * 0.32, PLAQUE_H / 2, 0),
      new THREE.Vector3(-PLAQUE_W * 0.2, top, 0),
      new THREE.Vector3(PLAQUE_W * 0.32, PLAQUE_H / 2, 0),
      new THREE.Vector3(PLAQUE_W * 0.2, top, 0),
    ]);
    this.group.add(new THREE.LineSegments(wires, wireMat));

    this.group.position.set(0, PLAQUE_Y, WALL.z + 0.03);
    this.group.visible = false;
    sign.onQuote(() => (this.group.visible = true));
    scene.add(this.group);
  }

  /** Ease along the wall after the camera so the plaque rides with the view. */
  follow(cameraX: number, dt: number, reducedMotion = false): void {
    const x = this.group.position.x;
    this.group.position.x = x + (cameraX - x) * (reducedMotion ? 1 : Math.min(1, dt * 1.5));
  }
}
