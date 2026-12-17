/**
 * Pure damage bookkeeping for the beat-up loop (no three.js / Jolt; unit tested).
 *
 *   VoxelWear   a working COPY of the model's voxel data with knock-off rules (the model passed to
 *               createAvatar is never mutated: the gallery stores it), plus per-voxel bruises.
 *   dentLattice permanent, bounded inward offsets of lattice vertices (body-local meters) that the
 *               renderer adds on top of the simulated lattice, so dents never destabilise physics.
 *
 * Coordinates are voxel-space (see lattice.ts): voxel (x,y,z) spans [x,x+1]^3, center at +0.5.
 */
import type { HitKind, VoxelModel } from '../core/contracts';
import type { Lattice } from './lattice';
import { DAMAGE } from './tuning';

/** Damage a hit adds (0..1 scale) before clamping to the remaining health. */
export function hitDamage(kind: HitKind, strength: number): number {
  const s = Math.max(0, Math.min(1, strength));
  if (s < DAMAGE.minStrength) return 0;
  if (kind === 'smash') return DAMAGE.smash * s;
  const per = kind === 'punch' ? DAMAGE.punch : DAMAGE.slap;
  return per * (DAMAGE.handFloor + (1 - DAMAGE.handFloor) * s);
}

/** How many voxels a hit knocks off (0 if it doesn't qualify). rnd in [0,1). */
export function knockCount(strength: number, damage: number, rnd: number): number {
  if (strength < DAMAGE.knockStrength || damage < DAMAGE.knockDamage) return 0;
  const t = (strength - DAMAGE.knockStrength) / (1 - DAMAGE.knockStrength);
  const span = DAMAGE.knockMax - DAMAGE.knockMin;
  return Math.round(DAMAGE.knockMin + span * Math.min(1, t * 0.75 + rnd * 0.35));
}

export interface ProtectSphere { x: number; y: number; z: number; r: number }

export class VoxelWear {
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** Working voxel data (same layout as VoxelModel.data). */
  readonly data: Uint16Array;
  private readonly orig: Uint16Array;
  /** Model view over the working data (for meshing). */
  readonly model: VoxelModel;
  /** Per lattice cell: current solid count and the minimum it may drop to. */
  readonly cellCount: Int32Array;
  private readonly cellMin: Int32Array;
  private readonly cellOrig: Int32Array;
  private readonly protect: Uint8Array;
  private readonly lat: Lattice;
  readonly total: number;
  removed = 0;

  /** Bruise per voxel: amount (0..1), peak, freshness (1 = just hit, red; 0 = old, purple). */
  readonly bruise: Float32Array;
  readonly bruisePeak: Float32Array;
  readonly fresh: Float32Array;
  /** RG8 texture bytes (R = amount, G = freshness), x-fastest like `data`. */
  readonly tex: Uint8Array;
  private active: number[] = [];
  private readonly isActive: Uint8Array;
  texDirty = false;

  constructor(model: VoxelModel, lat: Lattice, protect: ProtectSphere[] = []) {
    this.sx = model.size.x; this.sy = model.size.y; this.sz = model.size.z;
    this.orig = model.data.slice();
    this.data = model.data.slice();
    this.model = { ...model, data: this.data };
    this.lat = lat;
    const nCells = lat.cellDims[0] * lat.cellDims[1] * lat.cellDims[2];
    this.cellCount = new Int32Array(nCells);
    this.cellMin = new Int32Array(nCells);
    this.cellOrig = new Int32Array(nCells);
    const nv = this.sx * this.sy * this.sz;
    this.protect = new Uint8Array(nv);
    let total = 0;
    for (let z = 0; z < this.sz; z++) for (let y = 0; y < this.sy; y++) for (let x = 0; x < this.sx; x++) {
      const i = x + y * this.sx + z * this.sx * this.sy;
      if (this.data[i] === 0) continue;
      total++;
      this.cellOrig[this.cellOf(x, y, z)]++;
      for (const p of protect) {
        if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y, z + 0.5 - p.z) < p.r) { this.protect[i] = 1; break; }
      }
    }
    this.total = total;
    for (let c = 0; c < nCells; c++) {
      this.cellMin[c] = this.cellOrig[c] === 0 ? 0 : Math.max(1, Math.ceil(this.cellOrig[c] * DAMAGE.cellKeepFrac));
    }
    this.cellCount.set(this.cellOrig);
    this.bruise = new Float32Array(nv);
    this.bruisePeak = new Float32Array(nv);
    this.fresh = new Float32Array(nv);
    this.isActive = new Uint8Array(nv);
    this.tex = new Uint8Array(nv * 2);
  }

  /** Lattice cell index of a voxel. */
  cellOf(x: number, y: number, z: number): number {
    const L = this.lat;
    const i = Math.floor((x - L.origin[0]) / L.cell), j = Math.floor((y - L.origin[1]) / L.cell), k = Math.floor((z - L.origin[2]) / L.cell);
    return i + j * L.cellDims[0] + k * L.cellDims[0] * L.cellDims[1];
  }

  solid(x: number, y: number, z: number): boolean {
    if (x < 0 || y < 0 || z < 0 || x >= this.sx || y >= this.sy || z >= this.sz) return false;
    return this.data[x + y * this.sx + z * this.sx * this.sy] !== 0;
  }

  /** Solid with at least one empty face neighbour. */
  isSurface(x: number, y: number, z: number): boolean {
    return this.solid(x, y, z) && (!this.solid(x - 1, y, z) || !this.solid(x + 1, y, z) || !this.solid(x, y - 1, z) ||
      !this.solid(x, y + 1, z) || !this.solid(x, y, z - 1) || !this.solid(x, y, z + 1));
  }

  /**
   * Pick up to `count` surface voxels near (cx,cy,cz) that may be knocked off, nearest first
   * (with a little jitter so chips look ragged), respecting the eye guard, the global budget and
   * the per-cell minimum (a lattice cell never loses its last voxels, so skinning stays valid).
   */
  chooseKnockoff(cx: number, cy: number, cz: number, count: number, radius: number, rnd: () => number): number[] {
    const budget = Math.floor(this.total * DAMAGE.maxRemovedFrac) - this.removed;
    count = Math.min(count, budget);
    if (count <= 0) return [];
    const cand: { i: number; d: number; c: number }[] = [];
    const r = Math.ceil(radius);
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.sx - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.sy - 1, Math.floor(cy + r));
    const z0 = Math.max(0, Math.floor(cz - r)), z1 = Math.min(this.sz - 1, Math.floor(cz + r));
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy, z + 0.5 - cz);
      if (d > radius) continue;
      const i = x + y * this.sx + z * this.sx * this.sy;
      if (this.protect[i] || !this.isSurface(x, y, z)) continue;
      cand.push({ i, d: d + rnd() * 1.2, c: this.cellOf(x, y, z) });
    }
    cand.sort((a, b) => a.d - b.d);
    const out: number[] = [];
    const taken = new Map<number, number>();
    for (const c of cand) {
      if (out.length >= count) break;
      const used = taken.get(c.c) ?? 0;
      if (this.cellCount[c.c] - used - 1 < this.cellMin[c.c]) continue;
      taken.set(c.c, used + 1);
      out.push(c.i);
    }
    return out;
  }

  /** Remove voxels (indices into data). Returns their palette entries (1-based, as stored). */
  remove(indices: number[]): number[] {
    const colors: number[] = [];
    for (const i of indices) {
      const v = this.data[i];
      if (v === 0) continue;
      const x = i % this.sx, y = Math.floor(i / this.sx) % this.sy, z = Math.floor(i / (this.sx * this.sy));
      this.cellCount[this.cellOf(x, y, z)]--;
      this.data[i] = 0;
      this.removed++;
      colors.push(v);
    }
    return colors;
  }

  /** Splash a bruise around (cx,cy,cz) on solid voxels. rnd gives a blotchy edge. */
  addBruise(cx: number, cy: number, cz: number, radius: number, amount: number, rnd: () => number): void {
    const r = Math.ceil(radius);
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.sx - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.sy - 1, Math.floor(cy + r));
    const z0 = Math.max(0, Math.floor(cz - r)), z1 = Math.min(this.sz - 1, Math.floor(cz + r));
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = x + y * this.sx + z * this.sx * this.sy;
      if (this.data[i] === 0) continue;
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy, z + 0.5 - cz) / radius;
      if (d > 1.15) continue;
      const f = Math.exp(-d * d * 1.6) * (0.6 + 0.8 * rnd());
      const add = amount * f;
      if (add < 0.02) continue;
      const b = Math.min(1, this.bruise[i] + add);
      this.bruise[i] = b;
      if (b > this.bruisePeak[i]) this.bruisePeak[i] = b;
      this.fresh[i] = Math.min(1, Math.max(this.fresh[i], 0.5 + f));
      if (!this.isActive[i]) { this.isActive[i] = 1; this.active.push(i); }
      this.writeTex(i);
    }
    this.texDirty = true;
  }

  /** Age bruises: fresh red -> purple, and fade toward a permanent floor. */
  ageBruises(dt: number): void {
    if (this.active.length === 0) return;
    const ageK = Math.exp(-dt / (DAMAGE.bruiseAge / 3));
    const keep: number[] = [];
    for (const i of this.active) {
      const floor = this.bruisePeak[i] * DAMAGE.bruiseFloor;
      this.bruise[i] = Math.max(floor, this.bruise[i] - DAMAGE.bruiseFade * dt);
      this.fresh[i] *= ageK;
      this.writeTex(i);
      if (this.bruise[i] > floor + 1e-3 || this.fresh[i] > 0.02) keep.push(i);
      else { this.isActive[i] = 0; this.fresh[i] = 0; this.writeTex(i); }
    }
    this.active = keep;
    this.texDirty = true;
  }

  private writeTex(i: number): void {
    this.tex[i * 2] = Math.round(this.bruise[i] * 255);
    this.tex[i * 2 + 1] = Math.round(this.fresh[i] * 255);
  }

  /** Back to the pristine model: all voxels, no bruises. */
  reset(): void {
    this.data.set(this.orig);
    this.cellCount.set(this.cellOrig);
    this.removed = 0;
    this.bruise.fill(0); this.bruisePeak.fill(0); this.fresh.fill(0); this.tex.fill(0);
    this.isActive.fill(0);
    this.active = [];
    this.texDirty = true;
  }
}

/**
 * Push lattice vertices near a hit inward (body-local meters), bounded per vertex.
 * restVox: per-vertex voxel-space rest positions; hit in voxel space; dir = body-local unit vector
 * the dent pushes toward; depth and maxDent in meters; radius in voxels.
 */
export function dentLattice(
  dent: Float32Array, restVox: Float32Array, n: number,
  hx: number, hy: number, hz: number,
  dx: number, dy: number, dz: number,
  depth: number, radius: number, maxDent: number,
): void {
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(restVox[i * 3] - hx, restVox[i * 3 + 1] - hy, restVox[i * 3 + 2] - hz) / radius;
    if (d > 2) continue;
    const f = Math.exp(-d * d * 1.5);
    let x = dent[i * 3] + dx * depth * f, y = dent[i * 3 + 1] + dy * depth * f, z = dent[i * 3 + 2] + dz * depth * f;
    const l = Math.hypot(x, y, z);
    if (l > maxDent) { const s = maxDent / l; x *= s; y *= s; z *= s; }
    dent[i * 3] = x; dent[i * 3 + 1] = y; dent[i * 3 + 2] = z;
  }
}
