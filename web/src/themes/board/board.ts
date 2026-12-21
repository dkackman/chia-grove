// web/src/themes/board/board.ts
import * as THREE from "three";
import type { GroveFeed } from "../../net/feed.js";
import type { BlockEvent, BlockWin, GroveEvent, SproutEvent } from "@grove/shared";
import type { VisualizationHandle } from "../types.js";
import { createRenderLoop } from "../shared/render-loop.js";
import { BOARD, KIND_INK, blockMarkInk, inkTint } from "./palette.js";
import { buildGlyphAtlas } from "./glyphs.js";
import { FlapGrid } from "./flapgrid.js";
import { Header, HEADER_ROWS, NARROW_HEADER_ROWS } from "./header.js";
import {
  rowTextFor,
  shouldShowHeight,
  isBlockStart,
  cardMetaFor,
  cellHoverKey,
  patchMediaFilter,
  BOARD_COLS,
  HEIGHT_COLS,
  NARROW_COLS,
  blockRowText,
  isNarrowAspect,
  narrowRowText,
  sameViewRow,
  toViewRows,
  tradeShown,
  tradeSpan,
  viewRowAt,
} from "./rows.js";
import { isNftMint } from "./guide.js";
import { TRADE_INK } from "../shared/trades.js";
import type { DisplayRow, ViewRow } from "./rows.js";
import { fitDistance } from "./fit.js";
import { BlockDetail, type DetailStatus } from "./detail.js";
import { readBlockParam, writeBlockParam } from "./url-state.js";
import { noteBeat, noteFocus } from "../shared/test-hook.js";
import { locateFrom, type TagLocator } from "../shared/tags.js";
import { beatInputs, CameraBeat } from "../shared/camera-beat.js";
import { BoardNav, stepHeight } from "./block-nav.js";
import { Cabinet, cabinetLayout } from "./cabinet.js";
import { BlockLedger } from "./ledger.js";
import { FloodDetector } from "./flood.js";

const WIDE_LEDGER_ROWS = 20;
/** Ledger rows of the narrow (portrait) board: with its 7 header rows the
 *  cabinet is ~0.56 wide-to-tall, a phone's viewport under its browser chrome. */
const NARROW_LEDGER_ROWS = 34;
/** Gap between the header's last row and the ledger's first (holds the caption rail). */
const RAIL_GAP = 1.08;
const HISTORY_BLOCKS = 300; // blocks of display rows kept for scrolling back through
const SCROLL_PX_PER_ROW = 30; // wheel delta per row scrolled
const DRAG_THRESHOLD_PX = 8; // pointer travel before a press becomes a scroll-drag

const DETAIL_MESSAGES: Record<Exclude<DetailStatus, "loaded">, string> = {
  loading: "LOADING...",
  empty: "NO SPENDS THIS BLOCK",
  error: "COULD NOT LOAD BLOCK",
};

export function startBoard(canvas: HTMLCanvasElement, feed: GroveFeed): VisualizationHandle {
  const loop = createRenderLoop(canvas);
  let reducedMotion = loop.reducedMotion;
  loop.onReducedMotionChange((reduced) => (reducedMotion = reduced));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BOARD.backdrop);

  // Layout: a 3-row header (originY HEADER_ORIGIN_Y) above the ledger (originY
  // LEDGER_ORIGIN_Y), with a painted caption rail in the gap between them, all
  // inside the cabinet. Frame the camera on the cabinet itself so its bezel is
  // never clipped, and fit the whole board to the viewport on any aspect.
  //
  // An upright phone gets the narrow board instead: half the columns, more
  // rows, the header's fields stacked and each block introduced by a line of
  // its own (see rows.ts). The grids are built once, so the layout is chosen
  // here and a resize that crosses the threshold reloads (below).
  const narrow = isNarrowAspect(innerWidth / innerHeight);
  const COLS = narrow ? NARROW_COLS : BOARD_COLS;
  const LEDGER_ROWS = narrow ? NARROW_LEDGER_ROWS : WIDE_LEDGER_ROWS;
  const headerRows = narrow ? NARROW_HEADER_ROWS : HEADER_ROWS;
  const cell = 0.6;
  const LEDGER_ORIGIN_Y = 4.72;
  const HEADER_ORIGIN_Y = LEDGER_ORIGIN_Y + RAIL_GAP + (headerRows - 1) * cell;
  const VFOV = 40;
  const layout = cabinetLayout({
    cols: COLS,
    cell,
    face: 0.92,
    headerOriginY: HEADER_ORIGIN_Y,
    headerRows,
    ledgerOriginY: LEDGER_ORIGIN_Y,
    ledgerRows: LEDGER_ROWS,
  });
  const centerY = layout.centerY;
  const contentW = layout.outerW + 0.2;
  const contentH = layout.outerH + 0.2;

  const cabinet = new Cabinet(scene, layout, {
    cell,
    cols: COLS,
    // painted captions over the ledger's fields (see rowText / narrowRowText)
    items: narrow
      ? [
          { text: "TYPE", col: 0 },
          { text: "ASSET", col: 4 },
          { text: "AMOUNT", col: 13, span: 11, align: "right" },
        ]
      : [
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
  const ledger = new FlapGrid(scene, atlas, LEDGER_ROWS, COLS, {
    cell,
    originY: LEDGER_ORIGIN_Y,
    light,
  });
  const header = new Header(scene, atlas, { originY: HEADER_ORIGIN_Y, light, narrow });

  const navRoot = document.getElementById("board-nav") as HTMLDivElement;
  navRoot.hidden = false;
  const nav = new BoardNav(navRoot, {
    onFind: (height) => enterDetail(height),
    onPrev: () => stepDetail(-1),
    onNext: () => stepDetail(1),
    onReturnToLive: () => returnToLive(),
  });

  // live scrollback as per-block display rows (newest first), capped by blocks
  const history = new BlockLedger(HISTORY_BLOCKS);
  const flood = new FloodDetector();
  let displayRows: DisplayRow[] = [];
  // the ledger's lines: display rows 1:1 on the wide board, plus a line per
  // block on the narrow one. Scrolling, rendering and picking all index this.
  let viewRows: ViewRow[] = [];
  const setRows = (rows: DisplayRow[]): void => {
    displayRows = rows;
    viewRows = toViewRows(rows, narrow);
  };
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

  const maxOffset = () => Math.max(0, viewRows.length - LEDGER_ROWS);

  // the TYPE field sits one column past the height gutter (see rowText); the
  // narrow board has no gutter (see narrowRowText)
  const TYPE_COL = narrow ? 0 : HEIGHT_COLS + 1;
  const KIND_TINT = {
    xch: inkTint(KIND_INK.xch),
    cat: inkTint(KIND_INK.cat),
    nft: inkTint(KIND_INK.nft),
    did: inkTint(KIND_INK.did),
  };

  // who won each block, for its ▸ marker's ink: from live blocks and detail
  // fetches, kept for about as many blocks as the ledger holds
  const winsByHeight = new Map<number, BlockWin[]>();
  const noteWins = (height: number, rewards: BlockWin[] | undefined) => {
    if (!rewards?.length) return;
    winsByHeight.set(height, rewards);
    if (winsByHeight.size > 400) winsByHeight.delete(winsByHeight.keys().next().value!);
  };
  /** Ink (or plain) the `▸` at column `col` of ledger row `r` for block `height`. */
  const inkMark = (r: number, col: number, height: number | null) =>
    ledger.tintCells(
      r,
      col,
      col + 1,
      height === null ? null : blockMarkInk(winsByHeight.get(height))
    );
  const WIDE_MARK_COL = HEIGHT_COLS - 1;

  // a traded spend's TRADED word, inked coral (plain on every other line)
  const TRADE_TINT = inkTint(TRADE_INK);
  const [TRADE_FROM, TRADE_TO] = tradeSpan(narrow);
  const inkTrade = (r: number, row: DisplayRow | null) =>
    ledger.tintCells(r, TRADE_FROM, TRADE_TO, row && tradeShown(row, narrow) ? TRADE_TINT : null);

  /** The line drawn at ledger row `r` (the narrow board's top row is sticky). */
  const lineAt = (r: number) => viewRowAt(viewRows, scrollOffset, r, narrow);

  function renderLedger(instant: boolean): void {
    for (let r = 0; r < LEDGER_ROWS; r++) {
      if (detailMessage !== null) {
        ledger.setRow(r, r === 0 ? detailMessage : "", instant);
        ledger.tintCells(r, TYPE_COL, TYPE_COL + 3, null);
        inkTrade(r, null);
        if (!narrow) inkMark(r, WIDE_MARK_COL, null);
        continue;
      }
      const view = lineAt(r);
      if (view?.type === "block") {
        ledger.setRow(r, blockRowText(view.height, view.spends), instant);
        ledger.tintCells(r, TYPE_COL, TYPE_COL + 3, null);
        inkTrade(r, null);
        // the narrow block line's ▸ follows its height (blockRowText)
        inkMark(r, String(view.height).length, view.height);
      } else if (view) {
        const row = view.row;
        inkTrade(r, row);
        if (narrow) {
          ledger.setRow(r, narrowRowText(row), instant);
          ledger.tintCells(r, TYPE_COL, TYPE_COL + 3, KIND_TINT[row.kind]);
          inkMark(r, String(row.height).length, null);
        } else {
          const prev = displayRows[view.index - 1];
          const showHeight = shouldShowHeight(prev, row, r === 0);
          const blockStart = isBlockStart(prev, row);
          ledger.setRow(r, rowTextFor(row, { showHeight, blockStart }), instant);
          ledger.tintCells(r, TYPE_COL, TYPE_COL + 3, KIND_TINT[row.kind]);
          inkMark(r, WIDE_MARK_COL, blockStart ? row.height : null);
        }
      } else {
        ledger.clearRow(r);
        ledger.tintCells(r, TYPE_COL, TYPE_COL + 3, null);
        inkTrade(r, null);
        if (!narrow) inkMark(r, WIDE_MARK_COL, null);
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
        setRows(state.rows);
      }
      scrollOffset = 0;
      lastRenderedOffset = -1;
      noteWins(state.height, state.rewards);
      header.setDetail(state.height, state.status, state.spendCount, state.fees, state.rewards);
      nav.setMode("detail");
      nav.setAtTip(lastLiveBlock !== null && state.height >= lastLiveBlock.height);
      cabinet.setLamp("detail");
      detailDirty = true;
    }
  );

  function enterDetail(height: number, pushUrl = true): void {
    if (pushUrl) writeBlockParam(height);
    void detail.load(height);
  }

  function stepDetail(delta: number): void {
    // never step past the chain tip — there's no block there to load yet
    const height = stepHeight(detail.currentHeight, delta, lastLiveBlock?.height ?? null);
    if (height !== detail.currentHeight) enterDetail(height);
  }

  function returnToLive(pushUrl = true): void {
    detail.cancel(); // a fetch still in flight must not drag the board back into detail
    mode = "live";
    detailMessage = null;
    scrollOffset = 0;
    lastRenderedOffset = -1;
    ledgerDirty = true;
    if (lastLiveBlock) {
      header.setBlock(
        lastLiveBlock.height,
        lastLiveBlock.spendCount,
        lastLiveBlock.fees,
        lastLiveBlock.timestamp,
        lastLiveBlock.rewards
      );
    }
    header.setLive(true);
    cabinet.setLamp("live");
    nav.setMode("live");
    if (pushUrl) writeBlockParam(null);
  }

  feed.onEvent((event) => {
    switch (event.type) {
      case "sprout":
        history.add(event);
        ledgerDirty = true;
        sproutsSinceFrame++;
        break;
      case "block":
        lastLiveBlock = event;
        noteWins(event.height, event.rewards);
        if (mode === "live")
          header.setBlock(
            event.height,
            event.spendCount,
            event.fees,
            event.timestamp,
            event.rewards
          );
        else nav.setAtTip(detail.currentHeight >= event.height);
        break;
      case "ambient":
        header.setAmbient(event.mempoolSize, event.netspace);
        break;
      case "price":
        header.setPrice(event.usd, event.change24h);
        break;
      case "reorg":
        if (history.reorg(event.forkHeight)) ledgerDirty = true;
        break;
      case "content-flag": {
        patchMediaFilter(history.sprouts(), event.launcherId, event.mediaFilter);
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

  let lastClock = 0;

  // a moment's camera beat (scene time kept for playMoment)
  const beat = new CameraBeat();
  beatInputs(canvas, beat);
  let lastFrameT = 0;

  function update(dt: number, t: number): void {
    lastFrameT = t;
    noteFocus(mode === "detail" ? detail.currentHeight : null);
    // fed every frame so the detector sees the quiet frames between blocks too
    const flooded = flood.observe(sproutsSinceFrame);
    if (mode === "live") {
      if (scrollOffset > maxOffset()) scrollOffset = maxOffset(); // a reorg may have shrunk history
      const scrolled = scrollOffset !== lastRenderedOffset;
      if (ledgerDirty || scrolled) {
        const wasIdle = ledger.idle();
        if (ledgerDirty) {
          const prevLen = viewRows.length;
          const anchor = scrollOffset > 0 ? viewRows[scrollOffset] : undefined;
          setRows(history.rows());
          // keep the same row in view when scrolled back (rows are stable
          // objects; fall back to the length delta if the anchor was evicted)
          if (anchor) {
            const at = viewRows.findIndex((v) => sameViewRow(v, anchor));
            const next = at >= 0 ? at : scrollOffset + viewRows.length - prevLen;
            scrollOffset = Math.max(0, Math.min(next, maxOffset()));
          }
          ledgerDirty = false;
        }
        // Scrubbing through history snaps instantly; a settled board always
        // riffles a fresh block no matter how many spends it carries. Only snap
        // when we're already mid-riffle and being flooded for many frames on
        // end (the connect-snapshot replay) so the board can catch up instead
        // of churning forever — a big live block still riffles.
        const flooding = !wasIdle && flooded;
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
    // a moment's beat pushes in on the newest rows, only while following live
    if (mode !== "live" || scrollOffset !== 0) beat.cancel();
    const beatW = beat.update(t, true);
    noteBeat(beat.kind);
    const lookY = centerY + (LEDGER_ORIGIN_Y - centerY) * 0.35 * beatW;
    camera.position.y = lookY;
    camera.position.z += (baseZ * (1 - 0.08 * beatW) - camera.position.z) * Math.min(dt * 2, 1);
    camera.lookAt(0, lookY, 0);
    cabinet.update(t, camera.position.x, reducedMotion);
  }
  let relayout: ReturnType<typeof setTimeout> | undefined;
  loop.onResize(() => {
    baseZ = fitDistance(contentW, contentH, VFOV, camera.aspect);
    // Turning the phone (or dragging a window across the threshold) wants the
    // other board. Its grids, header and cabinet are sized at construction, so
    // reload into it once the resize settles — the snapshot replay refills the
    // ledger and ?block= keeps an open block detail, as on a theme switch.
    clearTimeout(relayout);
    relayout = setTimeout(() => {
      if (isNarrowAspect(innerWidth / innerHeight) !== narrow) location.reload();
    }, 400);
  });
  loop.start({ camera, scene, update });

  /** Scrolls by `px` (positive = toward older rows) at `pxPerRow`. */
  function scrollByPx(px: number, pxPerRow: number): void {
    const max = maxOffset();
    if (max === 0) return;
    scrollAccum += px;
    const step = Math.trunc(scrollAccum / pxPerRow);
    if (step !== 0) {
      scrollAccum -= step * pxPerRow;
      scrollOffset = Math.max(0, Math.min(max, scrollOffset + step));
    }
  }

  // wheel / trackpad scrolls vertically through history (live) or through a
  // busy block's spend list (detail); scrolling down reveals older rows
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (maxOffset() === 0) return;
      scrollByPx(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, SCROLL_PX_PER_ROW);
      e.preventDefault();
    },
    { passive: false }
  );

  // Vertical pointer drag (touch, or a mouse) scrolls the same way, grabbing the
  // rows: pull up to reveal older ones. A press that travels less than the
  // threshold stays a tap, so picking a row still works; a real drag swallows
  // the click the browser fires on release (see isDragging).
  let dragPointer: number | null = null;
  let dragStartY = 0;
  let dragLastY = 0;
  let dragging = false;
  let suppressClick = false;
  // one ledger row's on-screen height, so the rows track the finger 1:1
  const rowPx = () =>
    (cell / (2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(VFOV) / 2))) *
    canvas.clientHeight;

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragPointer = e.pointerId;
    dragStartY = dragLastY = e.clientY;
    dragging = false;
    suppressClick = false;
    scrollAccum = 0;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== dragPointer || !(e.buttons & 1)) return;
    if (!dragging) {
      if (Math.abs(e.clientY - dragStartY) <= DRAG_THRESHOLD_PX) return;
      dragging = true;
      canvas.setPointerCapture?.(e.pointerId);
    }
    scrollByPx(dragLastY - e.clientY, Math.max(4, rowPx()));
    dragLastY = e.clientY;
  });
  const endDrag = (e: PointerEvent) => {
    if (e.pointerId !== dragPointer) return;
    dragPointer = null;
    if (dragging) {
      dragging = false;
      // the click (if any) fires right after pointerup in the same task
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
    }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  addEventListener("popstate", () => {
    const height = readBlockParam(location.search);
    if (height !== null) enterDetail(height, false);
    else returnToLive(false);
  });

  const initialHeight = readBlockParam(location.search);
  if (initialHeight !== null) enterDetail(initialHeight, false);

  /** Column `col` of the first line from `from` down whose spend `match`es. */
  const lineTag =
    (from: number, col: number, match: (row: DisplayRow) => boolean): TagLocator =>
    (out) => {
      if (detailMessage !== null) return false;
      for (let r = from; r < LEDGER_ROWS; r++) {
        const view = lineAt(r);
        if (view?.type !== "spend" || !match(view.row)) continue;
        ledger.cellAt(r, col, out);
        return true;
      }
      return false;
    };
  const locateTag = locateFrom({
    row: lineTag(1, narrow ? 21 : 34, () => true),
    kind: lineTag(4, TYPE_COL + 1, () => true),
    mempool: (out) => header.locateGauge(out),
    mint: lineTag(0, narrow ? 20 : TRADE_FROM + 1, isNftMint),
    trade: lineTag(0, TRADE_FROM + 2, (row) => tradeShown(row, narrow)),
  });

  return {
    camera,
    locateTag,
    onFrame: loop.onFrame,
    playMoment(moment) {
      if (reducedMotion || mode !== "live" || scrollOffset !== 0) return false;
      return beat.request(moment.kind, moment.height, lastFrameT);
    },
    pickables: () => [ledger.mesh],
    metaFor: (object, instanceId) => {
      if (object !== ledger.mesh || instanceId === undefined) return null;
      if (detailMessage !== null) return null; // loading/error: the rows behind the message are stale
      const view = lineAt(ledger.rowOf(instanceId));
      if (view?.type !== "spend") return null; // a block line: see pickHeight
      if (!narrow && instanceId % BOARD_COLS < HEIGHT_COLS) return null; // height gutter, likewise
      return cardMetaFor(view.row);
    },
    pickHeight: (object, instanceId) => {
      if (object !== ledger.mesh || instanceId === undefined) return null;
      if (detailMessage !== null) return null;
      const view = lineAt(ledger.rowOf(instanceId));
      if (!view) return null;
      // narrow: the whole block line opens its block; wide: a row's height gutter
      if (narrow) return view.type === "block" ? view.height : null;
      if (instanceId % BOARD_COLS >= HEIGHT_COLS) return null;
      return view.type === "spend" ? view.row.height : null;
    },
    selectHeight: (height) => enterDetail(height),
    focusHeight: (height) => {
      enterDetail(height);
      return true;
    },
    readsHeightLink: true,
    isDragging: () => dragging || suppressClick,
    setHovered: (object, instanceId) =>
      ledger.highlightRow(
        object === ledger.mesh && instanceId !== undefined ? ledger.rowOf(instanceId) : null
      ),
    // Collapse a row's ~40 cells to one hover identity so the picker doesn't
    // rebuild the detail card (and reload its thumbnail) as the pointer sweeps
    // across a single row's columns.
    hoverKey: (object, instanceId) => {
      if (object !== ledger.mesh || instanceId === undefined) return "";
      const line = scrollOffset + ledger.rowOf(instanceId);
      if (!narrow) return cellHoverKey(instanceId, line);
      return `${line}:${lineAt(ledger.rowOf(instanceId))?.type === "block" ? "h" : "c"}`;
    },
  };
}
