# Snapling (working title)

Snap a photo of the thing that wronged you and it becomes a living, squishy voxel creature you can punch, slap, grab, throw and beat to a pulp.

**Toolbox** — glove, boxing gloves, mallet, baseball bat, frying pan, taser, spray bottle, wet rag, feather (keys 1–9 on desktop). Wet creatures short-circuit when tased.

**Controls** — mouse: click = punch, drag the creature = grab & throw, hold button & swipe = slap.
Touch: tap = punch, hold = grab & throw, swipe = slap.

**Eyes** — put the googly eyes anywhere on the creature and pick their size: "Move eyes" on the reveal card, in the name pill's dialog, or in the gallery's ⋯ menu (`src/ui/eyeeditor.ts`; placement math in `src/avatar/eyeplace.ts`).

The game is **2D**: a side-view room that always fits the screen, and the creature is your photo's cut-out turned into pixel art.
After taking a photo you get a "Check the cut-out" step with alternative cut-outs and an add/erase brush.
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
npm run smoke        # boots the app in local Chrome at phone size and walks every screen
npm run test:beat    # real-app mouse + touch check that punches, slaps and throws land
npm run test:tools   # every toolbox tool used on the real creature (mouse + touch), status effects, wet+zap combo
npm run test:versions # after a build: every version snapshot boots, and the in-game timeline works
npm run test:deploy  # a returning player's first launch after a new deploy loads the new version
```
Module harnesses (run `npx vite` and open the page): `src/engine/dev/`, `src/capture/dev/`, `src/avatar/dev/`.

## Refinement runs (Agile Loops)
The game is refined in versioned build, test and decide rounds. Every version stays playable at
`/versions/v<N>/` and on the in-game timeline ("Versions" on the home screen). Start with
`docs/HANDOFF-AGILE-LOOPS-RUN-1.md` (where run 1 ended and the brief for the next run), then
`docs/AGILE-LOOPS.md` (how a cycle is run). State: `iteration-state.json`; history:
`public/versions/timeline.json`; new snapshot: `npm run snapshot -- <N> "title"`.

## Layout
See `docs/PLAN.md` for the plan, pillars and module specs, and `src/core/contracts.ts` for the shared interfaces.

| Folder | What it does |
|---|---|
| `src/engine`, `src/room` | renderer, fixed-step Jolt world, touch input (grab/fling/orbit/pinch), particles, the blank room |
| `src/capture`, `src/voxel` | photo -> cut-out candidates (IS-Net on WebGPU / U-2-Netp elsewhere / heuristic), touch-up session -> 2D pixel model; pixel mesher + outline |
| `src/avatar` | soft-body lattice creature, GPU skinning, googly eyes, moods/brain, upright recovery (tuning in `tuning.ts`) |
| `src/hand` | the 3D glove cursor: punch / slap / grab poses, hit detection, shake + hit-stop (tuning in `tuning.ts`) |
| `src/avatar` (damage) | `damage.ts` bruises/dents/knocked-off voxels, `debris.ts` flying voxel chunks; constants in `tuning.ts` |
| `src/ui` | screens, camera, gallery (IndexedDB), PWA, beat-up HUD (`beat.ts`) |
| `src/audio` | all sound effects, synthesized with WebAudio |

## Known decisions pending
- **Segmentation model license:** on WebGPU devices the default cut-out model is IS-Net (AGPL-3.0 per its model card);
  elsewhere U-2-Netp (Apache-2.0, 4.6 MB). Before a commercial release pick U-2-Netp everywhere or another permissive model
  (`ML_DEFAULTS` / `segModel` in `src/capture/ml.ts`).
- Real-photo test set: drop photos into `tests/fixtures/real/` and run `node src/capture/dev/eval.mjs`.

## Deploy (Cloudflare Workers, static assets)
`wrangler.jsonc` serves `dist/` as a static site (Worker name `snapling`). In Cloudflare → Workers → snapling → Settings → Build (production branch: `main`):
- Build command: `npm run build` (optional: `wrangler deploy` also runs it via `build.command` in wrangler.jsonc)
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

Node is pinned by `.node-version`. `public/_headers` sets caching (hashed assets immutable, page + service worker revalidated).
The ONNX Runtime WASM (~27 MB, over Cloudflare's 25 MiB per-file limit) is not bundled: transformers.js loads it from jsDelivr,
and models come from Hugging Face, both cached by the browser after the first creature.
`npm run test:prod` checks a production build end to end (upload photo → cut-out → creature).
