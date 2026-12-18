import { describe, expect, it } from 'vitest';
import { hitDamage, toolDamage } from '../src/avatar/damage';
import { flatScale, StatusFx } from '../src/avatar/status';
import { DAMAGE, TOOLS } from '../src/avatar/tuning';

const run = (s: StatusFx, seconds: number, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) s.update(dt); };

describe('avatar status effects', () => {
  it('wet dries over ~20 s', () => {
    const s = new StatusFx();
    s.addWet(5);
    expect(s.wet).toBe(1);
    run(s, 10);
    expect(s.wet).toBeGreaterThan(0.4);
    expect(s.wet).toBeLessThan(0.6);
    run(s, 10.5);
    expect(s.wet).toBe(0);
  });

  it('charge decays quickly; scorch lingers', () => {
    const s = new StatusFx();
    s.addCharge(1); s.addScorch(1);
    run(s, 2.5);
    expect(s.charged).toBe(0);
    expect(s.scorched).toBeGreaterThan(0.9);
  });

  it('a pancake holds, then springs back in ~3-4 s (and signals the pop once)', () => {
    const s = new StatusFx();
    s.flatten(1);
    let pops = 0;
    for (let t = 0; t < 0.5; t += 1 / 60) { s.update(1 / 60); if (s.popped) pops++; }
    expect(s.flattened).toBe(1);
    for (let t = 0; t < 3.5; t += 1 / 60) { s.update(1 / 60); if (s.popped) pops++; }
    expect(pops).toBe(1);
    expect(s.flattened).toBeLessThan(0.05);
    const [sx, sy] = flatScale(1);
    expect(sy).toBeCloseTo(1 - TOOLS.flatDepth, 5);
    expect(sx).toBeGreaterThan(1.3);
    expect(sx).toBeLessThanOrEqual(TOOLS.flatMaxWide);
    expect(flatScale(0)).toEqual([1, 1]);
  });

  it('reset clears everything', () => {
    const s = new StatusFx();
    s.addWet(1); s.addCharge(1); s.addScorch(1); s.flatten(1);
    s.reset();
    expect(s.snapshot()).toEqual({ wet: 0, charged: 0, flattened: 0, scorched: 0 });
  });
});

describe('tool damage balance', () => {
  const ticksToKO = (wet: number) => {
    let d = 0, n = 0;
    while (d < 1 && n < 10000) { d += toolDamage('zap', 'taser', 0.5, wet, 0.1); n++; }
    return n / 10; // seconds at 10 ticks/s
  };
  it('taser: ~15 s to KO dry, ~6 s wet (x2.5), rate independent of tick rate', () => {
    expect(ticksToKO(0)).toBeGreaterThan(13);
    expect(ticksToKO(0)).toBeLessThan(17);
    expect(ticksToKO(1)).toBeGreaterThan(5);
    expect(ticksToKO(1)).toBeLessThan(7);
    expect(toolDamage('zap', 'taser', 1, 1, 0.1) / toolDamage('zap', 'taser', 1, 0, 0.1)).toBeCloseTo(TOOLS.zapWetMult, 5);
    // 20 ticks/s deals the same per second as 10 ticks/s
    expect(toolDamage('zap', 'taser', 1, 0, 0.05) * 20).toBeCloseTo(toolDamage('zap', 'taser', 1, 0, 0.1) * 10, 6);
    // a long gap can't dump a big tick
    expect(toolDamage('zap', 'taser', 1, 0, 5)).toBeCloseTo(TOOLS.zapDps * TOOLS.zapMaxTick, 6);
  });

  it('mallet: ~12 solid hits to KO; bat and pan similar; whip light', () => {
    const hits = (tool: 'mallet' | 'bat' | 'pan') => Math.ceil(1 / toolDamage('whack', tool, 1));
    expect(hits('mallet')).toBeGreaterThanOrEqual(11);
    expect(hits('mallet')).toBeLessThanOrEqual(13);
    expect(hits('pan')).toBeGreaterThanOrEqual(11);
    expect(hits('bat')).toBeGreaterThanOrEqual(12); // plus the smash when it lands
    expect(toolDamage('whip', 'rag', 1)).toBeLessThan(toolDamage('punch', 'hand', 1));
  });

  it('water and feather never hurt; boxing gloves hit a bit harder than the hand', () => {
    expect(toolDamage('splash', 'water', 1, 1)).toBe(0);
    expect(toolDamage('tickle', 'feather', 1)).toBe(0);
    expect(toolDamage('punch', 'boxing', 1)).toBeCloseTo(hitDamage('punch', 1) * TOOLS.boxingDamage, 6);
    expect(toolDamage('punch', 'hand', 1)).toBe(hitDamage('punch', 1));
    expect(toolDamage('smash', 'boxing', 1)).toBe(hitDamage('smash', 1));
    expect(toolDamage('whack', 'mallet', DAMAGE.minStrength * 0.5)).toBe(0);
  });
});
