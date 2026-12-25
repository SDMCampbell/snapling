# Agile Loops run: how a cycle is run in this repo

This is the working brief for whoever runs a cycle (6 rounds in run 1, 4 in run 2; see `settings` in the state file) of the Agile Loops refinement run on
Snapling. The run's state lives in `iteration-state.json` (counters, strongest version, the brief for
the next round); the version history lives in `public/versions/timeline.json`.

The skill's own rules are in the Agile Loops skill folder (`SKILL.md`, `references/round-protocol.md`,
`references/state-file.md`, `references/timeline.md`, `references/cycle-review-and-finish.md`).
Read them first. This file only adds what is specific to Snapling.

## The game

- 2D only (three.js orthographic camera, Jolt physics locked to the XY plane). Never reintroduce 3D.
- Read `README.md`, `docs/PLAN.md` and `docs/PLAN-2D.md` for the architecture. Shared interfaces are in
  `src/core/contracts.ts`; change them only when an experiment truly needs it, and keep every module
  compiling.
- Modules: `src/engine`, `src/room`, `src/hand` (cursor hand and toolbox tools), `src/avatar` (soft-body
  creature, brain, damage, status effects), `src/capture` and `src/voxel` (photo to pixel creature),
  `src/ui` (screens, toolbox UI, sound, storage), `src/audio`.
- Test hooks: `window.__snapling` is used by the e2e tests. Keep it working.

## Snapshots and the timeline

- `SNAPSHOT_DIR` is `public/versions/` (so snapshots deploy with the game), `TIMELINE_DATA` is
  `public/versions/timeline.json`.
- Snapshot the working tree with `npm run snapshot -- <N> "<short title>"`. It writes
  `public/versions/v<N>/index.html` and adds changed chunks to the shared `public/versions/assets/` pool.
  Never edit an old snapshot.
- `npm run build && npm run test:versions` opens every timeline entry from a production build and checks
  that it boots, then walks the in-game timeline viewer (preselect, next, open, back to latest, return to
  best) at desktop and phone size.
- The in-game timeline viewer (built before round 1) reads `/versions/timeline.json`. The live game at `/`
  is always the strongest version, so "return to best" means going to `/`.

## Testing each round

- Viewports: desktop 1280×800 (mouse) and phone 390×844 (touch, `hasTouch: true, isMobile: true`).
- Use Playwright with the local Chrome: `chromium.launch({ channel: 'chrome' })`. Start Vite with the JS
  API on a free port (see `tests/smoke.mjs`: `server.watch: null`, `hmr: false`), or use the built-in
  browser. Put screenshots and scratch scripts in `tests/out/` (gitignored); look at the screenshots.
- Play it: create the demo creature (or upload `tests/fixtures/real-synth/*.jpg`), hit it with the hand
  and several tools, check sound and reactions, check the keyboard path through the menus.
- Baselines: to compare with an older version, serve that version's commit from a git worktree on its
  own port (snapshots have no `window.__snapling` hooks, so bots can't drive them). In dev, a snapshot
  opens at `/versions/v<N>/` with the trailing slash (before 2026-12-19 that URL silently served the live
  game, which made some cycle 4 comparisons compare the new code with itself).
- Weapons and balance (since run 2): play a new tool in the Training Room (`world.setRoom('training')`; its readout shows
  each hit's share of the Pulp-o-meter). `npm run balance` gives the time to K.O. per tool, each played as fast as it
  allows (it taps tools with no cadence limit about 12 times a second, so check tap-spam on every first build and read
  those numbers with care). `npm run sound-levels` renders every weapon sound offline and prints its loudness; level trims
  live in `LEVEL` in `src/audio/index.ts`. Neither is a pass/fail check, and neither replaces a person playing.
- Sequences: headless Chrome runs the game slowly (about 7 frames a second at phone size, 200 ms per `page.screenshot`).
  Record a CDP screencast (`Page.startScreencast`) and lay the frames out as a sheet; judge what happens, not how fast
  it feels, and log speed and feel as unverified.
- Run one e2e suite at a time and don't edit `src/` while one runs (the dev server transforms modules on request).
- Every round: `npm run typecheck` and `npm test` must pass. Run the e2e suites the change touches
  (`npm run smoke`, `npm run test:beat`, `npm run test:tools`). At the end of the cycle all of them must
  pass, plus `npm run build` and `npm run test:versions`. Update a test only when the experiment changed
  the intended behaviour, never to hide a regression.

## Git

- Work on `main`, commit locally, never push (the lead pushes after checking the cycle; a push deploys
  the live site).
- Kept or combined round: one commit, `v<N>: <title>`, containing the source change, the snapshot, the
  timeline entry and the state file.
- Discarded round: snapshot the experiment first, then put the source back to the strongest version
  (`git checkout <strongest commit> -- <changed source paths>`), and commit `v<N> (discarded): <title>`
  with only the snapshot, timeline entry and state file. The live source must always be the strongest
  version.
- End every commit message with the `Co-Authored-By:` line the lead gives you for the session. Never put
  a model name anywhere in the repo's files.

## Limits

- No single built file over 20 MB (Cloudflare refuses files over 25 MiB).
- Do not touch `C:\Users\samue\Desktop\Personal\UsefulRepos`.
- Do not change the segmentation model choice or its licence situation: U-2-Netp (Apache-2.0) is the
  default everywhere, and IS-Net (AGPL-3.0, 84 MB) is fetched only when a player opts in to "Sharper
  cut-out" (`src/capture/models.ts`). Keeping or replacing that opt-in is the owner's decision.
- No new network services, accounts or paid APIs. New npm packages only if small and clearly worth it.
- Sound must stay generated or bundled (no remote audio).
