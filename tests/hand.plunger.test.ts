import { describe, expect, it } from 'vitest';
import { PLUNGER, reelStep } from '../src/hand/tools/plunger';

describe('bungee plunger', () => {
  it('reels toward the goal without overshooting, faster when further, capped', () => {
    const near = reelStep({ x: 0, y: 0 }, { x: 0.1, y: 0 }, 1 / 60);
    const far = reelStep({ x: 0, y: 0 }, { x: 3, y: 0 }, 1 / 60);
    expect(near.x).toBeGreaterThan(0);
    expect(near.x).toBeLessThanOrEqual(0.1);
    expect(far.x).toBeGreaterThan(near.x);
    expect(far.x).toBeLessThanOrEqual(PLUNGER.reelMax / 60 + 1e-9);
    const done = reelStep({ x: 0, y: 0 }, { x: 0.01, y: 0.01 }, 1);
    expect(done.x).toBeCloseTo(0.01, 9);
    expect(done.y).toBeCloseTo(0.01, 9);
  });
  it('keeps it on a leash: the cord never reels into the fist', () => {
    expect(PLUNGER.minCord).toBeGreaterThan(0.4);
    expect(PLUNGER.maxHold).toBeGreaterThan(1);
  });
});
