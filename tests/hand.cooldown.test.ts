import { describe, expect, it } from 'vitest';
import { Cooldown } from '../src/hand/tools/cooldown';
import { OVERKILL_TIMING } from '../src/hand/tools/impact-tuning';

describe('tool cooldown', () => {
  it('starts only when ready, runs down with time, and reports what is left', () => {
    const c = new Cooldown(0.5);
    expect(c.ready).toBe(true);
    expect(c.fraction).toBe(0);
    expect(c.trigger()).toBe(true);
    expect(c.fraction).toBe(1);
    expect(c.trigger()).toBe(false); // a press during the cooldown does nothing
    expect(c.tick(0.2)).toBe(false);
    expect(c.fraction).toBeCloseTo(0.6, 5);
    expect(c.trigger()).toBe(false);
    expect(c.tick(0)).toBe(false); // frozen frames (dt 0) don't count
    expect(c.fraction).toBeCloseTo(0.6, 5);
    expect(c.tick(0.31)).toBe(true); // ready on this tick
    expect(c.ready).toBe(true);
    expect(c.tick(0.1)).toBe(false);
    expect(c.trigger()).toBe(true);
    c.reset();
    expect(c.ready).toBe(true);
  });

  it('gives the Overkill Fist half a second between super punches, and a chain window well past it', () => {
    expect(OVERKILL_TIMING.cooldown).toBe(0.5);
    // a player who hits again the moment it's ready (plus the punch's ~0.2 s wind-up) still builds a chain
    expect(OVERKILL_TIMING.chainWindow).toBeGreaterThan(OVERKILL_TIMING.cooldown + 0.4);
  });

  it('turns mashing into one super punch per cooldown, and every one of them chains', () => {
    const c = new Cooldown(OVERKILL_TIMING.cooldown);
    const dt = 1 / 60;
    const landed: number[] = [];
    let t = 0;
    for (let f = 0; f < 3 * 60; f++) {
      // mashing: a press every 6 frames (10 a second)
      if (f % 6 === 0 && c.trigger()) landed.push(t);
      c.tick(dt);
      t += dt;
    }
    expect(landed.length).toBeGreaterThanOrEqual(5);
    expect(landed.length).toBeLessThanOrEqual(6);
    let chain = 0;
    for (let i = 1; i < landed.length; i++) {
      const gap = landed[i] - landed[i - 1];
      expect(gap).toBeGreaterThanOrEqual(OVERKILL_TIMING.cooldown - 1e-6);
      if (gap < OVERKILL_TIMING.chainWindow) chain++;
    }
    expect(chain).toBe(landed.length - 1);
  });
});
