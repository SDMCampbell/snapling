# Snapling handoff: Agile Loops run 1 (v0 to v24)

Written 2026-12-19, at the end of the first Agile Loops refinement run. Read this first when you pick
the game up again, whether for another loop run or for ordinary work.

## Where things stand

- **The live game is v24**, the strongest version. It is on `main` at github.com/SDMCampbell/snapling;
  `master` is kept as a mirror. Cloudflare (Workers project `snapling`) builds and deploys every push
  to `main`.
- **Run 1 is closed.** It was planned as 36 rounds (6 cycles × 6) and ended after cycle 4 at the owner's
  request. `iteration-state.json` has `last_completed_version: 24` and `target_version: 24`, so the
  next invocation starts run 2 from v24.
- **Every check passed at the end of the run:** typecheck, unit tests, build, smoke, beat e2e, tools e2e
  and the versions check (all 25 snapshots boot, and the timeline viewer works at desktop and phone size).
- Every version is playable at `/versions/v<N>/` and listed in the in-game timeline (the "Versions" link on
  the home screen, or `/?timeline=<N>`).

## Run report

- **Versions completed:** v1 to v24 (4 cycles of 6 rounds; the run was stopped early, as asked)
- **Winning version:** v24, "Tap a can and it goes flying" (now the default at `/`)
- **Most successful change:** v23, which moved hit words beside the creature and showed them one at a
  time. On a phone, how often the creature was hidden dropped from 60% to 20% for a tapper and from 68% to
  19% for a masher. It was judged head-to-head against v22 served from its own commit. The biggest new
  feature was the cannon (v20, made carry-only and taught by the coach in v22): the first thing in the
  room that does something to the creature.
- **Experiment moved away from:** the full slow-motion finisher on every K.O. (v12). From round 2 on it
  became a short snap (v16), because the K.O. card took 1.3 s to arrive every time. v19 (hit words
  beside the creature) was first discarded on a faulty comparison, then re-judged properly and combined
  in v23.
- **Couldn't verify:** listed under "Not verified" below.

### Cycle highlights

- **Cycle 1 (v1–v6):** K.O. rounds against your best time, a one-move-at-a-time coach, a window and a
  WANTED poster that gets stamped CAUGHT, heavier impacts, and a phone tool belt. Every win removed
  something that covered the room on a phone.
- **Cycle 2 (v7–v12):** a synthesized voice, all nine tools on the belt in portrait and landscape, the
  creature fights back (wind-up, counter, lunge), a shareable K.O. picture card, day/sunset/night rounds,
  and a slow-motion finisher.
- **Cycle 3 (v13–v18):** a guard that punches bounce off, "name its crime" while the photo is cut out, a
  tin-can pyramid, a shorter finisher from round 2, a temper per photo, and a hit sound per material.
- **Cycle 4 (v19–v24):** the cannon, hits that land in the gap of hollow creatures (headphones), a
  carry-only cannon taught by the coach, hit words beside the creature, and tappable cans.

## Starting brief for the next run

Start from v24. Protect:
- the hit feel and the K.O. loop: rounds, best times, the finisher and the share card
- the guard and counter
- the nine-tool belt
- the cans and the cannon
- hits on hollow creatures
- hit words beside the creature
- the temper and material each photo gets
- the voice and the day/sunset/night rounds
- the "name its crime" cut-out flow

Open questions, most important first:

1. **Do people enjoy it?** Every judgement so far came from bots, frame sheets and offline audio renders.
   Nobody has heard the sound or played on a real phone. Get a person to play before tuning feel further.
2. **Is the phone screen too busy?** Try removing the phone's bottom row: the TOOLS case and the
   jump/wave/spin buttons. The belt already holds every tool. Judge it head-to-head at 390×844.
3. **Small debts:**
   - K.O. bests saved before v16 include the old finisher wait.
   - The cannon's target ring overlaps the coach's ring when the creature stands next to the cannon.

Ambitious direction: more "whacky situations" beyond the blank room, such as a second prop that
changes the rules (a trampoline or a ceiling fan) or a choice of rooms. Wait until a person has
confirmed the cannon is fun.

The same brief is stored in `iteration-state.json` as `next_run_starting_brief`.

## How to start the next run

1. Say "run Agile Loops again on Snapling" (or give a shorter run, for example "3 rounds per cycle,
   2 cycles"). Since run 1 is complete, the skill starts run 2 at v24, with the target at 24 plus the run
   length.
2. Read `docs/AGILE-LOOPS.md` and follow it. It is the binding runner brief: snapshot command, testing,
   git discipline and limits.
3. What worked: one fresh subagent per cycle commits locally. The lead then re-runs every check and
   pushes `main` and `master` together:

   ```
   git push origin main main:master
   ```

   A push deploys the live site, so never push an unchecked cycle.

### Testing rules learned the hard way

- **Baselines.** Compare against the old commit, served from a git worktree on its own port. Snapshots
  have no `window.__snapling` hooks, so bots cannot drive them. Until this handoff, the dev server served
  the live game at `/versions/v<N>/`, which made some cycle 4 comparisons compare new code with itself.
  It now serves the snapshot there; the trailing slash matters.
- **Score with a person, not only bots.** Twelve keeps in a row in cycles 1–2 suggests the bar was low.
  Plan at least one subtraction or head-to-head round per cycle and accept a discard when the strongest
  version wins.
- **The full check before any push:**

  ```
  npm run typecheck
  npm test
  npm run build
  npm run smoke
  npm run test:beat
  npm run test:tools
  npm run test:versions
  ```

## Infrastructure added in this run

- `scripts/snapshot.mjs` (`npm run snapshot -- <N> "title"`) writes `public/versions/v<N>/index.html`.
  Hashed chunks go into a shared pool, `public/versions/assets/`, so 25 versions take about 10 MB.
- The vendor chunks for jolt-physics and three.js are split out in `vite.config.ts`, so snapshots share
  them.
- Snapshots never register the service worker, and the live service worker ignores `/versions/`.
- `public/versions/timeline.json` holds the version history. The in-game viewer is `src/ui/timeline.ts`.
- `tests/versions-check.mjs` (`npm run test:versions`) boots every snapshot and walks the timeline viewer.
- `.gitattributes` stores snapshot assets byte-for-byte.

## Decisions and checks waiting on the owner

- **Segmentation model licence.** Since 2026-12-19 every device cuts with U-2-Netp (Apache-2.0, ~9 MB first
  photo incl. the runtime); IS-Net (AGPL-3.0, 84 MB, sharper) is only fetched when a player opts in to
  "Sharper cut-out" on the check step (WebGPU + shader-f16). Decide whether to keep that opt-in or replace it.
- **A real-phone session**, with sound on. Check the voice, the material hits, the cannon boom, and
  whether the guard (NOPE!) annoys mashers.
- **Optional:** real photos in `tests/fixtures/real/` to test cut-outs against. White objects on white
  backgrounds are still the weakest case.

## Not verified

The full list is in `iteration-state.json` under `unverified`. The main items:

- **Sound.** Never heard by a person; checked only through offline renders and the absence of errors.
- **Devices.** No real-device touch test; only Playwright's touch emulation was used.
- **Player behaviour, never tried with people:**
  - whether players find and enjoy the cannon
  - whether they read the coach's cannon step
  - whether they notice each photo's temper
  - whether smaller hit words feel less punchy
- **Contrast.** The night and sunset rooms were judged on one creature only.
- **Hollow creatures.** The hit fix was tried on headphones and a donut only, not on chairs or legs.
- **Material guess.** It can be wrong; a white sneaker would clink.
- **Layout and cans:**
  - The WANTED poster hides in very narrow rooms.
  - A can tapped dead centre can land behind the creature until the pyramid restacks.
