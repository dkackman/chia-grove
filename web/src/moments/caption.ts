import type { MomentEvent } from "@grove/shared";
import { BEAT_SECONDS } from "../themes/shared/camera-beat.js";

const MOJO = 10n ** 12n;

/** Whole XCH, rounded, with thousands separators: "100,000". */
function wholeXch(mojos: string): string {
  const m = BigInt(mojos);
  return ((m + MOJO / 2n) / MOJO).toLocaleString("en-US");
}

/** XCH with up to 3 decimals, trailing zeros dropped: "0.102", "0.02". */
function smallXch(mojos: string): string {
  return (Number(BigInt(mojos) / 1_000_000n) / 1e6).toFixed(3).replace(/\.?0+$/, "");
}

/** The caption for a moment, or null for a kind (or a moment) this client can't describe. Pure. */
export function momentLine(m: MomentEvent): string | null {
  switch (m.kind) {
    case "whale":
      return m.amount ? `whale · ${wholeXch(m.amount)} XCH moved` : null;
    case "fees":
      return m.amount ? `fee spike · ${smallXch(m.amount)} XCH in one block` : null;
    case "mint-wave":
      return m.count ? `mint wave · ${m.count} NFTs minted` : null;
    default:
      return null;
  }
}

/** The `#moment` pill: shows a moment's line for the length of a beat. */
export class MomentCaption {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly el: HTMLElement | null) {}

  show(m: MomentEvent): void {
    const line = momentLine(m);
    if (!this.el || !line) return;
    this.el.textContent = line;
    this.el.hidden = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.el) this.el.hidden = true;
    }, BEAT_SECONDS * 1000);
  }
}
