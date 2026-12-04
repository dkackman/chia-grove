import * as THREE from "three";
import type { PriceEvent } from "@grove/shared";
import { onPrice } from "../../ui/price.js";

/**
 * A canvas-backed texture that repaints itself whenever a new XCH/USD quote
 * arrives. Each theme supplies its own `paint` (chalk, pixel font, glowing
 * glyphs…) and decides what mesh wears the texture; this owns the canvas, the
 * subscription and the upload. `paint` is also called once up front with
 * `null`, so a sign shows a sensible "no quote yet" face before the first one.
 */
export class PriceSign {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly unsubscribe: () => void;
  private listeners: Array<(price: PriceEvent) => void> = [];

  constructor(
    width: number,
    height: number,
    private readonly paint: (
      ctx: CanvasRenderingContext2D,
      price: PriceEvent | null,
      size: { width: number; height: number }
    ) => void,
    opts: { pixelated?: boolean } = {}
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    if (opts.pixelated) {
      this.texture.magFilter = THREE.NearestFilter;
      this.texture.minFilter = THREE.NearestFilter;
      this.texture.generateMipmaps = false;
    } else {
      this.texture.anisotropy = 4;
    }
    this.repaint(null);
    this.unsubscribe = onPrice((price) => {
      this.repaint(price);
      for (const fn of this.listeners) fn(price);
    });
  }

  /** Extra hook for a scene that wants to animate on a fresh quote (a flash, a flip). */
  onQuote(fn: (price: PriceEvent) => void): void {
    this.listeners.push(fn);
  }

  private repaint(price: PriceEvent | null): void {
    const { width, height } = this.canvas;
    this.ctx.clearRect(0, 0, width, height);
    this.paint(this.ctx, price, { width, height });
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.unsubscribe();
    this.listeners = [];
    this.texture.dispose();
  }
}
