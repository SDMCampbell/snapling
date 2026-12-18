# Snapling 2D conversion

Samuel (2026-12-18): "the 3d aspect of it I think is causing some significant issues. Can we shift the ENTIRE game into 2d?"

The 3D version is preserved at tag `v0.2-3d` (branch `master`). This work happens on branch `2d`.
Everything else in `docs/PLAN.md` still applies (pillars, ownership, quality bar, beat-up loop) unless replaced here.

## What 2D means here
- **Side-view room**, like a stage/diorama: floor along the bottom, left and right walls, ceiling. The whole room is
  always fully visible: an **OrthographicCamera** fits the room to the screen (portrait phone, landscape, desktop).
  No orbit, no zoom gestures, no depth. The room's aspect adapts to the screen (wider on desktop, taller on phones)
  and colliders match what is drawn.
- **Flat 2D art** in the same bright pastel toy style: chunky pixel-art creature with a dark outline, flat shapes
  with soft shading, drop shadow onto the floor line / back wall. It should look like a polished 2D mobile game,
  not a 3D scene seen from the side.
- **Physics stays Jolt** (Samuel's chosen engine), constrained to the XY plane at z = 0: rigid bodies use
  `EAllowedDOFs_Plane2D`; the creature's soft body is kept on z = 0 by the avatar (e.g. a 2D lattice, z
  velocity zeroed and z position reset each pre-step). Jolt stays the source of truth for squish, bounce and hits.
- **The creature is the photo, pixelated**: the cutout becomes a 2D pixel grid (`VoxelModel` with `size.z === 1`),
  ~32-48 px on its longest side. No depth model, no guessed back side, much faster to make.
- **The hand is a 2D cartoon glove** drawn exactly at the cursor/finger: open, grip, fist, flat-slap poses.
  No depth ambiguity: what you point at is what you hit.

## Gestures (2D)
| | Mouse | Touch |
|---|---|---|
| Punch | click the creature | tap it |
| Grab & throw | press-drag (or hold 260 ms) on it, release to throw | same |
| Slap | hold the button and swipe through it | swipe through it |
| (removed) | orbit / wheel zoom | two-finger orbit / pinch |

Punch direction in 2D: the hand's recent motion direction if it was moving, otherwise away from the hand's side
of the creature (clicking its left half knocks it right), with a small upward lift so punches juggle it.

## Module work (same owners as before)
- **Engine, room & hand** (`src/engine/**`, `src/room/**`, `src/hand/**`): orthographic camera that fits the room,
  2D room visuals + colliders sized to the screen aspect (re-fit on resize/orientation), Plane2D rigid bodies,
  2D particles (dust, sparkle, stars, impact, debris), shake + hit-stop in 2D, the 2D glove (art + poses +
  punch/slap/grab), input without orbit/zoom. Export the current room bounds (left/right/floor/ceiling) for others.
- **Avatar** (`src/avatar/**`): 2D soft-body lattice on z = 0, bilinear skinning of a flat pixel mesh with a crisp
  outline, 2D googly eyes, all moods, hit reactions, damage (bruises, dents, knocked-off pixels as Plane2D debris
  squares), KO, heal, smash detection against the 2D room bounds. Keep the brain and tuning structure.
- **Capture & pixel model** (`src/capture/**`, `src/voxel/**`): segmentation only (drop depth), crop, pixelate with
  good downsampling (area-average / mode in mask), colour quantise, clean the silhouette (fill holes, drop specks,
  keep largest component, 1-pixel smoothing), `size.z = 1`, eyeHint in 2D, thumbnail. `buildVoxelGeometry` gets a
  2D path (front-face quads only, plus an outline) or a new `buildPixelGeometry` with the same `aVoxel` idea.
  Heuristic fallback must still be excellent. Demo Bean becomes a 2D pixel Bean.
- **UI & audio** (`src/ui/**`, `src/audio/**`, `index.html`, `public/**`): remove look-around/orbit hints and any
  3D-only copy; make the HUD sit around a fully visible room (don't cover the floor where the creature lives);
  portraits/gallery already 2D. Reveal screen shows the pixel creature. Keep sounds, combos, pulp meter, KO, grudge.

## Done when
`npm run typecheck`, `npm test`, `npm run build`, `npm run smoke`, `npm run test:beat` all pass on branch `2d`,
and screenshots at 390×844, 844×390 and 1280×800 look like a polished 2D game.
