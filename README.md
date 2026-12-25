# Snapling (working title)

Snap a photo of the thing that wronged you and it becomes a living, squishy voxel creature you can punch, slap, grab, throw and beat to a pulp.

**Toolbox** — 18 tools in four sections (one file per tool in `src/hand/tools/`; the toolbox sheet and the phone's belt group them the same way). Keys 1–9 and 0 on desktop stay on the first ten; [ and ] step through every tool.
- **Punch & bonk**: bare hand, boxing gloves, mallet (squashes it flat), baseball bat (launches it; a hard wall hit is a home run), frying pan (BONK, spiral eyes).
- **Zap, soak & tease**: taser (worse when wet), spray bottle, wet rag (towel snap), feather (tickles, no damage), **bubble wand** (hold to blow bubbles that soap it up; enough and it floats off in a big bubble; tap to pop it and it drops).
- **From afar**: **slingshot** (press, pull back, let go; a shot off a wall is a bank shot), **bungee plunger** (press anywhere: it sticks; hold to drag the creature about on the cord, let go to fling it), **banana peel** (a trap: tap the floor to toss one there, up to three; an idle creature wanders over for a look, and whatever steps on one or is knocked across it slips, flips and lands on its back; peels stay live while you use other tools).
- **Way too much**: Overkill Fist (every hit is a full impact-frame sequence; 0.5 s between punches), **Sky Anvil** (tap to call in a gigantic anvil; drops in a row grow), **Pocket Black Hole** (opens where you tap, darkens the room, drags the creature in along a spiral and spits it into the far wall; one hole per 1.4 s), **Doodle Express** (press and drag to draw a railway track, loops welcome; let go and a train runs it, hits the creature, carries it on its cowcatcher to the end of the line and throws it on), **Gravity Switch** (hold anywhere to charge, let go and gravity flips: everything loose falls up, then is thrown back at the floor; a longer charge pulls harder; a tap does nothing).

The eight tools in bold were added in Agile Loops run 2 (v25–v36); the last four are the outlandish ones. Three pieces of plumbing came with them: a tool may leave traps that stay live while another tool is equipped (`ToolController.lingers` / `linger`, hits name their tool with `ToolHit.tool`); gravity is `physics.gravityScale` (1 = normal), set through `game.setGravity` (the Gravity Switch always puts it back); and the creature takes a bait nudge (`Avatar.lure`) and a throw credited to a tool (`Avatar.launch(..., { tool })`). Balance is checked with `npm run balance` (time to K.O. per tool) and sound levels with `npm run sound-levels` (offline render; trims in `LEVEL` in `src/audio/index.ts`).

**Impact frames** — big hits freeze for a beat and cut through a few held frames in a glowing line-art style
(drawn by one GPU pass per frame): the creature and the tool traced as glowing lines on black, an inverted white frame
with a spiky burst and smaller bursts around it, a cross flare with shards, a white-out with a beam along the hit, and a
tinted burst; RGB-split fringes in the tool's colour (bat red-white, home run gold, taser cyan, water teal, Overkill
purple). Then it snaps back with a shake and the sound word pops up. How big depends on the tool and how hard the hit
was (feather and rag never; weak hits get one faint frame over the scene; the bat goes huge, the home run longest); the
Overkill Fist plays a full sequence on every hit and escalates with its combo, up to glowing screen cracks; it has a
0.5 s cooldown between super punches (a press before it's ready does nothing; the cursor and the tool's belt icon, or the
Tools window on desktop, show a sweep until it's ready; the combo window, 1.6 s of live time, stays well above it so
chains still build; both values are `OVERKILL_TIMING` in `impact-tuning.ts`). Room machines
have their own sequences. Engine: `src/engine/impact.ts` (`game.impactFrame({ point, intensity, palette, sequence, ... })`);
per-tool tuning: `src/hand/tools/impact-tuning.ts`. Safety: never more than 3 flashes (6 big brightness changes) in any
second, inverted and white-out frames included; mostly black frames, one or two inversions per hit; past the cap a hit
falls back to fewer light frames, then black frames with line art, then a calm frame. With `prefers-reduced-motion` or
the **Calmer hits** switch (in the play menu and the How to play card), hits get a short freeze with glowing lines and spikes over the normal
picture, never an inversion or white-out.

**Rooms** — "Room" in the play menu (the door in the top bar on desktop, or R) opens the room picker; the game remembers the last room.
Each room but the training room has something to carry the creature into (drop it in or fling it in; a tap never loads one), and Fresh,
a new creature or a room change cancels a run cleanly:
- **Playroom**: the circus cannon (and the tin cans).
- **Laundromat**: a giant washing machine. A spin cycle with suds behind the porthole, then it is spat out soggy and dizzy.
- **Kitchen**: a toaster that heats it up and pops it into the ceiling (TOING!), and a microwave that cooks it crispy (DING!).
- **Garage**: a hydraulic press. The lever drops, it hisses down and flattens it (KRUNCH!).
- **Training Room**: a bare fighting-game practice stage for testing (a light-grey wall and floor with a metre grid,
  a centre mark and a faint TRAINING label; no props, no attractions). A small readout in the room's top-left corner
  shows the last hit (its damage as a share of the Pulp-o-meter, and its strength), the combo as the HUD counts it with
  its damage, and the total since the last reset, with a reset button; its header folds it to a small tab (remembered).
  The numbers come from the beat HUD's tally (`onTally` in `src/ui/beat.ts`); the panel is `src/ui/training.ts`.

Room data (palettes, decor, which gadgets) is in `src/room/rooms.ts`, the gadgets in `src/room/attractions.ts`
(built on `gadget.ts`, with pure timing logic in `sequence.ts`), and their pixel art in `src/room/art.ts`. The picker is in `src/ui/roompicker.ts`.

**Play HUD** — built for small phones: one slim top bar (back · the creature's name with the Pulp-o-meter under it, tap it to
edit name, grudge and eyes · a ⋯ menu with Room, Critters, Move eyes, Mute sound, Calmer hits and How to play) and a
slim bottom bar (a toolbox bubble for tool details · a tricks bubble that pops up Jump / Wave / Spin · Fresh). The tool
belt over the room's floor holds every tool. Pop-ups close on a tap outside or Esc and work from the keyboard
(`src/ui/popmenu.ts`). On desktop the menu's items, the tricks and the full TOOLS case sit in the bars instead.

**Controls** — mouse: click = punch, drag the creature = grab & throw, hold button & swipe = slap.
Touch: tap = punch, hold = grab & throw, swipe = slap.

**Eyes** — put the googly eyes anywhere on the creature and pick their size: "Move eyes" on the reveal card, in the play menu, in the name card's dialog, or in the gallery's ⋯ menu (`src/ui/eyeeditor.ts`; placement math in `src/avatar/eyeplace.ts`).

The game is **2D**: a side-view room that always fits the screen, and the creature is your photo's cut-out turned into pixel art.
After taking a photo you get a "Check the cut-out" step with alternative cut-outs and an add/erase brush.

**Cut-out model and download size** — opening the game costs about 1.3 MB. The cutter (U-2-Netp, 4.4 MB,
plus the ONNX runtime, 4.5–5.3 MB depending on how jsDelivr compresses it) starts downloading in the background when the player opens the camera or the
photo picker (never on the home screen), so a first photo costs about 9–10 MB and its cut-out is near-instant.
On devices with WebGPU + shader-f16 the check step offers a **"Sharper cut-out"** (IS-Net, one-time 84 MB
download with a progress bar and Cancel); after that the device keeps using it. Model choice: `src/capture/models.ts`;
measure with `npm run build && node tests/download-size.mjs [--gpu] [--sharp] [--wait=8]`.
The earlier 3D version is kept at git tag `v0.2-3d`; see `docs/PLAN-2D.md` for the conversion.
Mobile web game: Vite + TypeScript, three.js (orthographic, 2D), Jolt physics (WASM soft bodies locked to the 2D plane), on-device ML via transformers.js.

## Run it
```
npm install
npm run dev          # desktop: http://localhost:5173
npm run dev:phone    # phone on the same Wi-Fi: https://<this-PC's-LAN-IP>:5173 (accept the self-signed cert warning)
```
Camera capture needs HTTPS on phones, which is why `dev:phone` uses a self-signed certificate.
Add `?debug` to the URL for an FPS / physics overlay.

## Checks
```
npm run typecheck
npm test             # vitest: voxel grid/voxelizer/mesher + avatar lattice math
npm run build
npm run smoke        # boots the app in local Chrome at phone size and walks every screen (and every room)
npm run test:beat    # real-app mouse + touch check that punches, slaps and throws land
npm run test:tools   # every toolbox tool used on the real creature (mouse + touch), status effects, wet+zap combo
npm run test:versions # after a build: every version snapshot boots, and the in-game timeline works
npm run test:deploy  # a returning player's first launch after a new deploy loads the new version
npm run balance      # not a pass/fail check: time to K.O. for every tool, each played as fast as it allows (phone touch)
npm run sound-levels # not a pass/fail check: offline loudness of every weapon sound
```
Module harnesses (run `npx vite` and open the page): `src/engine/dev/`, `src/capture/dev/`, `src/avatar/dev/`.

## Refinement runs (Agile Loops)
The game is refined in versioned build, test and decide rounds. Every version stays playable at
`/versions/v<N>/` and on the in-game timeline ("Versions" on the home screen). Start with
`docs/HANDOFF-AGILE-LOOPS-RUN-2.md` (where run 2 ended, v36: the eight new weapons and the brief for the next run),
then `docs/HANDOFF-AGILE-LOOPS-RUN-1.md` (run 1, v0 to v24) and `docs/AGILE-LOOPS.md` (how a cycle is run). State: `iteration-state.json`; history:
`public/versions/timeline.json`; new snapshot: `npm run snapshot -- <N> "title"`.

## Layout
See `docs/PLAN.md` for the plan, pillars and module specs, and `src/core/contracts.ts` for the shared interfaces.

| Folder | What it does |
|---|---|
| `src/engine`, `src/room` | renderer, fixed-step Jolt world, touch input (grab/fling/orbit/pinch), particles, the rooms and their gadgets |
| `src/capture`, `src/voxel` | photo -> cut-out candidates (U-2-Netp by default, IS-Net when the player opts in / heuristic), touch-up session -> 2D pixel model; pixel mesher + outline |
| `src/avatar` | soft-body lattice creature, GPU skinning, googly eyes, moods/brain, upright recovery (tuning in `tuning.ts`) |
| `src/hand` | the 3D glove cursor: punch / slap / grab poses, hit detection, shake + hit-stop (tuning in `tuning.ts`) |
| `src/avatar` (damage) | `damage.ts` bruises/dents/knocked-off voxels, `debris.ts` flying voxel chunks; constants in `tuning.ts` |
| `src/ui` | screens, camera, gallery (IndexedDB), PWA, beat-up HUD (`beat.ts`) |
| `src/audio` | all sound effects, synthesized with WebAudio |

## Known decisions pending
- **Segmentation model licence:** the default path is Apache-2.0 only: every device cuts with U-2-Netp (Apache-2.0).
  IS-Net (AGPL-3.0 per its model card) is fetched from Hugging Face only when a player taps "Sharper cut-out" and
  accepts the 84 MB download (offered on WebGPU + shader-f16 only). Before a commercial release, decide whether to
  keep that opt-in, swap it for a permissively licensed model, or remove it (`chooseModel` in `src/capture/models.ts`,
  the offer in `src/ui/cutout.ts`).
- Real-photo test set: drop photos into `tests/fixtures/real/` and run `node src/capture/dev/eval.mjs`.

## Deploy (Cloudflare Workers, static assets)
`wrangler.jsonc` serves `dist/` as a static site (Worker name `snapling`). In Cloudflare → Workers → snapling → Settings → Build (production branch: `main`):
- Build command: `npm run build` (optional: `wrangler deploy` also runs it via `build.command` in wrangler.jsonc)
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

Node is pinned by `.node-version`. `public/_headers` sets caching (hashed assets immutable, page + service worker revalidated).
The ONNX Runtime WASM (~27 MB raw, 4.5 MB compressed; over Cloudflare's 25 MiB per-file limit) is not bundled: transformers.js
loads it from jsDelivr, and models come from Hugging Face, both cached by the browser (Cache API) after the first download.
`npm run test:prod` checks a production build end to end (upload photo → cut-out → creature).
