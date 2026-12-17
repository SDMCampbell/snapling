/**
 * createAvatar(game, model): VoxelModel -> living, physically simulated creature.
 *
 *   lattice.ts  coarse control lattice over the voxels (cells, edges, tets, faces)
 *   softbody.ts Jolt soft body for the lattice + allocation-free heap access
 *   motor.ts    per-physics-step driver: animated shape matching, hops, waddle, grab, poke, safety
 *   skin.ts     crisp greedy voxel mesh deformed on the GPU by trilinear lattice skinning
 *   eyes.ts     googly eyes riding the deforming surface
 *   brain.ts    mood state machine (idle/curious/happy/dizzy/scared/sleepy/hurt/angry/ko)
 *   damage.ts   beat-up bookkeeping: working voxel copy, knock-offs, bruises, dents
 *   debris.ts   knocked-off voxels as small rigid Jolt cubes
 *   tuning.ts   every feel constant
 */
import * as THREE from 'three';
import type { Avatar, BurstKind, CreateAvatar, Game, GrabCandidate, HitInfo, HitKind, HitResult, Mood, VoxelModel } from '../core/contracts';
import { buildVoxelGeometry, voxelToLocal } from '../voxel/mesh';
import { Brain } from './brain';
import { dentLattice, hitDamage, knockCount, VoxelWear } from './damage';
import { DebrisPool } from './debris';
import { computeEyeAnchors, GooglyEyes, type EyeFrame } from './eyes';
import { centerOfMass, rotate } from './frame';
import { OrbitStars, SleepZs } from './fx';
import { buildLattice, cornerOffsets, locate, solidBounds, trilinear, type CellCoord, type Lattice } from './lattice';
import { Motor } from './motor';
import { LatticeSkin, prepareSkinnedGeometry } from './skin';
import { createSoftBody, type SoftBody } from './softbody';
import { bodyTuning, DAMAGE, HIT, MOTION, SIM } from './tuning';
import { ROOM_HALF } from '../engine/constants';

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
  wear: VoxelWear;
  debris: DebrisPool;
  /** Per lattice vertex visual dent offsets (body-local meters). */
  dent: Float32Array;
  stats: { hits: number; smashes: number; remeshes: number; remeshMs: number; lastRemeshMs: number };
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
  const anchors = computeEyeAnchors(model);
  // Working copy of the voxels (the model passed in is never mutated: the gallery stores it).
  const wear = new VoxelWear(model, lat, [anchors.left, anchors.right].map((p) => ({
    x: p.x, y: p.y, z: p.z, r: anchors.radiusVox + DAMAGE.eyeGuard,
  })));
  const buildGeo = () => {
    const raw = buildVoxelGeometry(wear.model, { ao: true, maxMerge: lat.cell });
    const g = prepareSkinnedGeometry(raw, lat);
    raw.dispose();
    return g;
  };
  const geo0 = buildGeo();
  const skin = new LatticeSkin(lat, wear.tex, [model.size.x, model.size.y, model.size.z]);
  const material = skin.patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0 }));
  const depthMaterial = skin.patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const mesh = new THREE.Mesh(geo0, material);
  mesh.customDepthMaterial = depthMaterial;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // positions come from the lattice texture
  mesh.matrixAutoUpdate = false;
  object3d.add(mesh);

  const nGrid = lat.dims[0] * lat.dims[1] * lat.dims[2];
  const gridPos = new Float32Array(nGrid * 3);
  const offs = cornerOffsets(lat);
  /** Visual-only offsets on top of the simulation: permanent dents (body-local) and angry puff. */
  const dent = new Float32Array(n * 3);
  const dw = [0, 0, 0];
  let puff = 0;
  const refreshGrid = () => {
    const p = sb.pos;
    const cx = com64[0], cy = com64[1], cz = com64[2];
    for (let i = 0; i < n; i++) {
      const g = lat.vertexGrid[i] * 3, ix = i * 3;
      rotate(motor.q, dent[ix], dent[ix + 1], dent[ix + 2], dw);
      gridPos[g] = p[ix] + dw[0] + (p[ix] - cx) * puff;
      gridPos[g + 1] = p[ix + 1] + dw[1] + (p[ix + 1] - cy) * puff;
      gridPos[g + 2] = p[ix + 2] + dw[2] + (p[ix + 2] - cz) * puff;
    }
  };

  // --- eyes & fx ---
  const eyeR = anchors.radiusVox * model.voxelSize;
  const eyes = new GooglyEyes(eyeR);
  object3d.add(eyes.group);
  const eyeCells: CellCoord[] = [anchors.left, anchors.right].map((p) => locate(lat, p.x, p.y, p.z, newCell()));
  const b = solidBounds(model)!;
  const headCell = locate(lat, (b[0] + b[3] + 1) / 2, b[4] + 1, (b[2] + b[5] + 1) / 2, newCell());
  const height = (b[4] - b[1] + 1) * model.voxelSize;
  const zzz = new SleepZs(Math.max(0.08, height * 0.22));
  object3d.add(zzz.group);
  const width = Math.max(b[3] - b[0] + 1, b[5] - b[2] + 1) * model.voxelSize;
  const koStars = new OrbitStars(Math.max(0.12, width * 0.42), Math.max(0.06, height * 0.14));
  object3d.add(koStars.group);
  const debris = new DebrisPool(game, model.voxelSize);
  object3d.add(debris.mesh);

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
    centerOfMass(sb.pos, sb.mass, n, com64);
    refreshGrid();
    skin.update(gridPos);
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

  // ------------------------------------------------------------------ hits & damage
  let damage = 0;
  let flash = 0;
  let meshDirty = false;
  let lastHitAt = -1e9;
  const hitListeners = new Set<(r: HitResult) => void>();
  const stats = { hits: 0, smashes: 0, remeshes: 0, remeshMs: 0, lastRemeshMs: 0 };
  // Optional engine juice (guarded: older engines may lack these).
  const juice = game as Partial<Pick<Game, 'shake' | 'hitStop'>>;
  const fx = (kind: BurstKind, at: THREE.Vector3) => { try { game.burst(kind, at); } catch { /* old engine */ } };
  const shake = (k: number) => { try { juice.shake?.(k); } catch { /* old engine */ } };
  const hitStop = (ms: number) => { try { juice.hitStop?.(ms); } catch { /* old engine */ } };

  const qInv = new Float64Array(4);
  const tA = [0, 0, 0];
  const hv = new THREE.Vector3();
  const vC = newCell();
  const dPos = new THREE.Vector3(), dVel = new THREE.Vector3();
  /** World point -> voxel coordinates (via the nearest lattice vertex and the body rotation). */
  const worldToVoxel = (p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    const P = sb.pos;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = (P[i * 3] - p.x) ** 2 + (P[i * 3 + 1] - p.y) ** 2 + (P[i * 3 + 2] - p.z) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    const q = motor.q;
    qInv[0] = -q[0]; qInv[1] = -q[1]; qInv[2] = -q[2]; qInv[3] = q[3];
    rotate(qInv, p.x - P[bi * 3], p.y - P[bi * 3 + 1], p.z - P[bi * 3 + 2], tA);
    const inv = 1 / model.voxelSize;
    return out.set(lat.vertexVoxel[bi * 3] + tA[0] * inv, lat.vertexVoxel[bi * 3 + 1] + tA[1] * inv, lat.vertexVoxel[bi * 3 + 2] + tA[2] * inv);
  };

  const applyHit = (kind: HitKind, pointIn: THREE.Vector3, dirIn: THREE.Vector3, speed: number, strengthIn: number, impulse: boolean): HitResult | null => {
    if (disposed) return null;
    if (!Number.isFinite(pointIn.x + pointIn.y + pointIn.z + dirIn.x + dirIn.y + dirIn.z + strengthIn)) return null;
    const point = pointIn.clone();
    const direction = dirIn.clone();
    if (direction.lengthSq() < 1e-8) direction.set(point.x - position.x, 0, point.z - position.z).negate();
    if (direction.lengthSq() < 1e-8) direction.set(0, 0, -1);
    direction.normalize();
    const strength = Math.max(0, Math.min(1, strengthIn));
    lastHitAt = performance.now();
    stats.hits++;
    if (kind === 'smash') stats.smashes++;

    if (impulse) motor.hit(point, direction, strength);
    eyes.flinch(strength);
    flash = Math.max(flash, 0.25 + 0.45 * strength);
    brain.noteHit(strength);

    const wasKO = damage >= 1;
    const dealt = wasKO ? 0 : Math.min(1 - damage, hitDamage(kind, strength));
    damage = Math.min(1, damage + dealt);
    brain.damage = damage;
    eyes.damage = damage;

    // --- wear: bruise, dent, knocked-off voxels (centered ~1 voxel inside the surface) ---
    worldToVoxel(point, hv);
    {
      const q = motor.q;
      qInv[0] = -q[0]; qInv[1] = -q[1]; qInv[2] = -q[2]; qInv[3] = q[3];
      rotate(qInv, direction.x, direction.y, direction.z, tA);
      hv.x += tA[0]; hv.y += tA[1]; hv.z += tA[2];
    }
    const bruiseR = DAMAGE.bruiseRadiusMin + (DAMAGE.bruiseRadiusMax - DAMAGE.bruiseRadiusMin) * strength;
    wear.addBruise(hv.x, hv.y, hv.z, bruiseR, DAMAGE.bruiseAmount * (0.35 + 0.65 * strength) * (kind === 'slap' ? 0.6 : 1), Math.random);
    if (strength >= DAMAGE.dentStrength) {
      const cellM = lat.cell * model.voxelSize;
      dentLattice(dent, lat.vertexVoxel, n, hv.x, hv.y, hv.z, tA[0], tA[1], tA[2],
        DAMAGE.dentDepth * cellM * strength, DAMAGE.dentRadius * lat.cell, DAMAGE.dentMax * cellM);
    }
    let voxelsLost = 0;
    const count = knockCount(strength, damage, Math.random());
    if (count > 0) {
      const idx = wear.chooseKnockoff(hv.x, hv.y, hv.z, count, DAMAGE.knockRadius, Math.random);
      const sx = model.size.x, sy = model.size.y;
      for (const i of idx) {
        const x = i % sx, y = Math.floor(i / sx) % sy, z = Math.floor(i / (sx * sy));
        locate(lat, x + 0.5, y + 0.5, z + 0.5, vC);
        trilinear(gridPos, vC.base, offs, vC.u, vC.v, vC.w, tp);
        dPos.set(tp[0], tp[1], tp[2]);
        const out = dVel.copy(dPos).sub(position).setY(0);
        if (out.lengthSq() > 1e-8) out.normalize();
        const sp = DAMAGE.debrisSpeed * (0.5 + strength * 0.8);
        dVel.multiplyScalar(1.4).addScaledVector(direction, sp)
          .add(new THREE.Vector3((Math.random() - 0.5) * 2, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 2));
        debris.spawn(dPos, dVel, model.palette[(wear.model.data[i] || model.data[i]) - 1] ?? 0xffffff);
      }
      voxelsLost = wear.remove(idx).length;
      if (voxelsLost > 0) meshDirty = true;
    }

    const ko = !wasKO && damage >= 1;
    if (ko) {
      brain.setKO(true);
      shake(1);
      fx('stars', computeHead().clone());
    }
    const result: HitResult = { kind, point, direction, speed, strength, damageDealt: dealt, totalDamage: damage, ko, voxelsLost };
    for (const cb of hitListeners) {
      try { cb(result); } catch (err) { console.error('[avatar] onHit listener failed', err); }
    }
    return result;
  };

  // The body slammed into the room on its own (after a throw or a big punch).
  motor.events.onImpact = (speed, point, dir) => {
    const t = (speed - HIT.smashMinSpeed) / (HIT.smashFullSpeed - HIT.smashMinSpeed);
    const strength = 0.12 + 0.88 * Math.max(0, Math.min(1, t));
    const at = point.clone();
    applyHit('smash', at, dir, speed, strength, false);
    fx('impact', at);
    if (at.y < 0.08) fx('dust', at);
    shake(0.25 + 0.6 * strength);
    if (strength > 0.5) hitStop(25 + 55 * strength);
  };

  // Taps poke (boop). A hand punch may arrive for the same click: then the punch wins.
  let pendingTap: { point: THREE.Vector3; dir: THREE.Vector3; at: number } | null = null;
  const unsubTap = game.onTap((e) => {
    const h = pickRay(e.ray);
    if (!h) return;
    pendingTap = { point: h.point, dir: e.ray.direction.clone(), at: performance.now() };
  });

  let disposed = false;
  let bruiseT = 0;

  const avatar: DebuggableAvatar = {
    object3d,
    model,
    get mood(): Mood { return brain.mood; },
    get position() { return position; },

    update(dt: number, time: number) {
      if (disposed) return;
      if (pendingTap) {
        const now = performance.now();
        if (Math.abs(lastHitAt - pendingTap.at) < 200) pendingTap = null;
        else if (now - pendingTap.at > 90) {
          motor.poke(pendingTap.point, pendingTap.dir, 1);
          brain.notePoke(pendingTap.point);
          pendingTap = null;
        }
      }
      brain.update(dt);
      puff = brain.puff;
      skin.uniforms.uFlush.value = brain.flush;
      flash *= Math.exp(-dt * 12);
      skin.uniforms.uFlash.value = flash > 0.01 ? flash : 0;
      bruiseT += dt;
      if (bruiseT > 0.25) { wear.ageBruises(bruiseT); bruiseT = 0; }
      if (wear.texDirty) { wear.texDirty = false; skin.bruiseChanged(); }
      if (meshDirty) {
        meshDirty = false;
        const t0 = performance.now();
        const g = buildGeo();
        mesh.geometry.dispose();
        mesh.geometry = g;
        stats.lastRemeshMs = performance.now() - t0;
        stats.remeshMs += stats.lastRemeshMs;
        stats.remeshes++;
      }
      debris.update(dt);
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
      koStars.active = brain.ko;
      koStars.update(dt, computeHead());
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

    get damage() { return damage; },

    onHit(cb) {
      hitListeners.add(cb);
      return () => { hitListeners.delete(cb); };
    },

    receiveHit(hit: HitInfo): HitResult | null {
      return applyHit(hit.kind, hit.point, hit.direction, hit.speed, hit.strength, hit.kind !== 'smash');
    },

    heal() {
      if (disposed) return;
      damage = 0;
      flash = 0;
      wear.reset();
      skin.bruiseChanged();
      dent.fill(0);
      meshDirty = true;
      debris.clear();
      brain.reset();
      eyes.damage = 0;
      motor.limp = false;
      // stand it up where it is (kept clear of the walls)
      const lim = ROOM_HALF - motor.restRadius - 0.15;
      motor.teleport(v3.set(THREE.MathUtils.clamp(position.x, -lim, lim), -restBottom + 0.01, THREE.MathUtils.clamp(position.z, -lim, lim)), motor.heading);
      syncVisual();
      fx('sparkle', computeHead().clone());
      fx('sparkle', position.clone());
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      unsubTap();
      motor.dispose();
      sb.dispose();
      mesh.geometry.dispose();
      debris.dispose();
      koStars.dispose();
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
      get meshVertexCount() { return mesh.geometry.attributes.position.count; },
      wear,
      debris,
      dent,
      stats,
    },
  };
  return avatar;
};
