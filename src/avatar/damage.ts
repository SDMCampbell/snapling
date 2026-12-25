/**
 * Pure damage bookkeeping for the beat-up loop (no three.js / Jolt; unit tested).
 *
 *   PixelWear   a working COPY of the creature's pixels with knock-off rules (the model passed to
 *               createAvatar is never mutated: the gallery stores it), plus per-pixel bruises.
 *   dentLattice permanent, bounded inward offsets of lattice vertices (body-local meters) that the
 *               renderer adds on top of the simulated lattice, so dents never destabilise physics.
 *
 * Coordinates are pixel-space (see lattice.ts): pixel (x,y) spans [x,x+1]^2, center at +0.5.
 */
import type { HitKind, ToolId } from '../core/contracts';
import type { Lattice, Pixels } from './lattice';
import { DAMAGE, TOOLS } from './tuning';

/** Damage a hit adds (0..1 scale) before clamping to the remaining health. */
export function hitDamage(kind: HitKind, strength: number): number {
  const s = Math.max(0, Math.min(1, strength));
  if (s < DAMAGE.minStrength) return 0;
  if (kind === 'smash') return DAMAGE.smash * s;
  const per = kind === 'punch' ? DAMAGE.punch : DAMAGE.slap;
  return per * (DAMAGE.handFloor + (1 - DAMAGE.handFloor) * s);
}

/**
 * Damage for any hit, by kind and tool. Zaps are per second of contact: `zapDt` is the time since
 * the previous zap tick (clamped), so the tick rate doesn't change the damage rate; wet creatures
 * take TOOLS.zapWetMult. Splashes and tickles never hurt.
 */
export function toolDamage(kind: HitKind, tool: ToolId, strength: number, wet = 0, zapDt = 0.1): number {
  const s = Math.max(0, Math.min(1, strength));
  switch (kind) {
    case 'zap': {
      const dt = Math.max(0, Math.min(TOOLS.zapMaxTick, zapDt));
      return TOOLS.zapDps * dt * (wet >= TOOLS.zapWetMin ? TOOLS.zapWetMult : 1);
    }
    case 'splash':
    case 'tickle':
      return 0;
    case 'whack': {
      if (s < DAMAGE.minStrength) return 0;
      const per = tool === 'bat' ? TOOLS.batDamage : tool === 'pan' ? TOOLS.panDamage : tool === 'anvil' ? TOOLS.anvilDamage : tool === 'express' ? TOOLS.expressDamage : TOOLS.malletDamage;
      return per * (TOOLS.whackFloor + (1 - TOOLS.whackFloor) * s);
    }
    case 'whip':
      if (s < DAMAGE.minStrength) return 0;
      return TOOLS.whipDamage * (TOOLS.whackFloor + (1 - TOOLS.whackFloor) * s);
    default:
      if (kind === 'smash') return hitDamage(kind, s) * (tool === 'gravity' ? TOOLS.gravitySmash : 1);
      return hitDamage(kind, s) * (tool === 'boxing' ? TOOLS.boxingDamage : tool === 'overkill' ? TOOLS.overkillDamage : tool === 'slingshot' ? TOOLS.slingDamage : tool === 'blackhole' ? TOOLS.blackholeDamage : tool === 'bubble' ? TOOLS.bubblePopDamage : tool === 'peel' ? TOOLS.peelDamage : 1);
  }
}

/** How many pixels a hit knocks off (0 if it doesn't qualify). rnd in [0,1). */
export function knockCount(strength: number, damage: number, rnd: number): number {
  if (strength < DAMAGE.knockStrength || damage < DAMAGE.knockDamage) return 0;
  const t = (strength - DAMAGE.knockStrength) / (1 - DAMAGE.knockStrength);
  const span = DAMAGE.knockMax - DAMAGE.knockMin;
  return Math.round(DAMAGE.knockMin + span * Math.min(1, t * 0.75 + rnd * 0.35));
}

export interface ProtectCircle { x: number; y: number; r: number }

export class PixelWear {
  readonly w: number;
  readonly h: number;
  /** Working picture (same layout as the source). */
  readonly pixels: Pixels;
  private readonly orig: Uint16Array;
  /** Per lattice cell: current solid count and the minimum it may drop to. */
  readonly cellCount: Int32Array;
  private readonly cellMin: Int32Array;
  private readonly cellOrig: Int32Array;
  private readonly protect: Uint8Array;
  private readonly lat: Lattice;
  readonly total: number;
  removed = 0;

  /** Bruise per pixel: amount (0..1), peak, freshness (1 = just hit, red; 0 = old, purple). */
  readonly bruise: Float32Array;
  readonly bruisePeak: Float32Array;
  readonly fresh: Float32Array;
  /** Soot from long zaps (0..1, stays until reset) and stinging welts from the rag (0..1, fade fast). */
  readonly soot: Float32Array;
  readonly welt: Float32Array;
  /** RGBA8 texture bytes (R = bruise, G = freshness, B = soot, A = welt), x-fastest like the picture. */
  readonly tex: Uint8Array;
  private active: number[] = [];
  private readonly isActive: Uint8Array;
  texDirty = false;

  constructor(src: Pixels, lat: Lattice, protect: ProtectCircle[] = []) {
    this.w = src.w; this.h = src.h;
    this.orig = src.data.slice();
    this.pixels = { w: src.w, h: src.h, data: src.data.slice() };
    this.lat = lat;
    const nCells = lat.cellDims[0] * lat.cellDims[1];
    this.cellCount = new Int32Array(nCells);
    this.cellMin = new Int32Array(nCells);
    this.cellOrig = new Int32Array(nCells);
    const n = this.w * this.h;
    this.protect = new Uint8Array(n);
    let total = 0;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const i = x + y * this.w;
      if (this.orig[i] === 0) continue;
      total++;
      this.cellOrig[this.cellOf(x, y)]++;
      for (const p of protect) {
        if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) < p.r) { this.protect[i] = 1; break; }
      }
    }
    this.total = total;
    for (let c = 0; c < nCells; c++) {
      this.cellMin[c] = this.cellOrig[c] === 0 ? 0 : Math.max(1, Math.ceil(this.cellOrig[c] * DAMAGE.cellKeepFrac));
    }
    this.cellCount.set(this.cellOrig);
    this.bruise = new Float32Array(n);
    this.bruisePeak = new Float32Array(n);
    this.fresh = new Float32Array(n);
    this.isActive = new Uint8Array(n);
    this.soot = new Float32Array(n);
    this.welt = new Float32Array(n);
    this.tex = new Uint8Array(n * 4);
  }

  /** Lattice cell index of a pixel. */
  cellOf(x: number, y: number): number {
    const L = this.lat;
    const i = Math.floor((x - L.origin[0]) / L.cell), j = Math.floor((y - L.origin[1]) / L.cell);
    return i + j * L.cellDims[0];
  }

  solid(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h && this.pixels.data[x + y * this.w] !== 0;
  }

  /** Solid with at least one empty side neighbour. */
  isSurface(x: number, y: number): boolean {
    return this.solid(x, y) && (!this.solid(x - 1, y) || !this.solid(x + 1, y) || !this.solid(x, y - 1) || !this.solid(x, y + 1));
  }

  /**
   * Pick up to `count` edge pixels near (cx,cy) that may be knocked off, nearest first (with a
   * little jitter so chips look ragged), respecting the eye guard, the global budget and the
   * per-cell minimum (a lattice cell never loses most of its pixels).
   */
  chooseKnockoff(cx: number, cy: number, count: number, radius: number, rnd: () => number): number[] {
    const budget = Math.floor(this.total * DAMAGE.maxRemovedFrac) - this.removed;
    count = Math.min(count, budget);
    if (count <= 0) return [];
    const cand: { i: number; d: number; c: number }[] = [];
    const r = Math.ceil(radius);
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.w - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.h - 1, Math.floor(cy + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > radius) continue;
      const i = x + y * this.w;
      if (this.protect[i] || !this.isSurface(x, y)) continue;
      cand.push({ i, d: d + rnd() * 1.2, c: this.cellOf(x, y) });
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

  /** Remove pixels (indices into data). Returns their palette entries (1-based, as stored). */
  remove(indices: number[]): number[] {
    const colors: number[] = [];
    const d = this.pixels.data;
    for (const i of indices) {
      const v = d[i];
      if (v === 0) continue;
      this.cellCount[this.cellOf(i % this.w, Math.floor(i / this.w))]--;
      d[i] = 0;
      this.removed++;
      colors.push(v);
    }
    return colors;
  }

  /** Splash a bruise around (cx,cy) on solid pixels. rnd gives a blotchy edge. */
  addBruise(cx: number, cy: number, radius: number, amount: number, rnd: () => number): void {
    const r = Math.ceil(radius);
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.w - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.h - 1, Math.floor(cy + r));
    const data = this.pixels.data;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = x + y * this.w;
      if (data[i] === 0) continue;
      const dd = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius;
      if (dd > 1.15) continue;
      const f = Math.exp(-dd * dd * 1.6) * (0.85 + 0.3 * rnd()); // mild jitter: ragged but not speckled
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

  /** Blacken pixels around (cx,cy) with soot (scorch). */
  addSoot(cx: number, cy: number, radius: number, amount: number, rnd: () => number): void {
    this.splat(cx, cy, radius, (i, f) => {
      this.soot[i] = Math.min(1, this.soot[i] + amount * f * (0.7 + 0.6 * rnd()));
      this.writeTex(i);
    });
  }

  /** A stinging welt (bright, fades in a few seconds) around (cx,cy). */
  addWelt(cx: number, cy: number, radius: number, rnd: () => number): void {
    this.splat(cx, cy, radius, (i, f) => {
      this.welt[i] = Math.min(1, Math.max(this.welt[i], f * (0.8 + 0.4 * rnd())));
      if (!this.isActive[i]) { this.isActive[i] = 1; this.active.push(i); }
      this.writeTex(i);
    });
  }

  private splat(cx: number, cy: number, radius: number, fn: (i: number, f: number) => void): void {
    const r = Math.ceil(radius);
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.w - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.h - 1, Math.floor(cy + r));
    const data = this.pixels.data;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = x + y * this.w;
      if (data[i] === 0) continue;
      const dd = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius;
      if (dd > 1) continue;
      fn(i, Math.exp(-dd * dd * 1.2));
    }
    this.texDirty = true;
  }

  /** Age bruises: fresh red -> purple, and fade toward a permanent floor. Welts fade out. */
  ageBruises(dt: number): void {
    if (this.active.length === 0) return;
    const ageK = Math.exp(-dt / (DAMAGE.bruiseAge / 3));
    const keep: number[] = [];
    for (const i of this.active) {
      const floor = this.bruisePeak[i] * DAMAGE.bruiseFloor;
      this.bruise[i] = Math.max(floor, this.bruise[i] - DAMAGE.bruiseFade * dt);
      this.fresh[i] *= ageK;
      this.welt[i] = Math.max(0, this.welt[i] - dt / TOOLS.weltFade);
      this.writeTex(i);
      if (this.bruise[i] > floor + 1e-3 || this.fresh[i] > 0.02 || this.welt[i] > 0) keep.push(i);
      else { this.isActive[i] = 0; this.fresh[i] = 0; this.writeTex(i); }
    }
    this.active = keep;
    this.texDirty = true;
  }

  private writeTex(i: number): void {
    this.tex[i * 4] = Math.round(this.bruise[i] * 255);
    this.tex[i * 4 + 1] = Math.round(this.fresh[i] * 255);
    this.tex[i * 4 + 2] = Math.round(this.soot[i] * 255);
    this.tex[i * 4 + 3] = Math.round(this.welt[i] * 255);
  }

  /** Back to the pristine picture: all pixels, no bruises. */
  reset(): void {
    this.pixels.data.set(this.orig);
    this.cellCount.set(this.cellOrig);
    this.removed = 0;
    this.bruise.fill(0); this.bruisePeak.fill(0); this.fresh.fill(0); this.soot.fill(0); this.welt.fill(0); this.tex.fill(0);
    this.isActive.fill(0);
    this.active = [];
    this.texDirty = true;
  }
}

/**
 * Push lattice vertices near a hit inward (body-local meters, stride 2), bounded per vertex.
 * restPix: per-vertex pixel-space rest positions (stride 2); hit in pixel space; (dx,dy) = body-local
 * unit vector the dent pushes toward; depth and maxDent in meters; radius in pixels.
 */
export function dentLattice(
  dent: Float32Array, restPix: Float32Array, n: number,
  hx: number, hy: number, dx: number, dy: number,
  depth: number, radius: number, maxDent: number,
): void {
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(restPix[i * 2] - hx, restPix[i * 2 + 1] - hy) / radius;
    if (d > 2) continue;
    const f = Math.exp(-d * d * 1.5);
    let x = dent[i * 2] + dx * depth * f, y = dent[i * 2 + 1] + dy * depth * f;
    const l = Math.hypot(x, y);
    if (l > maxDent) { const s = maxDent / l; x *= s; y *= s; }
    dent[i * 2] = x; dent[i * 2 + 1] = y;
  }
}
