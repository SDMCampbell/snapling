# Snapling (working title)

Snap a photo of anything and it becomes a living, squishy voxel creature you can poke, grab and fling.
Mobile web game: Vite + TypeScript, three.js, Jolt physics (WASM soft bodies), on-device ML via transformers.js.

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
```
Module harnesses (run `npx vite` and open the page): `src/engine/dev/`, `src/capture/dev/`, `src/avatar/dev/`.

## Layout
See `docs/PLAN.md` for the plan, pillars and module specs, and `src/core/contracts.ts` for the shared interfaces.

| Folder | What it does |
|---|---|
| `src/engine`, `src/room` | renderer, fixed-step Jolt world, touch input (grab/fling/orbit/pinch), particles, the blank room |
| `src/capture`, `src/voxel` | photo -> cutout (ISNet) -> depth (Depth Anything v2) -> solid voxel model; greedy mesher with AO; offline heuristic fallback |
| `src/avatar` | soft-body lattice creature, GPU skinning, googly eyes, moods/brain, upright recovery (tuning in `tuning.ts`) |
| `src/ui` | screens, camera, gallery (IndexedDB), PWA |

## Known decisions pending
- **Segmentation model license:** default `onnx-community/ISNet-ONNX` is AGPL-3.0 per its model card. Fine for a prototype;
  for a commercial release swap to an Apache/MIT model (`ML_DEFAULTS` in `src/capture/ml.ts`).
- **First-run download:** ~107 MB on WebGPU (fp16, fast), ~71 MB on WASM (q8). Cached after the first creature.
