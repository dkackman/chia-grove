# Open follow-ups

Pruned 2026-11-07. Everything from the 2026-07-13 quality/correctness review is
either fixed (see git history; most landed with #69 or the follow-up branch)
or closed below. Only genuinely open items stay here.

## Open

- [ ] **`LOCAL_NSFW_ENFORCE_CLEAN` — standing caution, not a bug.** Not set in
      production (confirmed 2026-07-13). If it is ever enabled, a confident-clean
      local verdict is permanent and propagates to every NFT sharing identical
      bytes via the content-hash dedup in `SafeSearchWorker.run()`; there is no
      periodic re-audit. Revisit before flipping it on.

## Notes

- Three.js is ~620 KB of the ~670 KB first load now that themes are split
  into per-scene chunks. Further shrinking means trimming Three imports (e.g.
  the shared `render-loop`/postfx chunk), not more splitting.
- Closed: the content filter failing open is a deliberate, signed-off policy
  for a visualizer (see `server/CLAUDE.md` and the header of
  `server/src/content-filter/index.ts`).
- Closed: the per-theme browser smoke test. For all six scenes in demo mode,
  `web/e2e/interaction.spec.ts` (reduced motion) and `web/e2e/moments.spec.ts`
  fail on any page or console error, which is where Three.js reports shader
  compile failures. `web/e2e/scenes.spec.ts` checks render budgets and, on Linux
  (so in CI), compares screenshots, which catches a blank or wrong-looking scene.
