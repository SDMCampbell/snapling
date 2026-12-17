/**
 * createAvatar(game, model): VoxelModel -> living, physically simulated creature.
 *
 *   lattice.ts  coarse control lattice over the voxels (cells, edges, tets, faces)
 *   softbody.ts Jolt soft body for the lattice + allocation-free heap access
 *   motor.ts    per-physics-step driver: animated shape matching, hops, waddle, grab, poke, safety
 *   skin.ts     crisp greedy voxel mesh deformed on the GPU by trilinear lattice skinning
 *   eyes.ts     googly eyes riding the deforming surface
 *   brain.ts    mood state machine (idle/curious/happy/dizzy/scared/sleepy)
 *   tuning.ts   every feel constant
 */
import * as THREE from 'three';
import type { Avatar, CreateAvatar, Game, GrabCandidate, Mood, VoxelModel } from '../core/contracts';
import { buildVoxelGeometry, voxelToLocal } from '../voxel/mesh';
import { Brain } from './brain';
import { computeEyeAnchors, GooglyEyes, type EyeFrame } from './eyes';
import { centerOfMass, rotate } from './frame';
import { SleepZs } from './fx';
import { buildLattice, cornerOffsets, locate, solidBounds, trilinear, type CellCoord, type Lattice } from './lattice';
import { Motor } from './motor';
import { LatticeSkin, prepareSkinnedGeometry } from './skin';
import { createSoftBody, type SoftBody } from './softbody';
import { bodyTuning, MOTION, SIM } from './tuning';

/** Extra handles for dev tools / tests (not part of the contract). */
export interface AvatarDebug {
  lattice: Lattice;
  softBody: SoftBody;
  motor: Motor;
  brain: Brain;
  /** World-space lattice vertex positions (stride 3), refreshed every frame. */
  positions(): Float32Array;
  /** Body up vector (world). */
  up(): THREE.Vector3;
  meshVertexCount: number;
}

export type DebuggableAvatar = Avatar & { readonly debug: AvatarDebug };

const newCell = (): CellCoord => ({ i: 0, j: 0, k: 0, base: 0, u: 0, v: 0, w: 0 });

export const createAvatar: CreateAvatar = (game: Game, model: VoxelModel): DebuggableAvatar => {
  const lat = buildLattice(model, { maxVertices: SIM.maxVertices });
  const tuning = bodyTuning(model.meta.archetype);
  const n = lat.vertexGrid.length;

  // --- rest shape (meters, relative to the mass-weighted rest COM) ---
  const restLocal = new Float32Array(n * 3);
  const v3 = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    voxelToLocal(model, lat.vertexVoxel[i * 3], lat.vertexVoxel[i * 3 + 1], lat.vertexVoxel[i * 3 + 2], v3);
    restLocal[i * 3] = v3.x; restLocal[i * 3 + 1] = v3.y; restLocal[i * 3 + 2] = v3.z;
  }
  const restCom = centerOfMass(restLocal, lat.vertexMass, n, new Float64Array(3));
  const rest = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) rest[i * 3 + a] = restLocal[i * 3 + a] - restCom[a];
  let restBottom = Infinity;
  for (let i = 0; i < n; i++) restBottom = Math.min(restBottom, rest[i * 3 + 1]);

  // --- physics ---
  const sb = createSoftBody(game.physics, lat, rest, tuning, { x: 0, y: -restBottom + 0.01, z: 0 });
  const motor = new Motor(game.physics, sb, rest, tuning);

  // --- render: skinned crisp voxel mesh ---
  const object3d = new THREE.Group();
  object3d.name = `avatar:${model.meta.name}`;
  const rawGeo = buildVoxelGeometry(model, { ao: true, maxMerge: lat.cell });
  const geo = prepareSkinnedGeometry(rawGeo, lat);
  rawGeo.dispose();
  const skin = new LatticeSkin(lat);
  const material = skin.patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0 }));
  const depthMaterial = skin.patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const mesh = new THREE.Mesh(geo, material);
  mesh.customDepthMaterial = depthMaterial;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // positions come from the lattice texture
  mesh.matrixAutoUpdate = false;
  object3d.add(mesh);

  const nGrid = lat.dims[0] * lat.dims[1] * lat.dims[2];
  const gridPos = new Float32Array(nGrid * 3);
  const offs = cornerOffsets(lat);
  const refreshGrid = () => {
    const p = sb.pos;
    for (let i = 0; i < n; i++) {
      const g = lat.vertexGrid[i] * 3;
      gridPos[g] = p[i * 3]; gridPos[g + 1] = p[i * 3 + 1]; gridPos[g + 2] = p[i * 3 + 2];
    }
  };

  // --- eyes & fx ---
  const anchors = computeEyeAnchors(model);
  const eyeR = anchors.radiusVox * model.voxelSize;
  const eyes = new GooglyEyes(eyeR);
  object3d.add(eyes.group);
  const eyeCells: CellCoord[] = [anchors.left, anchors.right].map((p) => locate(lat, p.x, p.y, p.z, newCell()));
  const b = solidBounds(model)!;
  const headCell = locate(lat, (b[0] + b[3] + 1) / 2, b[4] + 1, (b[2] + b[5] + 1) / 2, newCell());
  const height = (b[4] - b[1] + 1) * model.voxelSize;
  const zzz = new SleepZs(Math.max(0.08, height * 0.22));
  object3d.add(zzz.group);

  const frames: [EyeFrame, EyeFrame] = [
    { pos: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1) },
    { pos: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1) },
  ];
  const tp = new Float32Array(3), jac = new Float32Array(9);
  const headPos = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const upArr = [0, 1, 0];
  const position = new THREE.Vector3();
  const com64 = new Float64Array(3);

  const computeHead = (): THREE.Vector3 => {
    trilinear(gridPos, headCell.base, offs, headCell.u, headCell.v, headCell.w, tp);
    return headPos.set(tp[0], tp[1], tp[2]).addScaledVector(up, height * 0.18);
  };

  const brain = new Brain(game, motor, () => computeHead().clone());

  motor.events.onLand = (speed, at, own) => brain.noteLand(speed, at.clone(), own);
  motor.events.onReset = () => console.warn('[avatar] soft body reset (escaped or invalid state)');

  const syncVisual = () => {
    sb.read();
    refreshGrid();
    skin.update(gridPos);
    centerOfMass(sb.pos, sb.mass, n, com64);
    position.set(com64[0], com64[1], com64[2]);
    rotate(motor.q, 0, 1, 0, upArr);
    up.set(upArr[0], upArr[1], upArr[2]);
  };
  syncVisual();

  // --- picking: ray vs the deformed lattice cells' bounding boxes ---
  const box = new THREE.Box3();
  const hit = new THREE.Vector3();
  const pickRay = (ray: THREE.Ray): { distance: number; point: THREE.Vector3 } | null => {
    let best = Infinity;
    const [cx, cy] = lat.cellDims;
    const [nx, ny] = lat.dims;
    for (let o = 0; o < lat.occupiedCells.length; o++) {
      const c = lat.occupiedCells[o];
      const i = c % cx, j = Math.floor(c / cx) % cy, k = Math.floor(c / (cx * cy));
      const base = i + j * nx + k * nx * ny;
      box.makeEmpty();
      for (let q = 0; q < 8; q++) {
        const g = (base + offs[q]) * 3;
        box.expandByPoint(v3.set(gridPos[g], gridPos[g + 1], gridPos[g + 2]));
      }
      box.expandByScalar(0.015);
      if (ray.intersectBox(box, hit)) {
        const d = hit.distanceTo(ray.origin);
        if (d < best) best = d;
      }
    }
    if (!Number.isFinite(best)) return null;
    return { distance: best, point: ray.at(best, new THREE.Vector3()) };
  };

  const unsubTap = game.onTap((e) => {
    const h = pickRay(e.ray);
    if (!h) return;
    motor.poke(h.point, e.ray.direction, 1);
    brain.notePoke(h.point);
  });

  let disposed = false;

  const avatar: DebuggableAvatar = {
    object3d,
    model,
    get mood(): Mood { return brain.mood; },
    get position() { return position; },

    update(dt: number, time: number) {
      if (disposed) return;
      brain.update(dt);
      syncVisual();
      eyes.mode = brain.eyeMode;
      for (let e = 0; e < 2; e++) {
        const cc = eyeCells[e];
        trilinear(gridPos, cc.base, offs, cc.u, cc.v, cc.w, tp, jac);
        frames[e].pos.set(tp[0], tp[1], tp[2]);
        // surface normal = cofactor(J) * (0,0,1) = d/du x d/dv
        const nx = jac[1] * jac[5] - jac[2] * jac[4];
        const ny = jac[2] * jac[3] - jac[0] * jac[5];
        const nz = jac[0] * jac[4] - jac[1] * jac[3];
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-12) frames[e].normal.set(nx / l, ny / l, nz / l);
      }
      eyes.update(dt, time, frames, up, brain.hasLook ? brain.look : null, motor.accel);
      zzz.active = brain.sleeping;
      zzz.update(dt, computeHead());
    },

    pick(ray: THREE.Ray): GrabCandidate | null {
      const h = pickRay(ray);
      if (!h) return null;
      const point = h.point;
      return {
        distance: h.distance,
        begin() {
          motor.beginGrab(point);
          brain.noteGrab();
          let lastT = performance.now();
          const last = point.clone();
          const vel = new THREE.Vector3();
          const prevVel = new THREE.Vector3();
          const raw = new THREE.Vector3();
          return {
            move(target: THREE.Vector3) {
              if (!Number.isFinite(target.x + target.y + target.z)) return;
              const now = performance.now();
              const dt = Math.max(0.004, (now - lastT) / 1000);
              lastT = now;
              raw.subVectors(target, last).divideScalar(dt);
              last.copy(target);
              prevVel.copy(vel);
              vel.lerp(raw, 0.5);
              if (vel.length() > 20) vel.setLength(20);
              brain.noteDrag(prevVel.distanceTo(vel) / dt / 5);
              motor.moveGrab(target, vel);
            },
            release(velocity: THREE.Vector3) {
              motor.endGrab(velocity);
              brain.noteRelease(Math.min(velocity.length(), MOTION.maxReleaseSpeed));
            },
          };
        },
      };
    },

    /** Teleport upright. p.y <= floor height means "standing on the floor at (p.x, p.z)". */
    placeAt(p: THREE.Vector3) {
      motor.teleport(v3.set(p.x, p.y - restBottom, p.z), motor.heading);
      syncVisual();
    },

    act(action) {
      switch (action) {
        case 'jump':
          brain.noteInput();
          motor.hop(Math.sin(motor.heading), Math.cos(motor.heading), MOTION.bigHopUp, 0.25);
          break;
        case 'wave':
          brain.noteInput();
          brain.waved();
          motor.wave();
          break;
        case 'spin':
          brain.noteInput();
          motor.spin();
          break;
        case 'sleep':
          brain.forceSleep();
          break;
        case 'wake':
          brain.wake();
          brain.noteInput();
          break;
      }
    },

    onMoodChange(cb) { return brain.onMoodChange(cb); },

    dispose() {
      if (disposed) return;
      disposed = true;
      unsubTap();
      motor.dispose();
      sb.dispose();
      geo.dispose();
      material.dispose();
      depthMaterial.dispose();
      skin.dispose();
      eyes.dispose();
      zzz.dispose();
      object3d.removeFromParent();
    },

    debug: {
      lattice: lat,
      softBody: sb,
      motor,
      brain,
      positions: () => sb.pos,
      up: () => up,
      meshVertexCount: geo.attributes.position.count,
    },
  };
  return avatar;
};
