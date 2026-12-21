import type { BlockWin } from "@grove/shared";
import { farmId, isSolo } from "../shared/winners.js";
import * as THREE from "three";
import { FlapGrid } from "./flapgrid.js";
import { BOARD_COLS, NARROW_COLS, clampFrac } from "./rows.js";
import { mojosToXch } from "../../ui/format.js";
import type { DetailStatus } from "./detail.js";
import { formatUsd, trendOf } from "../../ui/price.js";

const padR = (s: string, n: number) => s.slice(0, n).padEnd(n);
const padL = (s: string, n: number) => s.slice(0, n).padStart(n);

/** Right-hand columns of row 2 reserved for the XCH/USD quote. */
export const PRICE_COLS = 18;

/** "XCH $0.86 ▼2.4%" — the board's price field. Pure. */
export function priceFieldText(usd: number, change24h: number | null): string {
  const trend = trendOf(change24h);
  const change =
    change24h === null || trend === "flat"
      ? ""
      : ` ${trend === "up" ? "▲" : "▼"}${Math.abs(change24h).toFixed(Math.abs(change24h) >= 99.95 ? 0 : 1)}%`;
  const base = `XCH ${formatUsd(usd)}`;
  // never let the field truncate mid-number: drop the change before that
  return (base + change).length <= PRICE_COLS ? base + change : base;
}

/** A `▮`/`·` fill bar `width` chars wide. Pure. */
export function mempoolGauge(size: number, width: number, full = 5000): string {
  const raw = Math.round(Math.min(1, size / full) * width);
  const filled = Number.isFinite(raw) ? Math.max(0, Math.min(width, raw)) : 0;
  return "▮".repeat(filled) + "·".repeat(width - filled);
}

/** Pretty-print a netspace byte count (string) as e.g. "38.2 EIB". */
function netspaceText(bytes: string): string {
  const units = ["B", "KIB", "MIB", "GIB", "TIB", "PIB", "EIB"];
  let v = Number(bytes);
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(1)} ${units[u]}`;
}

const clock = (d: Date) =>
  [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");

/**
 * A block's fee total (mojo string) in XCH, e.g. "0.000052 XCH FEES", with up
 * to `maxFrac` decimals (truncated, never rounded up). Pure.
 */
export function feesText(fees: string, maxFrac = 6): string {
  return `${clampFrac(mojosToXch(fees), maxFrac)} XCH FEES`;
}

/**
 * Row-0 text for a block: height, spend count and fees in XCH. Sheds fee
 * decimals until the line fits the board, so a big fee never pushes the unit
 * off the edge. Pure.
 */
export function blockLabel(height: number, spendCount: number, fees: string): string {
  const head = `BLOCK ${height}   ${spendCount} SPENDS   `;
  let text = head + feesText(fees);
  for (let frac = 5; frac >= 0 && text.length > BOARD_COLS; frac--) {
    text = head + feesText(fees, frac);
  }
  return text;
}

/** Elapsed seconds as m:ss (h:mm:ss past an hour); negatives clamp to 0. Pure. */
export function agoText(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const ss = String(s % 60).padStart(2, "0");
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}:${ss}`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${ss}`;
}

/** Row-0 text for the header's block-detail variant. Pure. */
export function detailBlockLabel(
  height: number,
  status: DetailStatus,
  spendCount: number,
  fees: string
): string {
  switch (status) {
    case "loaded":
      return blockLabel(height, spendCount, fees);
    case "empty":
      return `BLOCK ${height}   NO SPENDS THIS BLOCK`;
    case "loading":
      return `BLOCK ${height}   LOADING...`;
    case "error":
      return `BLOCK ${height}   COULD NOT LOAD`;
  }
}

export type HeaderMode = "live" | "history" | "detail";

/**
 * Row-2 (clock + status) text. Live mode also shows how long ago the newest
 * block landed when `sinceBlock` (seconds) is known. `compact` is the short
 * form used while the price field holds row 2's right end: it fits in
 * `BOARD_COLS - PRICE_COLS`. Pure.
 */
export function statusRowText(
  mode: HeaderMode,
  clockText: string,
  sinceBlock: number | null = null,
  compact = false
): string {
  if (mode === "detail") return `${clockText}   ★ BLOCK DETAIL`;
  if (mode === "history")
    return compact ? `${clockText}   ★ HISTORY` : `${clockText}   ★ HISTORY · SCROLL UP FOR LIVE`;
  if (sinceBlock === null) return `${clockText}   LIVE`;
  return compact
    ? `${clockText}   LIVE · ${agoText(sinceBlock)} AGO`
    : `${clockText}   LIVE   LAST BLOCK ${agoText(sinceBlock)} AGO`;
}

/** Header rows on the wide board, and on the narrow (portrait) one. */
export const HEADER_ROWS = 3;
export const NARROW_HEADER_ROWS = 7;

/**
 * The narrow board's clock + status line, in NARROW_COLS: the longest form
 * that fits, so a long wait sheds words rather than truncating a number. Pure.
 */
export function narrowStatusText(
  mode: HeaderMode,
  clockText: string,
  sinceBlock: number | null = null
): string {
  if (mode === "detail") return `${clockText} ★ BLOCK DETAIL`;
  if (mode === "history") return `${clockText} ★ HISTORY`;
  if (sinceBlock === null) return `${clockText} LIVE`;
  const ago = agoText(sinceBlock);
  const forms = [
    `${clockText} LIVE · ${ago} AGO`,
    `${clockText} LIVE ${ago} AGO`,
    `${clockText} LIVE ${ago}`,
  ];
  return forms.find((f) => f.length <= NARROW_COLS) ?? `${clockText} LIVE`;
}

/**
 * The board's winners field, ASCII for the flaps: `BY E25E6B` (the winning
 * farm), `SOLO 9FBDE1`, or a count for several blocks (`3 WON 1 SOLO`). Empty
 * when the winners aren't known. Pure.
 */
export function boardWinText(rewards: readonly BlockWin[] | undefined): string {
  if (!rewards?.length) return "";
  if (rewards.length === 1) {
    const w = rewards[0]!;
    return `${isSolo(w) ? "SOLO" : "BY"} ${farmId(w).toUpperCase()}`;
  }
  const solos = rewards.filter(isSolo).length;
  return `${rewards.length} WON${solos > 0 ? ` ${solos} SOLO` : ""}`;
}

/**
 * The narrow board's three block lines (height / spends or status / fees) —
 * the wide board's row 0, stacked. Pure.
 */
export function narrowBlockLines(
  height: number,
  status: DetailStatus,
  spendCount: number,
  fees: string,
  rewards?: readonly BlockWin[]
): [string, string, string] {
  const head = `BLOCK ${height}`;
  switch (status) {
    case "loaded": {
      let feeLine = feesText(fees);
      for (let frac = 5; frac >= 0 && feeLine.length > NARROW_COLS; frac--)
        feeLine = feesText(fees, frac);
      const spends = `${spendCount} ${spendCount === 1 ? "SPEND" : "SPENDS"}`;
      const won = boardWinText(rewards);
      // the winner rides the spends line when it fits; it never truncates
      const withWon = `${spends}  ${won}`;
      return [head, won && withWon.length <= NARROW_COLS ? withWon : spends, feeLine];
    }
    case "empty":
      return [head, "NO SPENDS THIS BLOCK", ""];
    case "loading":
      return [head, "LOADING...", ""];
    case "error":
      return [head, "COULD NOT LOAD", ""];
  }
}

export class Header {
  private readonly grid: FlapGrid;
  private readonly narrow: boolean;
  private readonly cols: number;
  private clockText = "00:00:00";
  private mode: HeaderMode = "live";
  private priceText = "";
  private hasGauge = false;
  private blockTime: number | null = null; // unix seconds of the newest live block
  private now: number | null = null; // unix seconds at the last tick

  constructor(
    scene: THREE.Scene,
    atlas: THREE.CanvasTexture,
    opts: {
      originY?: number;
      light?: { center: THREE.Vector2; half: THREE.Vector2 };
      /** the portrait board: NARROW_COLS wide, the same fields over more rows */
      narrow?: boolean;
    } = {}
  ) {
    this.narrow = opts.narrow ?? false;
    this.cols = this.narrow ? NARROW_COLS : BOARD_COLS;
    // rows sitting above the ledger; the ledger sets its own originY below this.
    this.grid = new FlapGrid(
      scene,
      atlas,
      this.narrow ? NARROW_HEADER_ROWS : HEADER_ROWS,
      this.cols,
      {
        originY: opts.originY ?? 7,
        light: opts.light,
      }
    );
    this.grid.setRow(0, padR("THE BIG BOARD", this.cols), true);
  }

  /** Narrow rows 0–2: the block's height, spends (or status) and fees. */
  private setNarrowBlock(lines: [string, string, string]): void {
    lines.forEach((line, r) => this.grid.setRow(r, padR(line, this.cols)));
  }

  /** Shows a live block; `timestamp` (unix seconds) drives LAST BLOCK … AGO. */
  setBlock(
    height: number,
    spendCount: number,
    fees: string,
    timestamp?: number,
    rewards?: readonly BlockWin[]
  ): void {
    if (this.narrow)
      this.setNarrowBlock(narrowBlockLines(height, "loaded", spendCount, fees, rewards));
    else this.grid.setRow(0, padR(blockLabel(height, spendCount, fees), BOARD_COLS));
    if (timestamp !== undefined && timestamp !== this.blockTime) {
      this.blockTime = timestamp;
      this.renderStatusRow();
    }
  }

  /** The middle of the mempool gauge; false until there is one. */
  locateGauge(out: THREE.Vector3): boolean {
    this.grid.cellAt(this.narrow ? 3 : 1, 15, out);
    return this.hasGauge;
  }

  setAmbient(mempoolSize: number, netspace: string): void {
    this.hasGauge = true;
    if (this.narrow) {
      this.grid.setRow(3, padR(`MEMPOOL [${mempoolGauge(mempoolSize, 12)}]`, this.cols));
      this.grid.setRow(4, padR(`NETSPACE ${netspaceText(netspace)}`, this.cols));
      return;
    }
    this.grid.setRow(
      1,
      padR(
        `MEMPOOL [${mempoolGauge(mempoolSize, 12)}]   NETSPACE ${netspaceText(netspace)}`,
        BOARD_COLS
      )
    );
  }

  /** Switches the header into block-detail mode and shows that block's own stats. */
  setDetail(
    height: number,
    status: DetailStatus,
    spendCount: number,
    fees: string,
    rewards?: readonly BlockWin[]
  ): void {
    if (this.narrow)
      this.setNarrowBlock(narrowBlockLines(height, status, spendCount, fees, rewards));
    else this.grid.setRow(0, padR(detailBlockLabel(height, status, spendCount, fees), BOARD_COLS));
    this.mode = "detail";
    this.renderStatusRow();
  }

  tick(date: Date): void {
    this.clockText = clock(date);
    this.now = date.getTime() / 1000;
    this.renderStatusRow();
  }

  /** LIVE when following the newest spends; a HISTORY marker when scrolled back. */
  setLive(live: boolean): void {
    const mode: HeaderMode = live ? "live" : "history";
    if (this.mode === mode) return;
    this.mode = mode;
    this.renderStatusRow();
  }

  /** A fresh quote riffles into the right end of the clock row. */
  setPrice(usd: number, change24h: number | null): void {
    this.priceText = priceFieldText(usd, change24h);
    // the narrow board gives the quote a row of its own
    if (this.narrow) this.grid.setRow(6, padR(this.priceText, this.cols));
    else this.renderStatusRow();
  }

  private renderStatusRow(): void {
    const since = this.blockTime === null || this.now === null ? null : this.now - this.blockTime;
    if (this.narrow) {
      this.grid.setRow(5, padR(narrowStatusText(this.mode, this.clockText, since), this.cols));
      return;
    }
    const compact = this.priceText !== "";
    const status = statusRowText(this.mode, this.clockText, since, compact);
    this.grid.setRow(
      2,
      compact
        ? padR(status, BOARD_COLS - PRICE_COLS) + padL(this.priceText, PRICE_COLS)
        : padR(status, BOARD_COLS)
    );
  }

  update(dt: number): void {
    this.grid.update(dt);
  }
}
