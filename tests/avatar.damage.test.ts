import { describe, expect, it } from 'vitest';
import { createDemoModel } from '../src/voxel/demo';
import { buildLattice, toPixels } from '../src/avatar/lattice';
import { buildPixelGeometry } from '../src/avatar/skin';
import { dentLattice, hitDamage, knockCount, PixelWear } from '../src/avatar/damage';
import { DAMAGE } from '../src/avatar/tuning';

/** Deterministic PRNG for repeatable tests. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

describe('hit damage', () => {
  it('takes roughly 25-40 solid punches to KO (and not forever for plain clicks)', () => {
    for (const s of [0.75, 0.85, 1]) {
      const hits = Math.ceil(1 / hitDamage('punch', s));
      expect(hits).toBeGreaterThanOrEqual(25);
      expect(hits).toBeLessThanOrEqual(40);
    }
    expect(Math.ceil(1 / hitDamage('punch', 0.45))).toBeLessThanOrEqual(50);
  });
  it('slaps hurt less than punches, big smashes more; feather taps nothing', () => {
    expect(hitDamage('slap', 0.8)).toBeLessThan(hitDamage('punch', 0.8));
    expect(hitDamage('smash', 1)).toBeGreaterThan(hitDamage('punch', 1));
    expect(hitDamage('punch', 0.02)).toBe(0);
    expect(hitDamage('punch', 5)).toBe(hitDamage('punch', 1));
  });
  it('only knocks pixels off on heavy hits once already damaged', () => {
    expect(knockCount(1, 0.1, 0.5)).toBe(0);
    expect(knockCount(0.5, 0.9, 0.5)).toBe(0);
    const k = knockCount(1, 0.5, 0.5);
    expect(k).toBeGreaterThanOrEqual(DAMAGE.knockMin);
    expect(k).toBeLessThanOrEqual(DAMAGE.knockMax);
  });
});

describe('PixelWear', () => {
  it('works on a copy and never mutates the model passed in', () => {
    const model = createDemoModel();
    const before = model.data.slice();
    const p = toPixels(model);
    const wear = new PixelWear(p, buildLattice(p));
    const idx = wear.chooseKnockoff(1, 8, 6, 5, rng());
    expect(idx.length).toBeGreaterThan(0);
    wear.remove(idx);
    wear.addBruise(10, 10, 4, 1, rng());
    expect(Array.from(model.data)).toEqual(Array.from(before));
    expect(Array.from(p.data)).toEqual(Array.from(before));
    expect(wear.removed).toBe(idx.length);
  });

  it('only takes edge pixels, guards the eyes, and respects the budget and per-cell minimum', () => {
    const model = createDemoModel();
    const p = toPixels(model);
    const lat = buildLattice(p);
    const eye = { x: model.meta.eyeHint!.left.x, y: model.meta.eyeHint!.left.y, r: 4 };
    const wear = new PixelWear(p, lat, [eye]);
    const r = rng(7);
    for (let k = 0; k < 400; k++) {
      const cx = r() * p.w, cy = r() * p.h;
      const idx = wear.chooseKnockoff(cx, cy, 9, 4.5, r);
      for (const i of idx) {
        const x = i % p.w, y = Math.floor(i / p.w);
        expect(wear.isSurface(x, y)).toBe(true);
        expect(Math.hypot(x + 0.5 - eye.x, y + 0.5 - eye.y)).toBeGreaterThanOrEqual(eye.r);
      }
      wear.remove(idx);
    }
    expect(wear.removed).toBeLessThanOrEqual(Math.floor(wear.total * DAMAGE.maxRemovedFrac));
    expect(wear.removed).toBeGreaterThan(0);
    for (let c = 0; c < wear.cellCount.length; c++) {
      if (lat.cellFill[c] > 0) expect(wear.cellCount[c]).toBeGreaterThanOrEqual(1);
    }
    // the worn picture still meshes against the same lattice
    const g = buildPixelGeometry(wear.pixels, model.palette, lat, model.voxelSize);
    expect(g.getAttribute('position').count).toBeGreaterThan(0);
    g.dispose();
  });

  it('bruises age from fresh to old, keep a floor, and reset clears everything', () => {
    const p = toPixels(createDemoModel());
    const wear = new PixelWear(p, buildLattice(p));
    wear.addBruise(10, 10, 4, 1.2, rng(3));
    const i = 10 + 10 * p.w;
    const b0 = wear.bruise[i], f0 = wear.fresh[i];
    expect(b0).toBeGreaterThan(0.3);
    for (let t = 0; t < 120; t++) wear.ageBruises(0.5);
    expect(wear.fresh[i]).toBeLessThan(f0 * 0.1);
    expect(wear.bruise[i]).toBeGreaterThanOrEqual(wear.bruisePeak[i] * DAMAGE.bruiseFloor - 1e-6);
    expect(wear.tex[i * 2]).toBeGreaterThan(0);
    wear.remove([i]);
    wear.reset();
    expect(wear.bruise[i]).toBe(0);
    expect(wear.removed).toBe(0);
    expect(Array.from(wear.pixels.data)).toEqual(Array.from(p.data));
  });

  it('dents are bounded per vertex', () => {
    const p = toPixels(createDemoModel());
    const lat = buildLattice(p);
    const n = lat.vertexGrid.length;
    const dent = new Float32Array(n * 2);
    for (let k = 0; k < 50; k++) dentLattice(dent, lat.vertexPix, n, 10, 10, 1, 0, 0.05, 6, 0.08);
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, Math.hypot(dent[i * 2], dent[i * 2 + 1]));
    expect(max).toBeLessThanOrEqual(0.08 + 1e-6);
    expect(max).toBeGreaterThan(0.07);
  });
});
