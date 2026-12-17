# Snapling — plan and requirements

Working title. A mobile game: snap a photo of anything (your dog, a mug, a houseplant, a friend),
and it becomes a living, squishy voxel creature you can poke, grab, fling and play with.
Version 1 is a single blank room. Later: whacky scenarios (trampolines, cannons, weather, other creatures).

## Pillars (what "highest quality" means here)

1. **It must feel alive.** Constant subtle motion (breathing squash, blinking googly eyes, looking at
   your finger), reactions with anticipation and follow-through, and personality. A static model is a failure.
2. **Physics is the toy.** Jolt soft body jelly: it squishes on landing, wobbles when poked, gets dizzy
   when thrown, and always recovers upright. Never explodes, tunnels through the floor or jitters at rest.
3. **Photo to creature in under ~20s on a mid-range phone,** with honest progress and a charming
   fallback when the ML path fails. The creature must clearly read as "the thing in my photo"
   (silhouette + colors), even if the back side is guessed.
4. **Mobile first.** Portrait, one thumb, 60 fps target on a mid-range phone (30 fps floor), no
   page scrolling or zoom, safe-area aware, works offline after the first load.

## Stack

| Concern | Choice | Notes |
|---|---|---|
| Language / build | TypeScript + Vite 8 | `erasableSyntaxOnly`: no `enum`, no constructor parameter properties. |
| Rendering | three.js 0.187 (WebGLRenderer) | Local reference copy: `C:\Users\samue\Desktop\Personal\UsefulRepos\Gaming\Web\three.js` (examples/, docs/). |
| Physics | Jolt via `jolt-physics` 1.1.2 (WASM, `wasm-compat` single-thread default import) | C++ reference + samples: `C:\Users\samue\Desktop\Personal\UsefulRepos\Gaming\Native\JoltPhysics` (Samples/Tests/SoftBody/*, Docs/). JS API mirrors C++; typings in `node_modules/jolt-physics/dist/types.d.ts`. |
| On-device ML | `@huggingface/transformers` 4.3 (WebGPU, falls back to WASM) | Background removal + monocular depth. Models download from Hugging Face on first use and are cached. |
| Tests | vitest (pure logic), Playwright via installed Chrome (`channel: 'chrome'`) for smoke tests | |
| Delivery | PWA (manifest + service worker), `npm run dev:phone` for HTTPS on LAN | Capacitor wrap later. |

**Jolt memory rule:** every `new Jolt.X()` that is not handed to Jolt must be `Jolt.destroy()`ed.
Reuse scratch `Vec3`/`RVec3` objects in hot loops — never allocate per frame.

## Architecture

```
src/
  core/contracts.ts   shared types (owned by the lead; read it first)
  engine/             createGame(): renderer, camera, fixed-step loop, Jolt world, input, particles
  room/               createRoom(): the blank room (floor, walls, lighting, physics colliders)
  capture/            photoToVoxel(): image -> cutout -> depth -> VoxelModel (ML in a Web Worker)
  voxel/              voxel grid utilities, meshing, demo model
  avatar/             createAvatar(): VoxelModel -> soft body + renderer + brain + eyes
  ui/                 mountApp(): screens, camera/upload, gallery (IndexedDB), HUD, PWA
  main.ts             boots ui
tests/                vitest unit tests + Playwright smoke test (tests/smoke.mjs)
```

Data flow: `ui` gets a photo -> `capture.photoToVoxel` -> `VoxelModel` -> saved to gallery ->
`avatar.createAvatar(game, model)` -> `game.add(avatar)`; `room` is added once at boot.

### Module ownership (parallel builders — only edit your own folders)

| Builder | Owns | Must not touch |
|---|---|---|
| Engine & room | `src/engine/**`, `src/room/**` | others |
| Photo → voxel | `src/capture/**`, `src/voxel/**` (except keep `createDemoModel` exported), `tests/voxel*.test.ts` | others |
| Living avatar | `src/avatar/**`, `tests/avatar*.test.ts` | others |
| Mobile UI | `src/ui/**`, `index.html`, `public/**`, `src/main.ts` | others |

`src/core/contracts.ts`, `package.json`, `vite.config.ts`, `tsconfig.json` belong to the lead.
Do not run `npm install`; if you need a package, say so in your report. To exercise your module before
the others exist, write a throwaway harness under `src/<your-module>/dev/` (e.g. a `dev.html` entry) —
not in `main.ts`.

`npm run typecheck` must pass for the whole repo when you finish.

## Module specs

### Engine & room
- `createGame(container)`: WebGLRenderer (antialias, sRGB output, ACES tone mapping, soft shadows
  with one shadow-casting directional light, pixel ratio capped at 2), fills the container, handles resize
  and orientation change, `visibilitychange` pause.
- Jolt world: two object layers (`LAYER_NON_MOVING`, `LAYER_MOVING`) + broadphase layers like the
  Jolt JS examples; gravity -9.81; fixed 1/60 step with an accumulator, max 4 sub-steps per frame;
  `onPreStep`/`onPostStep` hooks; `raycast` via `NarrowPhaseQuery.CastRay`.
- Input (pointer events, one finger): tap vs drag discrimination (~8px / 200ms). On pointer down, ray
  from camera, ask every entity's `pick()`, closest wins -> `GrabHandle`. Drag target lives on a plane
  facing the camera through the grab point. Track finger velocity for `release()`. If nothing is picked,
  a drag orbits the camera (yaw, limited pitch), two-finger pinch zooms. `pointerWorld` = finger's ray
  hit on the floor (or null).
- Camera: perspective, orbits the focus target smoothly, never goes through walls or below the floor.
- Particles: lightweight pooled `burst('dust'|'sparkle'|'stars', at)` (instanced quads or Points), cheap on mobile.
- `createRoom(game)`: the "blank room" — warm, soft, toy-like (think a clean photo studio cove / a
  pastel playroom): floor + 4 walls + ceiling colliders (static Jolt boxes) so nothing escapes, rounded
  visual corners or a cove, subtle floor grid or texture so motion reads, contact shadows. Room ~6×6×4 m.
- Performance: no per-frame allocations, stats overlay behind `?debug` query flag.

### Photo → voxel
- `photoToVoxel(image, opts)` per contracts. Run heavy ML in a Web Worker so the UI stays smooth.
- Steps: decode + EXIF orientation + downscale (≤ 512px) -> **segmentation** (subject cutout; e.g.
  `briaai/RMBG-1.4` / `onnx-community/BiRefNet_lite` / MODNet, pick what transformers.js 4.3 supports
  well and is small) -> **depth** (`onnx-community/depth-anything-v2-small` or similar) ->
  **voxelize**: crop to the mask bbox, fit longest axis to `resolution` (default 32), extrude per
  pixel column using depth as thickness from the front plane, build the back by mirroring a smoothed
  version (so it is solid and plausibly round, not a flat card), fill internal holes, keep the largest
  connected component, drop specks, ensure it stands on y=0.
- Colors: sample the photo per front voxel, propagate inward/backward; quantize to ≤ 64 palette
  colors (median cut or k-means), slight saturation boost so it reads as toy-like.
- Heuristic fallback (no ML / offline / failure): saliency-ish segmentation (border color model +
  GrabCut-lite or flood fill) and a distance-transform "pillow" depth so silhouettes still inflate round.
- `meta.archetype` heuristic from silhouette aspect ratio (tall+narrow -> biped, wide+low -> quadruped,
  compact -> blob); `meta.eyeHint` near the top-front of the silhouette; `meta.thumbnail` = cutout PNG data URL (≤ 160px).
- Progress via `onProgress`, cancel via `AbortSignal`. Model download sizes shown in the message.
- Also own `src/voxel/`: grid helpers (connected components, hole fill, erosion), and
  `src/voxel/mesh.ts`: **greedy-meshed** BufferGeometry from a VoxelModel with per-vertex colors and
  baked ambient occlusion (the avatar module will use it). Expose a stable function signature:
  `buildVoxelGeometry(model: VoxelModel, opts?: { ao?: boolean }): THREE.BufferGeometry` with an extra
  attribute `aVoxel` (vec3, voxel-space coordinate of each vertex) so the avatar can skin it.
- Unit tests for voxelize/mesh/grid helpers on synthetic inputs.

### Living avatar
- `createAvatar(game, model)` per contracts. The creature is a **Jolt soft body lattice**: sample a
  coarse control lattice over the occupied voxels (~4–6 voxels per lattice cell, a few hundred vertices max),
  edge + shear/bend constraints and a volume constraint (pressure/`mPressure` or volume constraints)
  so it is jelly-like but holds its shape. Tune compliance per archetype.
- Render: greedy mesh from `src/voxel/mesh.ts` (`buildVoxelGeometry`; until it exists, write a simple
  local fallback mesher behind the same signature), deformed on the GPU (vertex shader / `onBeforeCompile`)
  or CPU by trilinear interpolation of the lattice cell's 8 vertex positions, using `aVoxel`.
  Must look like crisp voxels that bend, not mush.
- Upright recovery: the creature should "want" to stand: apply gentle torque-like forces on lattice
  vertices toward rest shape orientation when it's on the floor and not grabbed (it wobbles back up after
  a fling, with a little effort animation).
- Locomotion: little hops (crouch-squash anticipation -> impulse on bottom vertices -> stretch in air ->
  squash on landing with `game.burst('dust')`), turning to face its goal. Biped/quadruped archetypes can
  waddle (alternating impulses) instead of hop.
- Googly eyes: two white spheres with black pupils that lag behind with spring physics, blink, track
  `game.pointerWorld` or the camera. Positioned from `meta.eyeHint` or the top-front surface. They ride on the
  deforming surface.
- Brain: small utility-AI / state machine with moods (contracts `Mood`): idle wander, curious (finger
  nearby -> approach and look), happy (after gentle pokes: bounce + `sparkle`), dizzy (after a hard fling
  or spin: wobbly eyes + `stars`), scared (grabbed and shaken), sleepy (no input for 30s -> sleeps, z's; tap wakes).
- Interaction: implement `pick()` against the deformed mesh/lattice; grabbing pins the nearest lattice
  vertices to the finger with a spring (not teleport), so stretching is visible; release keeps velocity.
  Tap = poke impulse at hit point.
- `act()` reactions: jump, wave (side wobble), spin, sleep, wake.
- Stability: clamp velocities, guard against NaNs, reset if it ever leaves the room.
- Reference: `JoltPhysics/Samples/Tests/SoftBody/*` and `Jolt/Physics/SoftBody/*`.

### Mobile UI
- Screens: **Home** (big "Snap a thing" button, "Upload photo", gallery strip, play with Bean the
  demo) -> **Capture** (live camera via `getUserMedia` with shutter + flip, falls back to
  `<input type=file accept=image/* capture=environment>`) -> **Making** (cut-out preview, stage-by-stage
  progress with playful copy, cancel) -> **Play** (full-screen 3D, minimal HUD: back, gallery, action buttons
  jump/wave/spin/sleep, mood bubble, rename) .
- Gallery persisted in IndexedDB (VoxelModel serialized compactly: palette + RLE data + meta). Delete,
  rename, switch creature.
- Look: bright, chunky, friendly; big touch targets (≥ 48px), safe-area insets, no text smaller than 14px,
  portrait-first but survives landscape. One display font (from Google Fonts is fine, with fallback).
  You may read `C:\Users\samue\Desktop\Personal\UsefulRepos\Web Development\ui-ux-pro-max-skill` for guidance.
- `index.html`: viewport-fit=cover, theme color, no zoom, apple-mobile-web-app tags; `public/manifest.webmanifest`
  + icons (SVG/PNG generated by script is fine) + a small service worker (cache-first for app shell,
  network-first for model files is NOT needed: transformers.js caches models itself).
- Owns `mountApp(root)`: creates the game (`createGame`), the room (`createRoom`), and the avatar for the
  current model. Must work when other modules throw (show friendly error, don't white-screen).

## Definition of done (v1)
- `npm run typecheck`, `npm test`, `npm run build` all pass.
- `npm run smoke` (Playwright, Chrome, mobile viewport 390×844): app boots with no console errors, Bean appears
  in the room, a drag on Bean moves it, a synthetic photo (tests/fixtures) goes through the pipeline and spawns
  a creature, screenshots saved to `tests/out/`.
- Stable 60fps on desktop Chrome with one creature; soft body never explodes over a 60s fling torture test.

## Later (not v1)
- Cloud image-to-3D (full 360° shape) plugin behind the same `photoToVoxel` contract.
- Claude vision to name the creature, pick archetype and personality.
- Scenario packs: trampoline park, cannon, storm, kitchen, friend creatures, photo props.
- Capacitor build for App Store / Play Store; Effekseer or three.js VFX upgrades.
