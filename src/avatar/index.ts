/**
 * createAvatar(game, model): 2D pixel picture -> living, physically simulated squishy creature.
 *
 *   lattice.ts  coarse 2D control lattice over the pixels (quad cells, structural/shear/bend edges)
 *   softbody.ts Jolt soft-body sheet on z = 0 + allocation-free heap access
 *   motor.ts    per-physics-step driver: animated shape matching, area preservation, hops, waddle,
 *               grab, poke, hits, smash detection, upright recovery (rotation about Z), safety
 *   skin.ts     crisp per-pixel quads + dark outline, bent on the GPU by bilinear lattice skinning
 *   eyes.ts     2D googly eyes riding the deforming lattice
 *   brain.ts    mood state machine (idle/curious/happy/dizzy/scared/sleepy/hurt/angry/ko)
 *   damage.ts   beat-up bookkeeping: working pixel copy, knock-offs, bruises, soot, welts, dents
 *   status.ts   lingering tool effects (wet / charged / flattened / scorched)
 *   debris.ts   knocked-off pixels as small rigid Plane2D Jolt squares
 *   room.ts     live room bounds (follow the screen aspect)
 *   tuning.ts   every feel constant
 */
import * as THREE from 'three';
import type { Avatar, AvatarStatus, BurstKind, CreateAvatar, GadgetTreatment, Game, GrabCandidate, HitInfo, HitKind, HitResult, ImpactFrameOptions, Mood, ToolId, VoxelModel } from '../core/contracts';
import { Brain } from './brain';
import { dentLattice, knockCount, PixelWear, toolDamage } from './damage';
import { DebrisPool } from './debris';
import { computeEyeAnchors, GooglyEyes, type EyeFrame } from './eyes';
import { centerOfMass } from './frame';
import { OrbitStars, SleepZs } from './fx';
import { bilinear, buildLattice, locate, newCell, pixelBounds, toPixels, type CellCoord, type Lattice } from './lattice';
import { Motor } from './motor';
import { getRoomBounds, onRoomBoundsChange } from './room';
import { buildPixelGeometry, LatticeSkin } from './skin';
import { createSoftBody, type SoftBody } from './softbody';
import { flatScale, StatusFx } from './status';
import { bodyTuning, DAMAGE, FIGHT, HIT, LOOK, MOTION, SIM, TOOLS } from './tuning';
import { TEMPERS, temperOf } from '../core/temper';

/** Extra handles for dev tools / tests (not part of the contract). */
export interface AvatarDebug {
  lattice: Lattice;
  softBody: SoftBody;
  motor: Motor;
  brain: Brain;
  /** World-space lattice vertex positions (stride 3), refreshed every frame. */
  positions(): Float32Array;
  meshVertexCount: number;
  wear: PixelWear;
  debris: DebrisPool;
  /** Per lattice vertex visual dent offsets (body-local meters, stride 2). */
  dent: Float32Array;
  /** World point -> pixel coordinates on the deformed body (or null if not over it). */
  worldToPixel(x: number, y: number): { x: number; y: number } | null;
  stats: { hits: number; smashes: number; remeshes: number; remeshMs: number; lastRemeshMs: number; boundsClamps: number; zaps: number; shorts: number; homeRuns: number };
  /** Live (mutable) status object. */
  statusFx: StatusFx;
  /** Where the eyes were placed (pixel space; left = creature's left = +X) and their radius in pixels. */
  eyes: { left: { x: number; y: number }; right: { x: number; y: number }; radiusPx: number };
}

export type DebuggableAvatar = Avatar & { readonly debug: AvatarDebug };

/** Finger tolerance around the silhouette for picking (m). */
/** The first smash after a cannon shot deals this many times a normal smash (about a sixth of the bar). */
const CANNON_SMASH = 3;
const PICK_MARGIN = 0.03;

export const createAvatar: CreateAvatar = (game: Game, model: VoxelModel): DebuggableAvatar => {
  const pixels = toPixels(model); // a copy: the model passed in is never mutated
  const pb = pixelBounds(pixels);
  if (!pb) throw new Error('createAvatar: the model has no pixels');
  const lat = buildLattice(pixels, { maxVertices: SIM.maxVertices });
  const tuning = bodyTuning(model.meta.archetype);
  const n = lat.vertexGrid.length;
  const s = model.voxelSize;
  const W = pixels.w;
  const nx = lat.dims[0];
  const cellM = lat.cell * s;

  // --- rest shape (meters, relative to the mass-weighted rest COM) ---
  const restLocal = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    restLocal[i * 3] = (lat.vertexPix[i * 2] - W / 2) * s;
    restLocal[i * 3 + 1] = lat.vertexPix[i * 2 + 1] * s;
  }
  const restCom = centerOfMass(restLocal, lat.vertexMass, n, new Float64Array(3));
  const rest = new Float32Array(n * 3);
  let restBottom = Infinity;
  for (let i = 0; i < n; i++) {
    rest[i * 3] = restLocal[i * 3] - restCom[0];
    rest[i * 3 + 1] = restLocal[i * 3 + 1] - restCom[1];
    restBottom = Math.min(restBottom, rest[i * 3 + 1]);
  }

  // --- physics ---
  const bounds = getRoomBounds;
  const B0 = bounds();
  const sb = createSoftBody(game.physics, lat, rest, tuning, { x: (B0.left + B0.right) / 2, y: B0.floor - restBottom + 0.01 }, () => bounds().floor);
  const motor = new Motor(game.physics, sb, rest, tuning, lat.quads, bounds, cellM);

  // --- render: skinned crisp pixel mesh ---
  const object3d = new THREE.Group();
  object3d.name = `avatar:${model.meta.name}`;
  const anchors = computeEyeAnchors(model, pixels);
  const wear = new PixelWear(pixels, lat, [anchors.left, anchors.right].map((p) => ({ x: p.x, y: p.y, r: anchors.radiusPx + DAMAGE.eyeGuard })));
  const buildGeo = () => buildPixelGeometry(wear.pixels, model.palette, lat, s);
  const skin = new LatticeSkin(lat, wear.tex, pixels.w, pixels.h, [pb[1], pb[3] - pb[1] + 1]);
  const material = skin.patch(new THREE.MeshBasicMaterial({ vertexColors: true }));
  const mesh = new THREE.Mesh(buildGeo(), material);
  mesh.frustumCulled = false; // positions come from the lattice texture
  mesh.matrixAutoUpdate = false;
  object3d.add(mesh);
  // the mesh is skinned on the GPU (its geometry bounds mean nothing): impact frames ask for the real box
  object3d.userData.worldBounds = (out: THREE.Box3) => {
    const hw = (model.size.x * s) / 2, hh = (model.size.y * s) / 2;
    out.min.set(position.x - hw, position.y - hh, -1);
    out.max.set(position.x + hw, position.y + hh, 1);
    return out;
  };

  // floor shadow (a soft dark ellipse on the floor line; shrinks as the creature rises)
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: LOOK.shadow, depthWrite: false });
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 32), shadowMat);
  shadow.renderOrder = -1;
  object3d.add(shadow);

  const nGrid = lat.dims[0] * lat.dims[1];
  const gridPos = new Float32Array(nGrid * 3);
  /** Visual-only offsets on top of the simulation: permanent dents (body-local) and angry puff. */
  const dent = new Float32Array(n * 2);
  const com64 = new Float64Array(3);
  let puff = 0;
  const refreshGrid = () => {
    const p = sb.pos;
    const cx = com64[0], cy = com64[1];
    const cs = Math.cos(motor.angle), sn = Math.sin(motor.angle);
    for (let i = 0; i < n; i++) {
      const g = lat.vertexGrid[i] * 3, ix = i * 3;
      const dx = dent[i * 2], dy = dent[i * 2 + 1];
      gridPos[g] = p[ix] + cs * dx - sn * dy + (p[ix] - cx) * puff;
      gridPos[g + 1] = p[ix + 1] + sn * dx + cs * dy + (p[ix + 1] - cy) * puff;
      gridPos[g + 2] = 0;
    }
  };

  // --- eyes & fx ---
  const eyes = new GooglyEyes(anchors.radiusPx * s);
  object3d.add(eyes.group);
  const eyeCells: CellCoord[] = [anchors.left, anchors.right].map((p) => locate(lat, p.x, p.y, newCell()));
  const headCell = locate(lat, (pb[0] + pb[2] + 1) / 2, pb[3] + 1, newCell());
  const height = (pb[3] - pb[1] + 1) * s;
  const width = (pb[2] - pb[0] + 1) * s;
  const zzz = new SleepZs(Math.max(0.08, height * 0.22));
  object3d.add(zzz.group);
  const koStars = new OrbitStars(Math.max(0.12, width * 0.42), Math.max(0.06, height * 0.14));
  object3d.add(koStars.group);
  const debris = new DebrisPool(game, s);
  object3d.add(debris.group);

  const frames: [EyeFrame, EyeFrame] = [
    { pos: new THREE.Vector3(), angle: 0, sx: 1, sy: 1 },
    { pos: new THREE.Vector3(), angle: 0, sx: 1, sy: 1 },
  ];
  const tp = new Float32Array(3), jac = new Float32Array(4);
  const headPos = new THREE.Vector3();
  const position = new THREE.Vector3();

  const computeHead = (): THREE.Vector3 => {
    bilinear(gridPos, headCell.base, nx, headCell.u, headCell.v, tp);
    const a = motor.angle;
    return headPos.set(tp[0] - Math.sin(a) * height * 0.18, tp[1] + Math.cos(a) * height * 0.18, 0);
  };

  const brain = new Brain(game, motor, () => computeHead().clone(), bounds);
  brain.temper = TEMPERS[temperOf(model)];
  const status = new StatusFx();
  brain.status = status;
  motor.events.onLand = (speed, at, own) => brain.noteLand(speed, at.clone(), own);
  motor.events.onReset = () => console.warn('[avatar] soft body reset (escaped or invalid state)');

  const syncVisual = () => {
    sb.read();
    centerOfMass(sb.pos, sb.mass, n, com64);
    refreshGrid();
    skin.update(gridPos);
    position.set(com64[0], com64[1], 0);
  };
  syncVisual();

  // --- world point <-> pixel coordinates on the deformed lattice (inverse bilinear) ---
  const pixOut = { x: 0, y: 0, outside: 0 };
  /** Pixel coordinates of world (x, y): the best occupied cell; outside = distance (cells) outside it. */
  const invert = (x: number, y: number, marginM: number): typeof pixOut | null => {
    let best = Infinity;
    const [cdx] = lat.cellDims;
    for (let o = 0; o < lat.occupiedCells.length; o++) {
      const c = lat.occupiedCells[o];
      const i = c % cdx, j = Math.floor(c / cdx);
      const base = i + j * nx;
      const a = base * 3, b = (base + 1) * 3, cc = (base + nx) * 3, d = (base + nx + 1) * 3;
      const x0 = Math.min(gridPos[a], gridPos[b], gridPos[cc], gridPos[d]) - marginM;
      const x1 = Math.max(gridPos[a], gridPos[b], gridPos[cc], gridPos[d]) + marginM;
      const y0 = Math.min(gridPos[a + 1], gridPos[b + 1], gridPos[cc + 1], gridPos[d + 1]) - marginM;
      const y1 = Math.max(gridPos[a + 1], gridPos[b + 1], gridPos[cc + 1], gridPos[d + 1]) + marginM;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      let u = 0.5, v = 0.5;
      for (let it = 0; it < 8; it++) {
        bilinear(gridPos, base, nx, u, v, tp, jac);
        const rx = tp[0] - x, ry = tp[1] - y;
        const det = jac[0] * jac[3] - jac[2] * jac[1];
        if (Math.abs(det) < 1e-12) break;
        u -= (jac[3] * rx - jac[2] * ry) / det;
        v -= (-jac[1] * rx + jac[0] * ry) / det;
        if (!Number.isFinite(u + v)) { u = v = 0.5; break; }
      }
      const out = Math.max(0, -u, u - 1, -v, v - 1);
      if (out < best) {
        best = out;
        pixOut.x = lat.origin[0] + (i + u) * lat.cell;
        pixOut.y = lat.origin[1] + (j + v) * lat.cell;
        pixOut.outside = out;
        if (out === 0) break;
      }
    }
    return Number.isFinite(best) && best * cellM <= marginM + 1e-6 ? pixOut : null;
  };
  /** Is there a (current) pixel within r pixels of pixel point (px, py)? */
  const solidNear = (px: number, py: number, r: number): boolean => {
    const R = Math.ceil(r);
    const fx = Math.floor(px), fy = Math.floor(py);
    for (let y = fy - R; y <= fy + R; y++) for (let x = fx - R; x <= fx + R; x++) {
      if (!wear.solid(x, y)) continue;
      const dx = Math.max(x - px, 0, px - (x + 1)), dy = Math.max(y - py, 0, py - (y + 1));
      if (dx * dx + dy * dy <= r * r) return true;
    }
    return false;
  };
  /** World point -> pixel coordinates (always succeeds: falls back to the nearest lattice vertex). */
  const worldToPixelAny = (p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    const hit = invert(p.x, p.y, cellM);
    if (hit) return out.set(hit.x, hit.y, 0);
    const P = sb.pos;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = (P[i * 3] - p.x) ** 2 + (P[i * 3 + 1] - p.y) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    const cs = Math.cos(-motor.angle), sn = Math.sin(-motor.angle);
    const dx = p.x - P[bi * 3], dy = p.y - P[bi * 3 + 1];
    return out.set(lat.vertexPix[bi * 2] + (cs * dx - sn * dy) / s, lat.vertexPix[bi * 2 + 1] + (sn * dx + cs * dy) / s, 0);
  };

  /** Ray (from the ortho camera) -> point on z = 0 over the creature, or null. */
  const pickRay = (ray: THREE.Ray): { distance: number; point: THREE.Vector3 } | null => {
    const dz = ray.direction.z;
    const t = Math.abs(dz) > 1e-6 ? -ray.origin.z / dz : 0;
    if (t < 0) return null;
    const point = ray.at(t, new THREE.Vector3());
    point.z = 0;
    if (!onBody(point.x, point.y) && !enclosed(point.x, point.y)) return null;
    return { distance: t, point };
  };
  /** Is the world point (x, y) on the creature's pixels (with the pick margin)? */
  const onBody = (x: number, y: number): boolean => {
    const h = invert(x, y, PICK_MARGIN);
    return !!h && solidNear(h.x, h.y, 0.5 + PICK_MARGIN / s);
  };
  /**
   * Hollow and ring-shaped creatures (headphones, a donut, a stool's legs): a point in a gap the
   * body wraps around counts as on it, the way a person taps "the middle". Looks out in four
   * directions; the body must be there within about half its size in at least three.
   */
  const enclosed = (x: number, y: number): boolean => {
    const P = sb.pos;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { const px = P[i * 3], py = P[i * 3 + 1]; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const reach = 0.55 * Math.max(width, height), step = Math.max(s, cellM * 0.4);
    let sides = 0;
    for (let d = 0; d < 4; d++) {
      const dx = d === 0 ? 1 : d === 1 ? -1 : 0, dy = d === 2 ? 1 : d === 3 ? -1 : 0;
      for (let k = step; k <= reach; k += step) {
        if (onBody(x + dx * k, y + dy * k)) { sides++; break; }
      }
      if (sides + (3 - d) < 3) return false; // can't reach three any more
    }
    return sides >= 3;
  };

  // ------------------------------------------------------------------ hits & damage
  let damage = 0;
  let flash = 0;
  let meshDirty = false;
  let lastHitAt = -1e9;
  const hitListeners = new Set<(r: HitResult) => void>();
  const stats = { hits: 0, smashes: 0, remeshes: 0, remeshMs: 0, lastRemeshMs: 0, boundsClamps: 0, zaps: 0, shorts: 0, homeRuns: 0 };
  // tool state
  let zapLastAt = -1e9;      // performance.now() of the last taser tick
  let zapContact = 0;        // seconds of continuous zapping (scorch builds after a while)
  let shortCool = 0;         // s until the next short circuit may fire
  let batT = 0;              // s left in which a hard wall/ceiling smash counts as a home run
  let cannonT = 0;           // s left in which the next smash is a cannon-shot smash
  let cannonArmed = false;   // the smash being applied right now is the cannon shot
  let gadgetMul = 1;         // a room gadget's blow (treat): its smash counts this many times (the press: x3, like the cannon)
  let launchTool: ToolId = 'hand';
  let launchT = 0;           // smashes within this window carry launchTool
  const fxLast: Partial<Record<BurstKind, number>> = {};
  /** A burst at most every `gap` seconds per kind (per-tick tools would flood the particles). */
  const fxThrottled = (kind: BurstKind, at: THREE.Vector3, gap: number) => {
    const now = performance.now() / 1000;
    if (now - (fxLast[kind] ?? -1e9) < gap) return;
    fxLast[kind] = now;
    fx(kind, at);
  };
  // Engine juice (guarded: a missing or throwing engine hook never breaks the creature).
  const juice = game as Partial<Pick<Game, 'shake' | 'hitStop' | 'impactFrame'>>;
  const fx = (kind: BurstKind, at: THREE.Vector3) => { try { game.burst(kind, at); } catch { /* engine */ } };
  const shake = (k: number) => { try { juice.shake?.(k); } catch { /* engine */ } };
  const hitStop = (ms: number) => { try { juice.hitStop?.(ms); } catch { /* engine */ } };
  /** The creature's own big moments (home run, short circuit, counter) get an impact frame of it. */
  const impactFrame = (opts: Omit<ImpactFrameOptions, 'subjects'>) => {
    try { juice.impactFrame?.({ ...opts, subjects: [object3d] }); } catch { /* engine */ }
  };

  const hv = new THREE.Vector3();
  const vC = newCell();
  const dPos = new THREE.Vector3(), dVel = new THREE.Vector3();

  /** Spawn knocked-off pixels around pixel point (hx, hy); returns how many came off. */
  const knockOff = (hx: number, hy: number, count: number, strength: number, direction: THREE.Vector3, point: THREE.Vector3): number => {
    if (count <= 0) return 0;
    const idx = wear.chooseKnockoff(hx, hy, count, DAMAGE.knockRadius, Math.random);
    const floorY = bounds().floor;
    for (const i of idx) {
      const x = i % W, y = Math.floor(i / W);
      locate(lat, x + 0.5, y + 0.5, vC);
      bilinear(gridPos, vC.base, nx, vC.u, vC.v, tp);
      dPos.set(tp[0], tp[1], 0);
      const out = dVel.copy(dPos).sub(position);
      if (out.lengthSq() > 1e-8) out.normalize();
      const sp = DAMAGE.debrisSpeed * (0.5 + strength * 0.8);
      dVel.multiplyScalar(1.4).addScaledVector(direction, sp);
      dVel.x += (Math.random() - 0.5) * 2;
      dVel.y += 1.5 + Math.random() * 2.5;
      debris.spawn(dPos, dVel, model.palette[pixels.data[i] - 1] ?? 0xffffff, floorY);
    }
    const lost = wear.remove(idx).length;
    if (lost > 0) { meshDirty = true; fx('debris', point); }
    return lost;
  };

  const upDir = new THREE.Vector3(0, 1, 0);

  /**
   * Every hit, by kind and tool (cartoon slapstick, no gore):
   *   punch / slap   hand (boxing gloves: more damage, much bigger knockback)
   *   whack          mallet: pancake (status.flattened), springs back; bat: launch + spin (home runs);
   *                  pan: BONK, spiral eyes + stars, a broad flat dent
   *   zap            taser tick (~10/s): rigid jitter, flashing, charge, soot after a while;
   *                  wet -> short circuit (x2.5 damage, big sparks, dries a little)
   *   splash         wet (darker + glints, drips, shivers, sluggish hops, soggy when soaked)
   *   whip           rag snap: stinging welt (fades to a bruise), a yelp jump, a little wet
   *   tickle         no damage: giggles, squirms, melts anger
   *   smash          the body hit the room (after a throw / launch); carries the launching tool
   * Every call fires onHit (per-tick zaps / splashes / tickles included, not coalesced).
   */
  const applyHit = (kind: HitKind, pointIn: THREE.Vector3, dirIn: THREE.Vector3, speed: number, strengthIn: number, impulse: boolean, toolIn: ToolId): HitResult | null => {
    if (disposed) return null;
    if (!Number.isFinite(pointIn.x + pointIn.y + dirIn.x + dirIn.y + strengthIn)) return null;
    const tool: ToolId = toolIn ?? 'hand';
    const point = new THREE.Vector3(pointIn.x, pointIn.y, 0);
    const direction = new THREE.Vector3(dirIn.x, dirIn.y, 0);
    // the mallet and the Sky Anvil squash it flat (a pancake) instead of knocking it away
    const mallet = kind === 'whack' && (tool === 'mallet' || tool === 'anvil');
    // 2D rule: no usable direction -> away from the side the hit came from; blows always juggle a bit
    if (direction.lengthSq() < 1e-6) direction.set(mallet ? 0 : Math.sign(position.x - point.x) || 1, mallet ? -1 : 0, 0);
    direction.normalize();
    const lifts = kind === 'punch' || kind === 'slap' || kind === 'whip' || (kind === 'whack' && !mallet);
    if (lifts && direction.y < HIT.minLift) { direction.y = HIT.minLift; direction.normalize(); }
    const strength = Math.max(0, Math.min(1, strengthIn));
    const now = performance.now();
    lastHitAt = now;
    stats.hits++;
    if (kind === 'smash') stats.smashes++;
    const wasKO = damage >= 1;

    // --- its guard is up (winding up to fight back): the blow bounces off, no damage ---
    if (!wasKO && brain.guardHit(kind, tool) === 'block') {
      if (impulse) motor.hit(point, direction, strength * FIGHT.blockKnock);
      fx('sparkle', point);
      shake(0.12);
      hitStop(25);
      const blocked: HitResult = { kind, point, direction, speed, strength, tool, damageDealt: 0, totalDamage: damage, ko: false, voxelsLost: 0, blocked: true };
      for (const cb of hitListeners) {
        try { cb(blocked); } catch (err) { console.error('[avatar] onHit listener failed', err); }
      }
      return blocked;
    }

    // --- per-kind reactions & physics ---
    let zapDt = 0.1;
    let shorted = false;
    switch (kind) {
      case 'zap': {
        stats.zaps++;
        const gap = (now - zapLastAt) / 1000;
        if (gap > 0.3) { zapDt = 0.1; zapContact = 0; if (!wasKO) brain.noteHit(0.3); } // a new zapping session counts once
        else zapDt = Math.min(TOOLS.zapMaxTick, gap);
        zapLastAt = now;
        zapContact += zapDt;
        status.addCharge(TOOLS.chargeRate * zapDt);
        if (!wasKO) brain.noteZap();
        if (status.wet >= TOOLS.zapWetMin && shortCool <= 0) {
          shorted = true;
          shortCool = TOOLS.shortCooldown;
          stats.shorts++;
          flash = 1;
          for (let k = 0; k < 3; k++) fx('spark', point);
          fx('spark', computeHead().clone());
          fx('impact', point);
          shake(0.55);
          hitStop(60);
          impactFrame({ point, intensity: 0.6, palette: 'electric', frames: 2, direction });
          motor.hit(point, upDir, 0.35);
        } else fxThrottled('spark', point, 0.2);
        break;
      }
      case 'splash':
        status.addWet(TOOLS.splashWetFloor + TOOLS.splashWet * strength);
        fxThrottled('splash', point, 0.15);
        if (status.wet > 0.3) brain.noteInput();
        break;
      case 'tickle':
        brain.noteTickle();
        fxThrottled('feather', point, 0.2);
        motor.boing((Math.random() < 0.5 ? -1 : 1) * 1.6);
        break;
      case 'whip':
        if (impulse) {
          motor.hit(point, direction, strength * 0.5);
          motor.hit(position, upDir, TOOLS.whipYelp * (0.5 + 0.5 * strength)); // yelp!
        }
        status.addWet(TOOLS.whipWet);
        eyes.flinch(strength);
        flash = Math.max(flash, 0.2 + 0.3 * strength);
        brain.noteHit(strength);
        fxThrottled('splash', point, 0.1);
        break;
      case 'whack':
        if (mallet) {
          if (impulse) motor.slam(TOOLS.malletSlam * (0.5 + 0.5 * strength));
          status.flatten(Math.min(1, 0.45 + 0.65 * strength));
          eyes.flinch(0.05); // eyes stay open: squished googly eyes read better than shut ones
          shake(0.3 + 0.5 * strength);
          hitStop(30 + 50 * strength);
          fx('impact', point);
          if (position.y < bounds().floor + motor.size * 2.5) fx('dust', new THREE.Vector3(position.x, bounds().floor, 0));
        } else if (tool === 'bat') {
          const spin = -Math.sign(direction.x || 1) * TOOLS.batSpin * (0.4 + 0.6 * strength);
          if (impulse) motor.hit(point, direction, strength, TOOLS.batLaunch, spin);
          batT = TOOLS.batWindow;
          eyes.flinch(strength);
          shake(0.35 + 0.45 * strength);
          hitStop(40 + 60 * strength);
          fx('impact', point);
        } else if (tool === 'express') {
          // hit by the train: no shove of its own (the cowcatcher carries it off), stars and spiral eyes
          eyes.flinch(strength);
          fx('stars', computeHead().clone());
          fx('impact', point);
          shake(0.4 + 0.5 * strength);
          hitStop(40 + 60 * strength);
        } else {
          // frying pan (or any other blunt thing): BONK (spiral eyes via brain.noteBonk below)
          if (impulse) motor.hit(point, direction, strength * 0.6);
          eyes.flinch(0.2);
          fx('stars', computeHead().clone());
          fx('impact', point);
          shake(0.3 + 0.4 * strength);
          hitStop(35 + 50 * strength);
        }
        flash = Math.max(flash, 0.3 + 0.5 * strength);
        brain.noteHit(strength);
        if (mallet) brain.noteSquash();
        else if (tool !== 'bat') brain.noteBonk();
        break;
      default: // punch, slap, smash
        // a banana peel: its feet shoot out along the hit and it flips backward
        if (impulse && tool === 'peel') {
          motor.hit(point, direction, TOOLS.peelPush + TOOLS.peelPushSpeed * strength, TOOLS.peelKnock, Math.sign(direction.x || 1) * TOOLS.peelSpin * (0.7 + 0.3 * strength));
          if (strength >= 0.8 && !wasKO) brain.noteSpin(TOOLS.peelDizzy);
        } else if (impulse) motor.hit(point, direction, strength, tool === 'boxing' ? TOOLS.boxingKnock : tool === 'overkill' ? TOOLS.overkillKnock : tool === 'slingshot' ? TOOLS.slingKnock : tool === 'blackhole' ? TOOLS.blackholeKnock : 1);
        eyes.flinch(strength);
        flash = Math.max(flash, 0.25 + 0.45 * strength);
        brain.noteHit(strength, kind);
    }
    if (kind !== 'smash' && (kind === 'punch' || kind === 'slap' || kind === 'whack' || kind === 'whip')) { launchTool = tool; launchT = 3; }

    // COUNTER (hit while it was winding up to lunge): a big bonus and a show.
    const counter = brain.takeCounter() && !wasKO;
    if (counter) {
      fx('stars', computeHead().clone());
      fx('impact', point);
      shake(0.7);
      hitStop(110);
      flash = 1;
      impactFrame({ point, intensity: 0.8, palette: 'red', sequence: ['lines', 'urchin', 'cross'], direction });
    }
    const cannonHit = kind === 'smash' && cannonArmed;
    if (cannonHit) cannonArmed = false;
    const dealt = wasKO ? 0 : Math.min(1 - damage, toolDamage(kind, tool, strength, status.wet, zapDt) * (counter ? FIGHT.counterDamage : 1) * (cannonHit ? CANNON_SMASH : 1) * gadgetMul);
    damage = Math.min(1, damage + dealt);
    brain.damage = damage;
    eyes.damage = damage;
    if (shorted) status.addWet(-TOOLS.shortDry);

    // --- wear: bruise / welt / soot, dent, knocked-off pixels (centered ~1 pixel inside the edge) ---
    let voxelsLost = 0;
    const marks = kind !== 'splash' && kind !== 'tickle';
    if (marks) {
      worldToPixelAny(point, hv);
      const ca = Math.cos(-motor.angle), sa = Math.sin(-motor.angle);
      const ldx = ca * direction.x - sa * direction.y, ldy = sa * direction.x + ca * direction.y; // body-local
      hv.x += ldx; hv.y += ldy;
      if (kind === 'zap') {
        if (zapContact > TOOLS.scorchAfter || shorted) {
          const amt = TOOLS.scorchRate * zapDt * (shorted ? 4 : 1);
          wear.addSoot(hv.x, hv.y, TOOLS.scorchRadius * (shorted ? 1.5 : 1), amt, Math.random);
          status.addScorch(amt * 0.25);
        }
      } else {
        const bruiseR = DAMAGE.bruiseRadiusMin + (DAMAGE.bruiseRadiusMax - DAMAGE.bruiseRadiusMin) * strength;
        const bk = kind === 'slap' ? 0.6 : kind === 'whip' ? 0.35 : mallet ? 0.7 : kind === 'whack' ? 1.15 : 1;
        wear.addBruise(hv.x, hv.y, bruiseR * (kind === 'whack' && tool === 'pan' ? 1.3 : 1), DAMAGE.bruiseAmount * (0.35 + 0.65 * strength) * bk, Math.random);
        if (kind === 'whip') wear.addWelt(hv.x, hv.y, TOOLS.weltRadius * (0.7 + 0.6 * strength), Math.random);
        if (strength >= DAMAGE.dentStrength && !mallet) {
          const pan = kind === 'whack' && tool === 'pan';
          dentLattice(dent, lat.vertexPix, n, hv.x, hv.y, ldx, ldy,
            DAMAGE.dentDepth * cellM * strength * (pan ? TOOLS.panDent : 1), DAMAGE.dentRadius * lat.cell * (pan ? 1.6 : 1), DAMAGE.dentMax * cellM * (pan ? 1.3 : 1));
        }
        let count = knockCount(strength, damage, Math.random());
        if (mallet && strength > 0.6) count = Math.max(count, 2 + Math.floor(Math.random() * 3)); // pixels pop off big pancakes
        if (kind === 'whip') count = Math.min(count, 1);
        voxelsLost = knockOff(hv.x, hv.y, count, strength, direction, point);
      }
    }

    const ko = !wasKO && damage >= 1;
    if (ko) {
      brain.setKO(true);
      shake(1);
      fx('stars', computeHead().clone());
    }
    const result: HitResult = { kind, point, direction, speed, strength, tool, damageDealt: dealt, totalDamage: damage, ko, voxelsLost };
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
    // a bat launch slamming hard into a wall or the ceiling: HOME RUN
    // (dir = the collision's push on the body: mostly +y for the floor, sideways for walls, -y for the ceiling)
    const homeRun = batT > 0 && speed >= TOOLS.homeRunSpeed && dir.y < 0.6;
    // fired out of the cannon: the first thing it hits is a full-strength smash (x3 damage, see CANNON_SMASH)
    const cannonShot = cannonT > 0;
    if (cannonShot) { cannonT = 0; cannonArmed = true; }
    applyHit('smash', at, dir, speed, cannonShot ? Math.max(strength, 0.95) : homeRun ? Math.max(strength, 0.85) : strength, false, launchT > 0 ? launchTool : 'hand');
    cannonArmed = false;
    if (cannonShot) {
      fx('stars', at); fx('debris', at); shake(1); hitStop(120);
      // the cannonball (it) hits the wall: a white-out streaking in along its flight
      impactFrame({ point: at, intensity: 0.95, palette: 'red', sequence: ['lines', 'cross', 'beam', 'tint'], direction: dir.clone().negate(), hold: 1.05 });
    }
    fx('impact', at);
    if (homeRun) {
      stats.homeRuns++;
      batT = 0;
      fx('stars', at);
      fx('sparkle', at);
      shake(1);
      hitStop(110);
      // the ball (it) hits the stands: the longest sequence, gold, the beam streaking in along its flight;
      // the call pops up right after
      impactFrame({ point: at, intensity: 1, palette: 'gold', sequence: ['lines', 'urchin', 'cross', 'lines', 'beam', 'tint'], direction: dir.clone().negate(), word: 'HOME RUN!', hold: 1.2 });
    }
    if (at.y < bounds().floor + 0.08) fx('dust', at);
    shake(0.25 + 0.6 * strength);
    if (strength > 0.5) hitStop(25 + 55 * strength);
  };

  // Taps poke (boop). A hand punch may arrive for the same click: then the punch wins.
  let pendingTap: { point: THREE.Vector3; dir: THREE.Vector3; at: number } | null = null;
  const unsubTap = game.onTap((e) => {
    const h = pickRay(e.ray);
    if (!h) return;
    const dir = new THREE.Vector3(position.x - h.point.x, position.y - h.point.y, 0);
    if (dir.lengthSq() < 1e-8) dir.set(0, -1, 0);
    pendingTap = { point: h.point, dir: dir.normalize(), at: performance.now() };
  });

  // The room follows the screen: when it shrinks around us, step back inside.
  const unsubBounds = onRoomBoundsChange((B) => {
    if (disposed) return;
    const r = motor.restRadius + 0.02;
    const c = motor.com;
    if (c[0] - r < B.left || c[0] + r > B.right || c[1] + motor.restTop > B.ceiling || c[1] + restBottom < B.floor - 0.02) {
      stats.boundsClamps++;
      motor.teleport(c[0], Math.max(c[1], B.floor - restBottom + 0.01), motor.limp ? motor.angle : 0);
      syncVisual();
    }
  });

  let disposed = false;
  /** Parked in a room gadget (the cannon, the washer...): held at this centre point; hidden unless `visible`. */
  let stowedAt: { x: number; y: number; visible: boolean } | null = null;
  const unstow = () => { if (stowedAt) { stowedAt = null; object3d.visible = true; } };
  let bruiseT = 0;
  let tick = 0, dripT = 0, sparkT = 0;
  const B0f = () => bounds().floor;
  const rsp = new THREE.Vector3();
  /** A random lattice vertex position (bottom half when `low`, for drips). */
  const randomSurfacePoint = (low: boolean): THREE.Vector3 => {
    for (let tries = 0; tries < 6; tries++) {
      const i = Math.floor(Math.random() * n);
      rsp.set(sb.pos[i * 3], sb.pos[i * 3 + 1], 0);
      if (!low || rsp.y <= position.y) break;
    }
    return rsp.clone();
  };
  /** A UI act that needs the creature ready (standing, not mid-hop): retried for a moment. */
  let pendingAct: { run: () => boolean; until: number } | null = null;
  const shadowSize = Math.max(width, motor.restRadius * 2) * 0.5;

  const avatar: DebuggableAvatar = {
    object3d,
    model,
    get mood(): Mood { return brain.mood; },
    get position() { return position; },

    update(dt: number, time: number) {
      if (disposed) return;
      if (stowedAt) {
        // In the cannon: parked (and hidden) at the muzzle; teleporting each frame holds it still.
        motor.teleport(stowedAt.x, stowedAt.y, 0);
        syncVisual();
      }
      if (pendingTap) {
        const now = performance.now();
        if (Math.abs(lastHitAt - pendingTap.at) < 200) pendingTap = null;
        else if (now - pendingTap.at > 90) {
          motor.poke(pendingTap.point, pendingTap.dir, 1);
          brain.notePoke(pendingTap.point);
          pendingTap = null;
        }
      }
      if (pendingAct && (pendingAct.run() || performance.now() > pendingAct.until)) pendingAct = null;
      // --- lingering tool effects ---
      status.update(dt);
      shortCool -= dt; batT -= dt; launchT -= dt; cannonT -= dt;
      const [fsx, fsy] = flatScale(status.flattened);
      motor.flatX = fsx; motor.flatY = fsy;
      sb.setRestScale(fsx, fsy);
      if (status.popped) { motor.boing(TOOLS.flatPopKick); fx('dust', new THREE.Vector3(position.x, B0f(), 0)); }
      const zapping = performance.now() - zapLastAt < 220;
      if (!zapping) zapContact = 0;
      motor.jitter = zapping ? TOOLS.zapJitter * (0.6 + 0.4 * status.charged) : TOOLS.zapJitter * 0.3 * Math.max(0, status.charged - 0.2);
      motor.hopPower = 1 - TOOLS.wetHopLoss * status.wet;
      tick += dt;
      const ti = Math.floor(tick * 15);
      skin.uniforms.uTick.value = ti;
      skin.uniforms.uWet.value = status.wet;
      skin.uniforms.uCharge.value = status.charged;
      skin.uniforms.uZapMode.value = zapping ? [1, 0, 2, 0][Math.floor(tick * 16) & 3] : 0;
      // drips while wet; sparks crawl over it when highly charged
      dripT -= dt;
      if (status.wet > 0.25 && dripT <= 0) {
        dripT = 1.1 - 0.6 * status.wet + Math.random() * 0.4;
        fx('splash', randomSurfacePoint(true));
      }
      sparkT -= dt;
      if (status.charged > TOOLS.sparkCharge && sparkT <= 0) {
        sparkT = 0.35 + Math.random() * 0.3;
        fx('spark', randomSurfacePoint(false));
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
      const B = bounds();
      debris.update(dt, B.floor);
      syncVisual();

      eyes.mode = brain.eyeMode;
      for (let e = 0; e < 2; e++) {
        const cc = eyeCells[e];
        bilinear(gridPos, cc.base, nx, cc.u, cc.v, tp, jac);
        const f = frames[e];
        f.pos.set(tp[0], tp[1], 0);
        f.angle = Math.atan2(jac[1], jac[0]);
        // (a pancake squishes the eyes too)
        const fl = status.flattened;
        f.sx = THREE.MathUtils.clamp(Math.hypot(jac[0], jac[1]) / cellM, 0.75, 1.35 + 0.6 * fl);
        f.sy = THREE.MathUtils.clamp(Math.hypot(jac[2], jac[3]) / cellM, 0.75 - 0.5 * fl, 1.35);
      }
      eyes.update(dt, time, frames, brain.hasLook ? brain.look : null, motor.accel);

      // shadow
      let lowest = Infinity;
      for (let i = 0; i < n; i++) lowest = Math.min(lowest, sb.pos[i * 3 + 1]);
      const lift = Math.max(0, lowest - B.floor);
      const k = Math.max(0, 1 - lift / 1.2);
      shadow.visible = k > 0.02;
      shadow.position.set(position.x, B.floor, -0.02);
      shadow.scale.set(shadowSize * (0.55 + 0.45 * k), Math.max(0.006, shadowSize * 0.12 * (0.5 + 0.5 * k)), 1);
      shadowMat.opacity = LOOK.shadow * k;

      zzz.active = brain.sleeping;
      zzz.update(dt, computeHead());
      koStars.active = brain.ko;
      koStars.update(dt, computeHead());
    },

    pick(ray: THREE.Ray): GrabCandidate | null {
      if (stowedAt && !stowedAt.visible) return null; // inside a gadget: out of reach
      const h = pickRay(ray);
      if (!h) return null;
      const point = h.point;
      return {
        distance: h.distance,
        begin() {
          unstow(); // grabbed off a gadget (the press bed): the gadget sees it go and stands down
          motor.beginGrab(point);
          brain.noteGrab();
          launchTool = 'hand'; launchT = 0; batT = 0;
          let lastT = performance.now();
          const last = point.clone();
          const vel = new THREE.Vector3();
          const prevVel = new THREE.Vector3();
          const raw = new THREE.Vector3();
          const target2 = new THREE.Vector3();
          return {
            move(target: THREE.Vector3) {
              if (!Number.isFinite(target.x + target.y)) return;
              target2.set(target.x, target.y, 0);
              const now = performance.now();
              const dt = Math.max(0.004, (now - lastT) / 1000);
              lastT = now;
              raw.subVectors(target2, last).divideScalar(dt);
              last.copy(target2);
              prevVel.copy(vel);
              vel.lerp(raw, 0.5);
              if (vel.length() > 20) vel.setLength(20);
              brain.noteDrag(prevVel.distanceTo(vel) / dt / 5);
              motor.moveGrab(target2, vel);
            },
            release(velocity: THREE.Vector3) {
              motor.endGrab(velocity);
              launchTool = 'hand'; launchT = 4;
              brain.noteRelease(Math.min(Math.hypot(velocity.x, velocity.y), MOTION.maxReleaseSpeed));
            },
          };
        },
      };
    },

    /** Teleport upright. p.y <= floor height means "standing on the floor at p.x". */
    placeAt(p: THREE.Vector3) {
      const B = bounds();
      motor.teleport(p.x, Math.max(p.y, B.floor) - restBottom + 0.01, 0);
      syncVisual();
    },

    act(action) {
      switch (action) {
        case 'jump':
          brain.noteInput();
          pendingAct = { run: () => motor.hop((Math.random() - 0.5) * 0.4, MOTION.bigHopUp, 0.25), until: performance.now() + 1500 };
          break;
        case 'wave':
          brain.noteInput();
          brain.waved();
          motor.wave();
          break;
        case 'spin':
          brain.noteInput();
          pendingAct = { run: () => motor.spin(), until: performance.now() + 1500 };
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

    onFightBack(cb) { return brain.onFight(cb); },

    get damage() { return damage; },

    onHit(cb) {
      hitListeners.add(cb);
      return () => { hitListeners.delete(cb); };
    },

    receiveHit(hit: HitInfo): HitResult | null {
      return applyHit(hit.kind, hit.point, hit.direction, hit.speed, hit.strength, hit.kind !== 'smash', hit.tool ?? 'hand');
    },

    get status(): Readonly<AvatarStatus> { return status; },

    stow(at, opts) {
      if (disposed) return;
      if (at && Number.isFinite(at.x + at.y)) {
        const visible = !!opts?.visible;
        stowedAt = { x: at.x, y: at.y, visible };
        object3d.visible = visible;
        motor.teleport(at.x, at.y, 0);
        syncVisual();
      } else unstow();
    },

    get stowed() { return !!stowedAt; },

    launch(vx, vy, spin = 0, opts) {
      if (disposed) return;
      unstow();
      motor.launch(vx, vy, spin);
      launchTool = opts?.tool ?? 'hand'; launchT = 3;
      cannonT = opts?.shot === false ? 0 : 1.6;
      brain.noteRelease(Math.min(Math.hypot(vx, vy), MOTION.maxReleaseSpeed));
    },

    lure(x: number) {
      if (!disposed && !stowedAt) brain.noteLure(x);
    },

    treat(t: GadgetTreatment) {
      if (disposed || !t) return null;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
      const wet = num(t.wet), scorch = num(t.scorch), flat = num(t.flatten), hitS = num(t.hit);
      if (wet) status.addWet(wet);
      if (scorch) {
        status.addScorch(scorch);
        // soot all over: a few splats on random solid pixels (more for a full cook)
        if (pb) {
          const [x0, y0, x1, y1] = pb;
          const spots = Math.round(3 + 9 * scorch);
          for (let k = 0, tries = 0; k < spots && tries < spots * 6; tries++) {
            const px = x0 + Math.random() * (x1 - x0 + 1), py = y0 + Math.random() * (y1 - y0 + 1);
            if (!pixels.data[Math.floor(px) + Math.floor(py) * pixels.w]) continue;
            wear.addSoot(px, py, TOOLS.scorchRadius * (0.8 + 0.6 * Math.random()), 0.35 + 0.55 * scorch, Math.random);
            k++;
          }
        }
      }
      if (flat) {
        status.flatten(flat);
        motor.slam(TOOLS.malletSlam * (0.5 + 0.5 * flat));
        brain.noteSquash();
      }
      if (typeof t.dizzy === 'number' && t.dizzy > 0 && damage < 1) brain.noteSpin(Math.min(8, t.dizzy));
      if (!hitS) return null;
      const point = new THREE.Vector3(t.point?.x ?? position.x, t.point?.y ?? position.y, 0);
      const dir = new THREE.Vector3(t.direction?.x ?? 0, t.direction?.y ?? -1, 0);
      gadgetMul = 1 + (CANNON_SMASH - 1) * hitS;
      try { return applyHit('smash', point, dir, 4 + 8 * hitS, hitS, false, 'hand'); } finally { gadgetMul = 1; }
    },

    heal() {
      if (disposed) return;
      // a fresh one comes out of a gadget (the gadget sees `stowed` go false and stands down)
      unstow();
      cannonT = 0; cannonArmed = false;
      damage = 0;
      flash = 0;
      wear.reset();
      skin.bruiseChanged();
      dent.fill(0);
      meshDirty = true;
      debris.clear();
      status.reset();
      motor.flatX = motor.flatY = 1;
      motor.jitter = 0;
      motor.hopPower = 1;
      sb.setRestScale(1, 1);
      zapContact = 0; zapLastAt = -1e9; shortCool = 0; batT = 0; launchT = 0;
      skin.uniforms.uWet.value = skin.uniforms.uCharge.value = skin.uniforms.uZapMode.value = 0;
      brain.reset();
      eyes.damage = 0;
      motor.limp = false;
      // stand it up where it is (teleport keeps it clear of the walls)
      motor.teleport(position.x, bounds().floor - restBottom + 0.01, 0);
      syncVisual();
      fx('sparkle', computeHead().clone());
      fx('sparkle', position.clone());
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      unsubTap();
      unsubBounds();
      motor.dispose();
      sb.dispose();
      mesh.geometry.dispose();
      debris.dispose();
      koStars.dispose();
      material.dispose();
      shadow.geometry.dispose();
      shadowMat.dispose();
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
      get meshVertexCount() { return mesh.geometry.attributes.position.count; },
      wear,
      debris,
      dent,
      worldToPixel(x: number, y: number) {
        const h = invert(x, y, 0);
        return h ? { x: h.x, y: h.y } : null;
      },
      stats,
      statusFx: status,
      eyes: { left: { x: anchors.left.x, y: anchors.left.y }, right: { x: anchors.right.x, y: anchors.right.y }, radiusPx: anchors.radiusPx },
    },
  };
  return avatar;
};
