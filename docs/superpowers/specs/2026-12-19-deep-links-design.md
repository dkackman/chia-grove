# Deep links and sharing — design (Phase 2, step 1)

## Why

Someone watching the chain sees a moment worth pointing at: a big block, a
mint, a reorg. Today they can only send that link from two themes (timelord
uses `?height=`, the board `?block=`), and nothing helps them send it. This
step makes "this block, in this scene" a link from every theme, plus a share
button that sends the link with a picture of the scene.
(Roadmap: `2026-12-19-improvement-roadmap.md`, Phase 2.) Replay (step 3)
will reuse the same "go to a block" path.

## Goals

- `?height=N` works in all six themes: when block N arrives in the snapshot
  replay, the scene marks it.
- Any spend's detail card offers "link to block N", which puts `?height=N`
  in the address bar (replaceState) so it can be copied.
- A share control, in the legend panel and on its collapsed phone button,
  shares the current URL (theme + `height` if a block is marked) and a PNG of
  the canvas. It uses the Web Share API with the file where available
  (phones), and otherwise copies the link and downloads the PNG.
- A link to a block the scene no longer holds (older than its retained
  history) tells the viewer so, briefly, through the existing status line.

## Non-goals

- Links to a single spend (coin id). Blocks only.
- Fetching old blocks from the server. Only what the snapshot holds.
- Changing how timelord's or the board's existing block views behave.

## Anti-goals

- A marker that clutters the scene or stays forever. It fades after about 20
  seconds, or when the viewer interacts.
- Breaking existing links: `?block=` on the board keeps working.

## Approaches

1. **Mark the block in place (chosen).** Each theme gets an optional
   `focusHeight(height): boolean` on `VisualizationHandle`. Timelord and the
   board map it to what they already do (travel / detail view). Grove, farm,
   mine and gallery draw a temporary marker at the block's existing spot:
   the spiral cluster, the field row, the island cell, the wall piece. Gallery
   also pans to it (its wall is longer than the view); the other three
   already keep their whole layout in frame, so the camera stays put. It
   returns false if the block isn't held.
2. **Marker plus a camera fly-to in every theme.** Richer, but four new
   camera behaviours to build and keep from fighting the scenes' own camera
   motion. Not worth it while the layouts already fit the screen.
3. **Links only in timelord and the board, plus a share button.** Cheapest,
   but four themes still couldn't point at a block, which is most of the value.

## Design

- **Shared URL handling:** `web/src/ui/deep-link.ts` reads `?height=` (and
  `?block=` as an alias), holds it as pending, and on each block event checks
  whether the pending height has arrived; when it has, after the snapshot has
  drained, it calls `handle.focusHeight(h)`. If the snapshot finishes without
  that height, the status line says "block N is older than this scene keeps"
  for a few seconds. Timelord's `deep-link.ts` `readHeightParam` /
  `withHeightParam` / `HeightUrl` move here and are reused; the board keeps
  writing `?block=` for its own detail view (pushState, as now), and reading
  either.
- **Marker look per theme** (each in that theme's palette, about 20 s fade,
  cleared on reorg past that height or on input):
  grove, a soft column of light rising from the block's cluster; farm, a
  flag on a post at the row's end; mine, a beacon in the cell's colour (it
  already has beacon beams: reuse them, tinted); gallery, pan to the block's
  first piece and brighten its lamp.
- **Detail card:** a "link to block N" line, next to the existing spacescan
  link, that sets `?height=N` and calls `focusHeight(N)`.
- **Share:** `web/src/ui/share.ts`. Capture the canvas right after a frame is
  drawn (from an `onFrame` callback, then `canvas.toBlob`), so no
  `preserveDrawingBuffer` is needed. `navigator.canShare({ files })` →
  `navigator.share({ url, title, files })`; otherwise copy the URL with
  `navigator.clipboard.writeText` and download the PNG; show "link copied" on
  the status line.
- **Tests:** unit tests for the URL helpers and the pending-height logic;
  e2e: `?theme=<id>&height=<a demo backlog height>&demo=1` shows a marker
  (each theme exposes whether a marker is active through
  `window.__groveStats`, e.g. `focusedHeight`), and a too-old height shows the
  status message. Screenshot baselines will change for scenes with markers
  only where tests open with `?height=`; the existing scene screenshots stay
  as they are.

## Left to the builder

- How each theme looks a height up (grove's `BlockSlots` may need a
  height → slot map; farm has `rowOfHeight`; mine's `BlockCursor` and
  gallery's pieces carry heights).
- Exact marker geometry and colours within the looks above.
- Where the share control sits in the legend's layout, and its icon.
