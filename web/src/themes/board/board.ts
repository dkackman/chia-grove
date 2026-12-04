// web/src/themes/board/board.ts
import * as THREE from "three";
import type { GroveFeed } from "../../net/feed.js";
import type { BlockEvent, GroveEvent, SproutEvent } from "@grove/shared";
import type { VisualizationHandle } from "../types.js";
import { createFrameLimiter } from "../shared/frame-limiter.js";
import { BOARD } from "./palette.js";
import { buildGlyphAtlas } from "./glyphs.js";
import { FlapGrid } from "./flapgrid.js";
import { Header } from "./header.js";
import {
  rowTextFor,
  shouldShowHeight,
  cardMetaFor,
  cellHoverKey,
  toDisplayRows,
  patchMediaFilter,
  BOARD_COLS,
  HEIGHT_COLS,
} from "./rows.js";
import type { DisplayRow } from "./rows.js";
import { fitDistance } from "./fit.js";
import { BlockDetail, type DetailStatus } from "./detail.js";
import { readBlockParam, writeBlockParam } from "./url-state.js";
import { BoardNav } from "./block-nav.js";
import { Cabinet, cabinetLayout } from "./cabinet.js";

const LEDGER_ROWS = 20;
const HISTORY = 500; // spends kept in memory for scrolling back through
// Sprouts/frame above which an already-busy board snaps instead of riffling.
// Tuned under the feed's 120/frame drain budget so only the sustained
// connect-snapshot backlog snaps; a normal live block (even one overlapping a
// still-settling riffle) stays under this and riffles. A settled board always
// riffles regardless — this only gates the `!wasIdle` case.
const FAST_FORWARD = 48;
const SCROLL_PX_PER_ROW = 30; // wheel delta per row scrolled

const DETAIL_MESSAGES: Record<Exclude<DetailStatus, "loaded">, string> = {
  loading: "LOADING...",
  empty: "NO SPENDS THIS BLOCK",
  error: "COULD NOT LOAD BLOCK",
};

export function startBoard(canvas: HTMLCanvasElement, feed: GroveFeed): VisualizationHandle {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setSize(innerWidth, innerHeight);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BOARD.backdrop);

  // Layout: a 3-row header (originY HEADER_ORIGIN_Y) above the ledger (originY
  // LEDGER_ORIGIN_Y), with a painted caption rail in the gap between them, all
  // inside the cabinet. Frame the camera on the cabinet itself so its bezel is
  // never clipped, and fit the whole board to the viewport on any aspect.
  const cell = 0.6;
  const HEADER_ORIGIN_Y = 7;
  const LEDGER_ORIGIN_Y = 4.72;
  const VFOV = 40;
  const layout = cabinetLayout({
    cols: BOARD_COLS,
    cell,
    face: 0.92,
    headerOriginY: HEADER_ORIGIN_Y,
    headerRows: 3,
    ledgerOriginY: LEDGER_ORIGIN_Y,
    ledgerRows: LEDGER_ROWS,
  });
  const centerY = layout.centerY;
  const contentW = layout.outerW + 0.2;
  const contentH = layout.outerH + 0.2;

  const cabinet = new Cabinet(scene, layout, {
    cell,
    cols: BOARD_COLS,
    // painted captions over the ledger's fields (see rowText's column layout)
    items: [
      { text: "BLOCK", col: 0 },
      { text: "TYPE", col: 9 },
      { text: "ASSET", col: 13 },
      { text: "AMOUNT", col: 26, span: 11, align: "right" },
      { text: "STATUS", col: 38 },
    ],
  });
  const light = {
    center: new THREE.Vector2(layout.centerX, layout.centerY),
    half: new THREE.Vector2(layout.winHalfW, layout.winHalfH),
  };

  const camera = new THREE.PerspectiveCamera(VFOV, innerWidth / innerHeight, 0.1, 1000);
  let baseZ = fitDistance(contentW, contentH, VFOV, innerWidth / innerHeight);
  camera.position.set(0, centerY, baseZ);
  camera.lookAt(0, centerY, 0);

  const atlas = buildGlyphAtlas();
  const ledger = new FlapGrid(scene, atlas, LEDGER_ROWS, BOARD_COLS, {
    cell,
    originY: LEDGER_ORIGIN_Y,
    light,
  });
  const header = new Header(scene, atlas, { originY: HEADER_ORIGIN_Y, light });

  const navRoot = document.getElementById("board-nav") as HTMLDivElement;
  navRoot.hidden = false;
  const nav = new BoardNav(navRoot, {
    onFind: (height) => enterDetail(height),
    onPrev: () => stepDetail(-1),
    onNext: () => stepDetail(1),
    onReturnToLive: () => returnToLive(),
  });

  const events: SproutEvent[] = []; // newest first, capped at HISTORY
  const seen = new Set<string>(); // coinIds currently in `events`
  let displayRows: DisplayRow[] = [];
  let ledgerDirty = false;
  let sproutsSinceFrame = 0;
  let scrollOffset = 0; // rows scrolled back from the newest (0 = following live)
  let scrollAccum = 0; // sub-row wheel remainder
  let lastRenderedOffset = -1;

  // --- block-detail mode -------------------------------------------------
  let mode: "live" | "detail" = "live";
  let detailMessage: string | null = null; // non-null replaces the ledger with a status line
  let detailDirty = false;
  let lastLiveBlock: BlockEvent | null = null; // so returning to live doesn't wait for the next block

  const maxOffset = () => Math.max(0, displayRows.length - LEDGER_ROWS);

  function renderLedger(instant: boolean): void {
    for (let r = 0; r < LEDGER_ROWS; r++) {
      if (detailMessage !== null) {
        ledger.setRow(r, r === 0 ? detailMessage : "", instant);
        continue;
      }
      const i = r + scrollOffset;
      const row = displayRows[i];
      if (row) {
        const showHeight = shouldShowHeight(displayRows[i - 1], row, r === 0);
        ledger.setRow(r, rowTextFor(row, { showHeight }), instant);
      } else {
        ledger.clearRow(r);
      }
    }
  }

  const detail = new BlockDetail(
    (height) =>
      fetch(`/block/${height}`).then((res) => {
        if (!res.ok) throw new Error(`block fetch failed: ${res.status}`);
        return res.json() as Promise<{ events: GroveEvent[] }>;
      }),
    (state) => {
      mode = "detail";
      detailMessage = state.status === "loaded" ? null : DETAIL_MESSAGES[state.status];
      if (state.status === "loaded" || state.status === "empty") {
        displayRows = state.rows;
      }
      scrollOffset = 0;
      lastRenderedOffset = -1;
      header.setDetail(state.height, state.status, state.spendCount, state.fees);
      nav.setMode("detail");
      cabinet.setLamp("detail");
      detailDirty = true;
    }
  );

  function enterDetail(height: number, pushUrl = true): void {
    if (pushUrl) writeBlockParam(height);
    void detail.load(height);
  }

  function stepDetail(delta: number): void {
    enterDetail(Math.max(0, detail.currentHeight + delta));
  }

  function returnToLive(pushUrl = true): void {
    detail.cancel(); // a fetch still in flight must not drag the board back into detail
    mode = "live";
    detailMessage = null;
    scrollOffset = 0;
    lastRenderedOffset = -1;
    ledgerDirty = true;
    if (lastLiveBlock) {
      header.setBlock(lastLiveBlock.height, lastLiveBlock.spendCount, lastLiveBlock.fees);
    }
    header.setLive(true);
    cabinet.setLamp("live");
    nav.setMode("live");
    if (pushUrl) writeBlockParam(null);
  }

  feed.onEvent((event) => {
    switch (event.type) {
      case "sprout":
        // a reconnect snapshot replays spends the board already holds; taking
        // them again would double every aggregate row and repeat NFT/DID rows
        if (seen.has(event.coinId)) break;
        seen.add(event.coinId);
        events.unshift(event);
        if (events.length > HISTORY) seen.delete(events.pop()!.coinId);
        ledgerDirty = true;
        sproutsSinceFrame++;
        break;
      case "block":
        lastLiveBlock = event;
        if (mode === "live") header.setBlock(event.height, event.spendCount, event.fees);
        break;
      case "ambient":
        header.setAmbient(event.mempoolSize, event.netspace);
        break;
      case "price":
        header.setPrice(event.usd, event.change24h);
        break;
      case "reorg": {
        const before = events.length;
        for (let i = events.length - 1; i >= 0; i--) {
          if (events[i].height >= event.forkHeight) seen.delete(events.splice(i, 1)[0].coinId);
        }
        if (events.length !== before) ledgerDirty = true;
        break;
      }
      case "content-flag": {
        patchMediaFilter(events, event.launcherId, event.mediaFilter);
        if (mode === "detail") {
          patchMediaFilter(
            displayRows.filter((r): r is SproutEvent => r.type === "sprout"),
            event.launcherId,
            event.mediaFilter
          );
        }
        break;
      }
    }
  });

  const frameCallbacks: Array<() => void> = [];
  const timer = new THREE.Timer();
  const limiter = createFrameLimiter();
  let lastClock = 0;

  function frame(): void {
    requestAnimationFrame(frame);
    if (!limiter.shouldRender(performance.now())) return;
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.1);
    const t = timer.getElapsed();

    if (mode === "live") {
      if (scrollOffset > maxOffset()) scrollOffset = maxOffset(); // a reorg may have shrunk history
      const scrolled = scrollOffset !== lastRenderedOffset;
      if (ledgerDirty || scrolled) {
        const wasIdle = ledger.idle();
        if (ledgerDirty) {
          const prevLen = displayRows.length;
          displayRows = toDisplayRows(events);
          // keep the same block in view when scrolled back
          if (scrollOffset > 0) {
            scrollOffset = Math.min(scrollOffset + displayRows.length - prevLen, maxOffset());
          }
          ledgerDirty = false;
        }
        // Scrubbing through history snaps instantly; a settled board always
        // riffles a fresh block no matter how many spends it carries. Only snap
        // when we're already mid-riffle and being flooded (e.g. the startup
        // snapshot replay) so the board can catch up instead of churning forever.
        const flooding = !wasIdle && sproutsSinceFrame > FAST_FORWARD;
        renderLedger(scrolled || reducedMotion || flooding);
        lastRenderedOffset = scrollOffset;
        header.setLive(scrollOffset === 0);
        cabinet.setLamp(scrollOffset === 0 ? "live" : "history");
      }
    } else if (detailDirty) {
      // block navigation and the live↔detail switch always riffle, like any
      // other board update — only reduced-motion forces an instant cut
      renderLedger(reducedMotion);
      lastRenderedOffset = scrollOffset;
      detailDirty = false;
    } else if (scrollOffset !== lastRenderedOffset) {
      // scrolling within a busy block's rows snaps instantly, matching the
      // live ledger's own history-scrub behavior
      renderLedger(true);
      lastRenderedOffset = scrollOffset;
    }
    sproutsSinceFrame = 0;

    if (t - lastClock > 1) {
      header.tick(new Date());
      lastClock = t;
    }

    ledger.update(dt);
    header.update(dt);

    // gentle idle parallax sway; hold the framing distance (eased so a resize
    // settles smoothly rather than jumping)
    const sway = reducedMotion ? 0 : Math.sin(t * 0.4) * 0.25;
    camera.position.x += (sway - camera.position.x) * Math.min(dt, 1);
    camera.position.z += (baseZ - camera.position.z) * Math.min(dt * 2, 1);
    camera.lookAt(0, centerY, 0);
    cabinet.update(t, camera.position.x, reducedMotion);

    for (const fn of frameCallbacks) fn();
    renderer.render(scene, camera);
  }
  frame();

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    baseZ = fitDistance(contentW, contentH, VFOV, camera.aspect);
  });

  // wheel / trackpad scrolls vertically through history (live) or through a
  // busy block's spend list (detail); scrolling down reveals older rows
  canvas.addEventListener(
    "wheel",
    (e) => {
      const max = maxOffset();
      if (max === 0) return;
      scrollAccum += e.deltaY;
      const step = Math.trunc(scrollAccum / SCROLL_PX_PER_ROW);
      if (step !== 0) {
        scrollAccum -= step * SCROLL_PX_PER_ROW;
        scrollOffset = Math.max(0, Math.min(max, scrollOffset + step));
      }
      e.preventDefault();
    },
    { passive: false }
  );

  addEventListener("popstate", () => {
    const height = readBlockParam(location.search);
    if (height !== null) enterDetail(height, false);
    else returnToLive(false);
  });

  const initialHeight = readBlockParam(location.search);
  if (initialHeight !== null) enterDetail(initialHeight, false);

  return {
    camera,
    onFrame: (fn) => frameCallbacks.push(fn),
    pickables: () => [ledger.mesh],
    metaFor: (object, instanceId) => {
      if (object !== ledger.mesh || instanceId === undefined) return null;
      if (detailMessage !== null) return null; // loading/error: the rows behind the message are stale
      if (instanceId % BOARD_COLS < HEIGHT_COLS) return null; // height gutter: see pickHeight
      const row = displayRows[scrollOffset + ledger.rowOf(instanceId)];
      return row ? cardMetaFor(row) : null;
    },
    pickHeight: (object, instanceId) => {
      if (object !== ledger.mesh || instanceId === undefined) return null;
      if (detailMessage !== null) return null;
      if (instanceId % BOARD_COLS >= HEIGHT_COLS) return null;
      const row = displayRows[scrollOffset + ledger.rowOf(instanceId)];
      return row ? row.height : null;
    },
    selectHeight: (height) => enterDetail(height),
    setHovered: (object, instanceId) =>
      ledger.highlightRow(
        object === ledger.mesh && instanceId !== undefined ? ledger.rowOf(instanceId) : null
      ),
    // Collapse a row's ~40 cells to one hover identity so the picker doesn't
    // rebuild the detail card (and reload its thumbnail) as the pointer sweeps
    // across a single row's columns.
    hoverKey: (object, instanceId) =>
      object === ledger.mesh && instanceId !== undefined
        ? cellHoverKey(instanceId, scrollOffset + ledger.rowOf(instanceId))
        : "",
  };
}
