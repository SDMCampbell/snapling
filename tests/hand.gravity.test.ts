import { describe, expect, it } from 'vitest';
import { GRAVITY, chargeOf, flipPlan } from '../src/hand/tools/gravity';
import { toolDamage } from '../src/avatar/damage';
import { gravityImpact } from '../src/hand/tools/impact-tuning';

describe('gravity switch', () => {
  it('a tap never flips; the charge grows with the hold and tops out', () => {
    expect(chargeOf(0)).toBe(0);
    expect(chargeOf(GRAVITY.minCharge - 0.01)).toBe(0);
    expect(chargeOf(Number.NaN)).toBe(0);
    const small = chargeOf(GRAVITY.minCharge);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(0.3);
    expect(chargeOf((GRAVITY.minCharge + GRAVITY.fullCharge) / 2)).toBeGreaterThan(small);
    expect(chargeOf(GRAVITY.fullCharge)).toBeCloseTo(1, 9);
    expect(chargeOf(99)).toBe(1);
  });
  it('a bigger charge pulls harder both ways and stays flipped longer', () => {
    const a = flipPlan(0), b = flipPlan(1), mid = flipPlan(0.5);
    expect(a.up).toBeCloseTo(GRAVITY.up[0], 9);
    expect(b.up).toBeCloseTo(GRAVITY.up[1], 9);
    expect(mid.up).toBeGreaterThan(a.up);
    expect(mid.up).toBeLessThan(b.up);
    expect(b.down).toBeGreaterThan(a.down);
    expect(b.hang).toBeGreaterThan(a.hang);
    expect(flipPlan(7)).toEqual(b);
    // always harder than normal gravity, so the slam is a real one
    expect(a.up).toBeGreaterThan(1);
    expect(a.down).toBeGreaterThan(1);
  });
  it('the slams are worth more than an ordinary smash, and only the ceiling inverts the screen', () => {
    expect(toolDamage('smash', 'gravity', 0.8)).toBeGreaterThan(toolDamage('smash', 'hand', 0.8) * 2);
    const up = gravityImpact(true, 1, false), down = gravityImpact(false, 1, false);
    expect(up.sequence).toContain('urchin');
    expect(down.sequence).not.toContain('urchin');
    expect(down.sequence).not.toContain('beam');
    expect(up.word).not.toBe(down.word);
    expect(gravityImpact(false, 0.2, true).sequence).toContain('urchin');
  });
  it('the whole flip is over in a couple of seconds', () => {
    expect(GRAVITY.hang[1] + GRAVITY.snap + GRAVITY.after).toBeLessThan(2.5);
    expect(GRAVITY.fullCharge).toBeGreaterThan(GRAVITY.minCharge * 2);
  });
});
