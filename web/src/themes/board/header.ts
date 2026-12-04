import * as THREE from "three";
import { FlapGrid } from "./flapgrid.js";
import { BOARD_COLS } from "./rows.js";
import type { DetailStatus } from "./detail.js";
import { mojosToXch } from "../../ui/format.js";
import { formatUsd, trendOf } from "../../ui/price.js";

const padR = (s: string, n: number) => s.slice(0, n).padEnd(n);
const padL = (s: string, n: number) => s.slice(0, n).padStart(n);

/** Right-hand columns of row 2 reserved for the XCH/USD quote. */
export const PRICE_COLS = 18;

/** Fee mojos as a short XCH figure ("0.0005"), so big fees don't overflow row 0. Pure. */
export function feesText(fees: string): string {
  const [whole, frac = ""] = mojosToXch(fees).split(".");
  const short = frac.slice(0, 5).replace(/0+$/, "");
  return short ? `${whole}.${short}` : whole;
}

/** "XCH $0.86 ▼2.4%" — the board's price field. Pure. */
export function priceFieldText(usd: number, change24h: number | null): string {
  const trend = trendOf(change24h);
  const change =
    change24h === null || trend === "flat"
      ? ""
      : ` ${trend === "up" ? "▲" : "▼"}${Math.abs(change24h).toFixed(1)}%`;
  return `XCH ${formatUsd(usd)}${change}`;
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

/** Row-0 text for the header's block-detail variant. Pure. */
export function detailBlockLabel(
  height: number,
  status: DetailStatus,
  spendCount: number,
  fees: string
): string {
  switch (status) {
    case "loaded":
      return `BLOCK ${height}   ${spendCount} SPENDS   FEES ${feesText(fees)} XCH`;
    case "empty":
      return `BLOCK ${height}   NO SPENDS THIS BLOCK`;
    case "loading":
      return `BLOCK ${height}   LOADING...`;
    case "error":
      return `BLOCK ${height}   COULD NOT LOAD`;
  }
}

export type HeaderMode = "live" | "history" | "detail";

/** Row-2 (clock + status) text. Pure. */
export function statusRowText(mode: HeaderMode, clockText: string): string {
  const status =
    mode === "detail"
      ? "★ BLOCK DETAIL"
      : mode === "history"
        ? "★ HISTORY" // the amber lamp + nav carry the way back; row 2's right end holds the price
        : "LIVE";
  return `${clockText}   ${status}`;
}

export class Header {
  private readonly grid: FlapGrid;
  private clockText = "00:00:00";
  private mode: HeaderMode = "live";
  private priceText = "";

  constructor(
    scene: THREE.Scene,
    atlas: THREE.CanvasTexture,
    opts: { originY?: number; light?: { center: THREE.Vector2; half: THREE.Vector2 } } = {}
  ) {
    // 3 rows sitting above the ledger; the ledger sets its own originY below this.
    this.grid = new FlapGrid(scene, atlas, 3, BOARD_COLS, {
      originY: opts.originY ?? 7,
      light: opts.light,
    });
    this.grid.setRow(0, padR("THE BIG BOARD", BOARD_COLS), true);
  }

  setBlock(height: number, spendCount: number, fees: string): void {
    this.grid.setRow(
      0,
      padR(`BLOCK ${height}   ${spendCount} SPENDS   FEES ${feesText(fees)} XCH`, BOARD_COLS)
    );
  }

  setAmbient(mempoolSize: number, netspace: string): void {
    this.grid.setRow(
      1,
      padR(
        `MEMPOOL [${mempoolGauge(mempoolSize, 12)}]   NETSPACE ${netspaceText(netspace)}`,
        BOARD_COLS
      )
    );
  }

  /** Switches the header into block-detail mode and shows that block's own stats. */
  setDetail(height: number, status: DetailStatus, spendCount: number, fees: string): void {
    this.grid.setRow(0, padR(detailBlockLabel(height, status, spendCount, fees), BOARD_COLS));
    this.mode = "detail";
    this.renderStatusRow();
  }

  tick(date: Date): void {
    this.clockText = clock(date);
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
    this.renderStatusRow();
  }

  private renderStatusRow(): void {
    const status = statusRowText(this.mode, this.clockText);
    this.grid.setRow(
      2,
      this.priceText
        ? padR(status, BOARD_COLS - PRICE_COLS) + padL(this.priceText, PRICE_COLS)
        : padR(status, BOARD_COLS)
    );
  }

  update(dt: number): void {
    this.grid.update(dt);
  }
}
