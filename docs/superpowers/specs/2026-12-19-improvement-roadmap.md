# Improvement roadmap (2026-12-19)

Several independent projects, done one at a time: each gets its own short
design, then a plan, then implementation. This file records the order and
what each phase is for.

## Phase 0 — clean up (done 2026-12-19)

- All local branches except `main` deleted, including `empire-theme` (dropped)
  and the leftover subagent `worktree-agent-*` branches. Remote `lake` and `pond`
  deleted. Every ref is backed up in `.git/branch-backup-2026-12-19.bundle`
  (restore one with `git fetch .git/branch-backup-2026-12-19.bundle
  refs/heads/<name>:refs/heads/<name>`); names and SHAs are listed in
  `.git/branch-backup-2026-12-19.txt`.

### Manual device checks (need a person; not automatable)

- [ ] Farm on a low-end device (older phone or integrated-GPU laptop): FPS
      with the bearded wheat and its low-detail fallback.
- [ ] Every theme on a real phone, portrait: framing, the collapsed legend,
      and tapping a sprout to open the detail card.
- [ ] Farm harvest bales on live mainnet data, and with OS reduced-motion on.

## Phase 1 — safety net

Screenshot tests and render budgets for all six themes in CI, so later
phases can't silently break a scene. Design:
`2026-12-19-scene-regression-safety-net-design.md`.
(Loading themes on demand was on the list but is already done:
`web/src/themes/index.ts` uses a dynamic import per theme.)

## Phase 2 — features from data the client already has

Client-only, no protocol change: mempool-driven weather (from
`AmbientEvent`), real-world day/night, `?height=` deep links in every theme
plus a share/screenshot button, replay of the last hour from the
10,000-event buffer, and an opt-in generated soundscape.

## Phase 3 — new chain data (one protocol bump, v8)

New sprout kinds for offers/DEX trades and block-reward (winner) coins;
rare "moments" (whale transfer, high-fee block, big collection mint) with a
camera beat; the server's ring buffer saved across restarts.

## Phase 4 — presentation

Kiosk mode (`?kiosk=1`: rotating themes, hidden UI, moments camera; needs
Phase 3 moments), automatic quality from measured frame time (builds on the
Phase 1 render stats), and a shared colour grade per theme through
`postfx.ts`.
