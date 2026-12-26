# Replay: a time-lapse of the last hour (Phase 2, step 3)

The user said "use your judgment" for these steps. Every choice below is a call I made.

## Intent

A visitor arriving now sees the finished scene. Replay lets them watch the last hour grow back, block by block, with every block's arrival played out as it was live: the tractor pass, the ripple, the beacon, the flips. Then it hands back to the live chain. It is the "show me what I missed" button and a good demo.

## Goals, non-goals and anti-goals

**Goals**

- A "replay the last hour" button in the legend, and `?replay=1`, both in all six scenes.
- The last hour of blocks plays back at about 40× (roughly 90 s), each block landing like a live one. The pace is checked by eye in all six scenes.
- The status line shows "replay · HH:MM" with the original block time, and "skip to live" ends it at once.
- Afterwards the scene simply continues live, and the URL loses `?replay`.

**Non-goals**

- No scrubbing or pausing.
- No replay longer than an hour. The server's 10,000-event buffer covers a few hours, but an hour keeps replay short.
- No server or protocol change.

**Anti-goals**

- No live event may be lost or reordered: live batches that arrive during a replay queue behind it.
- No per-theme replay code. Themes already treat a block younger than 120 s as live, and that is all a replay needs.

## Approach

Starting a replay reloads the page with `?replay=1`. Themes have no reset, and a theme switch already reloads; the snapshot then rebuilds the scene.

**Splitting the snapshot.** A pure `planReplay(events)` in `net/replay.ts` divides it into:

- **Backdrop:** everything before the window, plus the sticky ambient and price that the hub appends after the buffer. It drains as usual, and `onCaughtUp` fires once it has.
  - A deep link into the replayed hour is then marked when its block is released, because the tracker already waits for blocks not yet mined.
- **Steps:** one per block in the window, with the block's sprouts, reorgs and flags in order.
  - The window starts at the newest block's timestamp minus 3600 s.
  - Each step's offset is the previous offset plus `clamp((ts − prevTs)/40, 0.4, 3)` seconds, built from gaps, so a reorg's older replacement block still moves forward.
- **Content flags:** a flag in the window is stamped onto its NFT sprout's `mediaFilter` and then dropped, so art is filtered from the first frame. A flag whose sprout is in the backdrop, or isn't in the window, moves to the backdrop.

**Playing it back.** A `ReplayGate` holds the steps.

- **Ticking:** the feed ticks it each animation frame with `dt` (capped at 0.25 s). A hidden tab pauses it, and returning to the tab skips to live.
- **Rewriting released blocks:**
  - `timestamp` becomes `max(original, now − 5)`, so every theme's live gate (farm, grove and mine at 120 s; timelord at 240 s) plays the fanfare.
  - The final block keeps its real timestamp, so the board's "LAST BLOCK … AGO" and the grove lantern are honest after the replay.
  - `mempoolIncluded` and `mempoolRemaining` are removed, so stale mempool numbers don't drive hens, firefly dives or timelord's 1.8 s mote hold.

**Live events during a replay.**

- Live ambient and price go straight through.
- Live blocks, sprouts, reorgs and flags join the gate as further steps (0.4 s apart), so they don't all land at once at the end.

**Ending a replay.**

- **Skip:** releases every remaining step at once, with original timestamps, as quiet history.
- **Socket drop or reconnect snapshot:** cancels the replay. Blocks are recorded as seen only at dispatch, so the reconnect snapshot carries every unreleased block through the normal path.
- **When it ends:** main.ts removes `?replay` from the URL and flashes "back to live".

**UI.** A `#replay` pill on the status line reads "replay · HH:MM" with the original block time and has a "skip to live" button. The legend gets "replay the last hour".

## Testing

- **Unit:** `planReplay` (window, gap offsets with a reorg, clamping, empty and one-block cases, ambient and price to the backdrop, flags stamped), `ReplayGate` (release timing, the timestamp and mempool rewrite, a final block that keeps its timestamp, live steps appended, skip) and the feed's replay mode (backdrop only at first, live ambient through, live blocks held, cancel on socket loss).
- **e2e:** `?replay=1` in grove shows the replay status. After "skip to live" the status clears, the URL has no `replay`, and there are no console errors. Advancing two minutes of frames would be too slow under software WebGL.
