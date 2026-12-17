import { describe, expect, it } from 'vitest';
import type { VoxelModel } from '../src/core/contracts';
import { createDemoModel } from '../src/voxel/demo';
import { buildVoxelGeometry } from '../src/voxel/mesh';
import { buildLattice } from '../src/avatar/lattice';
import { prepareSkinnedGeometry } from '../src/avatar/skin';
import { dentLattice, hitDamage, knockCount, VoxelWear } from '../src/avatar/damage';
import { DAMAGE } from '../src/avatar/tuning';

/** Deterministic PRNG for repeatable tests. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function boxModel(sx: number, sy: number, sz: number): VoxelModel {
  const data = new Uint16Array(sx * sy * sz).fill(1);
  return { size: { x: sx, y: sy, z: sz }, voxelSize: 0.05, data, palette: [0xff0000],
    meta: { name: 'box', source: 'demo', createdAt: 0, archetype: 'blob' } };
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
    expect(hitDamage('punch', 5)).toBe(hitDamage('punch', 1)); // clamped
  });
  it('only knocks voxels off on heavy hits once already damaged', () => {
    expect(knockCount(1, 0.1, 0.5)).toBe(0);
    expect(knockCount(0.5, 0.9, 0.5)).toBe(0);
    const k = knockCount(1, 0.5, 0.5);
    expect(k).toBeGreaterThanOrEqual(DAMAGE.knockMin);
    expect(k).toBeLessThanOrEqual(DAMAGE.knockMax);
  });
});

describe('VoxelWear', () => {
  it('works on a copy and never mutates the model passed in', () => {
    const model = createDemoModel();
    const before = model.data.slice();
    const lat = buildLattice(model);
    const wear = new VoxelWear(model, lat);
    const r = rng(3);
    for (let h = 0; h < 40; h++) {
      const idx = wear.chooseKnockoff(r() * model.size.x, r() * model.size.y, model.size.z, 9, 5, r);
      wear.remove(idx);
      wear.addBruise(r() * model.size.x, r() * model.size.y, model.size.z - 1, 4, 1, r);
    }
    expect(wear.removed).toBeGreaterThan(0);
    expect(model.data).toEqual(before);
    expect(wear.model.data).not.toBe(model.data);
  });

  it('removes only surface voxels, respects the eye guard, budget and per-cell minimum', () => {
    const model = boxModel(12, 12, 12);
    const lat = buildLattice(model, { cell: 4 });
    const eye = { x: 6, y: 9, z: 12, r: 3 };
    const wear = new VoxelWear(model, lat, [eye]);
    const r = rng(7);
    for (let h = 0; h < 300; h++) {
      const cx = r() * 12, cy = r() * 12, cz = r() < 0.5 ? 0 : 12;
      const idx = wear.chooseKnockoff(cx, cy, cz, 9, 4.5, r);
      for (const i of idx) {
        const x = i % 12, y = Math.floor(i / 12) % 12, z = Math.floor(i / 144);
        expect(wear.isSurface(x, y, z)).toBe(true);
        expect(Math.hypot(x + 0.5 - eye.x, y + 0.5 - eye.y, z + 0.5 - eye.z)).toBeGreaterThanOrEqual(eye.r);
      }
      wear.remove(idx);
    }
    expect(wear.removed).toBeLessThanOrEqual(Math.floor(wear.total * DAMAGE.maxRemovedFrac));
    // every lattice cell that had voxels still has voxels (skinning stays valid)
    for (let c = 0; c < wear.cellCount.length; c++) {
      if (lat.cellFill[c] > 0) expect(wear.cellCount[c]).toBeGreaterThanOrEqual(Math.max(1, Math.ceil(lat.cellFill[c] * DAMAGE.cellKeepFrac)));
    }
  });

  it('the worn model still meshes and skins (every vertex maps to a lattice cell)', () => {
    const model = createDemoModel();
    const lat = buildLattice(model);
    const wear = new VoxelWear(model, lat);
    const r = rng(11);
    for (let h = 0; h < 60; h++) wear.remove(wear.chooseKnockoff(r() * model.size.x, r() * model.size.y, r() * model.size.z, 9, 6, r));
    const raw = buildVoxelGeometry(wear.model, { ao: true, maxMerge: lat.cell });
    const geo = prepareSkinnedGeometry(raw, lat);
    const cell = geo.attributes.aCell.array as Float32Array;
    const nGrid = lat.dims[0] * lat.dims[1] * lat.dims[2];
    expect(geo.attributes.position.count).toBeGreaterThan(0);
    for (let i = 0; i < cell.length; i++) {
      expect(cell[i]).toBeGreaterThanOrEqual(0);
      expect(cell[i]).toBeLessThan(nGrid);
    }
    expect(geo.attributes.aVoxel).toBeDefined();
  });

  it('bruises accumulate, age toward a permanent floor, and heal resets everything', () => {
    const model = boxModel(10, 10, 10);
    const lat = buildLattice(model, { cell: 5 });
    const wear = new VoxelWear(model, lat);
    const r = rng(5);
    const at = 5 + 5 * 10 + 9 * 100; // a voxel on the front face, near the hit
    wear.addBruise(5.5, 5.5, 10, 3, 0.4, r);
    const first = wear.bruise[at];
    wear.addBruise(5.5, 5.5, 10, 3, 0.4, r);
    expect(wear.bruise[at]).toBeGreaterThan(first);
    expect(wear.tex[at * 2]).toBeGreaterThan(0);
    const peak = wear.bruisePeak[at];
    for (let t = 0; t < 400; t++) wear.ageBruises(0.25);
    expect(wear.bruise[at]).toBeCloseTo(peak * DAMAGE.bruiseFloor, 3);
    expect(wear.fresh[at]).toBeLessThan(0.05);
    wear.remove(wear.chooseKnockoff(5, 5, 10, 5, 4, r));
    wear.reset();
    expect(wear.removed).toBe(0);
    expect(wear.data).toEqual(model.data);
    expect(wear.tex.every((v) => v === 0)).toBe(true);
  });
});

describe('dentLattice', () => {
  it('pushes nearby vertices along the hit and never beyond the cap', () => {
    const n = 3;
    const restVox = new Float32Array([0, 0, 0, 1, 0, 0, 20, 0, 0]);
    const dent = new Float32Array(n * 3);
    for (let k = 0; k < 50; k++) dentLattice(dent, restVox, n, 0, 0, 0, 0, 0, -1, 0.02, 2, 0.05);
    expect(dent[2]).toBeCloseTo(-0.05, 5);           // capped
    expect(dent[5]).toBeLessThan(0);                  // neighbour dented too
    expect(dent[8]).toBe(0);                          // far vertex untouched
    for (let i = 0; i < n; i++) expect(Math.hypot(dent[i * 3], dent[i * 3 + 1], dent[i * 3 + 2])).toBeLessThanOrEqual(0.05 + 1e-6);
  });
});
