import * as THREE from "three";
import type { PriceEvent } from "@grove/shared";
import { FARM } from "./palette.js";
import { blobShadow } from "./scenery.js";
import { glowTexture } from "../shared/textures.js";
import { PriceSign } from "../shared/price-sign.js";
import { formatUsd, trendOf } from "../../ui/price.js";

// Past the far headland, right of the lane's end: clear of the lane band, the
// barnyard (x ≤ −5.5), the silo and the prop scatter, on ground that is flat
// (y = 0). From both ends of the camera's sway it sits ~8° off centre and just
// above the look target, so it stays in frame without covering the rows.
const SIGN_X = 2;
const SIGN_Z = -25.5;
const BOARD_W = 6;
const BOARD_H = 3;
const BOARD_BOTTOM = 1.8; // above the last row's tallest crops
const CHALK_FONT = `"Chalkboard SE", "Segoe Print", "Comic Sans MS", cursive`;

function paintChalkboard(
  ctx: CanvasRenderingContext2D,
  price: PriceEvent | null,
  { width, height }: { width: number; height: number }
): void {
  // slate with a few broad, faint eraser smears
  ctx.fillStyle = "#24332b";
  ctx.fillRect(0, 0, width, height);
  ctx.globalAlpha = 0.07;
  ctx.fillStyle = "#e8eee4";
  for (let i = 0; i < 9; i++) {
    const x = ((i * 137) % 97) / 97;
    const y = ((i * 61) % 89) / 89;
    ctx.beginPath();
    ctx.ellipse(x * width, y * height, 70 + i * 9, 18 + (i % 3) * 8, i * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f1ecd8";
  ctx.font = `600 34px ${CHALK_FONT}`;
  ctx.fillText("~ MARKET PRICE ~", width / 2, height * 0.17);

  if (!price) {
    ctx.font = `600 64px ${CHALK_FONT}`;
    ctx.fillText("XCH  $ ?", width / 2, height * 0.52);
    return;
  }
  ctx.font = `700 96px ${CHALK_FONT}`;
  ctx.fillText(`XCH ${formatUsd(price.usd)}`, width / 2, height * 0.52);

  const trend = trendOf(price.change24h);
  if (price.change24h !== null) {
    ctx.font = `700 46px ${CHALK_FONT}`;
    ctx.fillStyle = trend === "up" ? "#bff0a6" : trend === "down" ? "#f7b0a6" : "#f1ecd8";
    const arrow = trend === "up" ? "↑" : trend === "down" ? "↓" : "→";
    ctx.fillText(
      `${arrow} ${Math.abs(price.change24h).toFixed(1)}% today`,
      width / 2,
      height * 0.84
    );
  }
}

/**
 * A farm-stand chalkboard on two posts, chalked with today's XCH price. It is
 * static scenery like the barn — built once, never moved — and only its face
 * repaints when a fresh quote arrives.
 */
export function createMarketSign(scene: THREE.Scene): void {
  const sign = new PriceSign(512, 256, paintChalkboard);
  const group = new THREE.Group();
  group.position.set(SIGN_X, 0, SIGN_Z);

  const wood = new THREE.MeshStandardMaterial({ color: FARM.wood, roughness: 0.9 });
  const postGeo = new THREE.BoxGeometry(0.22, BOARD_BOTTOM + BOARD_H + 0.25, 0.22);
  for (const x of [-BOARD_W / 2 + 0.35, BOARD_W / 2 - 0.35]) {
    const post = new THREE.Mesh(postGeo, wood);
    post.position.set(x, (BOARD_BOTTOM + BOARD_H + 0.25) / 2, -0.14);
    group.add(post);
  }

  // frame: a slightly larger plank backing behind the slate
  const frame = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W + 0.3, BOARD_H + 0.3, 0.12), wood);
  frame.position.set(0, BOARD_BOTTOM + BOARD_H / 2, 0);
  group.add(frame);

  // the back, seen when the camera orbits round behind the barn: plank seams
  // across the backing, and two rails bolted across the posts with a diagonal
  // brace between them — otherwise it is one flat brown slab
  const dark = new THREE.MeshStandardMaterial({ color: FARM.woodDark, roughness: 0.95 });
  const PLANKS = 6;
  const seamGeo = new THREE.BoxGeometry(BOARD_W + 0.3, 0.035, 0.012);
  for (let i = 1; i < PLANKS; i++) {
    const seam = new THREE.Mesh(seamGeo, dark);
    seam.position.set(0, BOARD_BOTTOM - 0.15 + ((BOARD_H + 0.3) * i) / PLANKS, -0.062);
    group.add(seam);
  }
  const railW = BOARD_W - 0.3;
  const railGeo = new THREE.BoxGeometry(railW, 0.16, 0.07);
  const railYs = [BOARD_BOTTOM + 0.45, BOARD_BOTTOM + BOARD_H - 0.45];
  for (const y of railYs) {
    const rail = new THREE.Mesh(railGeo, wood);
    rail.position.set(0, y, -0.285);
    group.add(rail);
  }
  const rise = railYs[1] - railYs[0];
  const run = railW - 0.9;
  const brace = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(run, rise), 0.13, 0.06), wood);
  brace.rotation.z = Math.atan2(rise, run);
  brace.position.set(0, (railYs[0] + railYs[1]) / 2, -0.285);
  group.add(brace);

  // the face is unlit: the low sun sits almost directly behind it, so a lit
  // material would read as a murky backlit slab. Tinted just under white so
  // the chalk stays below the bloom threshold.
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(BOARD_W, BOARD_H),
    new THREE.MeshBasicMaterial({ map: sign.texture, color: 0xd8d8d8, fog: true })
  );
  face.position.set(0, BOARD_BOTTOM + BOARD_H / 2, 0.065);
  group.add(face);

  // a little chalk ledge along the bottom edge
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W * 0.7, 0.08, 0.22), wood);
  ledge.position.set(0, BOARD_BOTTOM - 0.12, 0.14);
  group.add(ledge);

  scene.add(group);
  blobShadow(scene, glowTexture(), SIGN_X + 0.4, SIGN_Z + 0.6, BOARD_W + 1.2, 1.8, 0.28);
}
