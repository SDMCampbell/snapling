import { describe, expect, it } from 'vitest';
import { BUBBLE, BUBBLE_TIMING, addSoap, floatPoint } from '../src/hand/tools/bubble';
import { toolDamage } from '../src/avatar/damage';

describe('Bubble Wand', () => {
  it('takes a handful of bubbles (not one tap) to engulf it', () => {
    let soap = 0, n = 0;
    while (soap < 1) { soap = addSoap(soap); n++; }
    expect(n).toBeGreaterThanOrEqual(6);
    expect(n).toBeLessThanOrEqual(10);
    // a tap's puff alone never engulfs it
    expect(addSoap(0, BUBBLE.puff)).toBeLessThan(1);
  });
  it('floats it up to the top and bobs there, never above it', () => {
    const start = { x: 0, y: 1 }, top = 3;
    expect(floatPoint(0, start, top).y).toBeCloseTo(1);
    const ys = [0.2, 0.5, 1, 1.5, 2, 3].map((t) => floatPoint(t, start, top).y);
    for (let i = 1; i < 3; i++) expect(ys[i]).toBeGreaterThan(ys[i - 1]);
    for (const y of ys) expect(y).toBeLessThanOrEqual(top + BUBBLE.bob + 1e-9);
    expect(floatPoint(3, start, top).y).toBeGreaterThan(top - 0.2);
    // started above the top (a low ceiling): it doesn't sink
    expect(floatPoint(1, { x: 0, y: 3.5 }, 3).y).toBeGreaterThanOrEqual(3.5 - BUBBLE.bob);
  });
  it('pops only after a moment of floating, and the hoop needs a re-dip after a pop', () => {
    expect(BUBBLE.minFloat).toBeGreaterThan(0.3);
    expect(BUBBLE.maxFloat).toBeGreaterThan(BUBBLE.minFloat * 3);
    expect(BUBBLE_TIMING.dip).toBeGreaterThanOrEqual(0.5);
  });
  it('soap never hurts (it only wets); the pop stings a little', () => {
    expect(toolDamage('splash', 'bubble', 1)).toBe(0);
    const pop = toolDamage('slap', 'bubble', BUBBLE.popStrength);
    expect(pop).toBeGreaterThan(0);
    expect(pop).toBeLessThan(0.04);
  });
});
