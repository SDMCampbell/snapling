import { describe, expect, it } from 'vitest';
import { ANVIL_TIMING, anvilImpact } from '../src/hand/tools/impact-tuning';
import { toolDamage } from '../src/avatar/damage';

const LIGHT = new Set(['urchin', 'beam', 'tint']);

describe('Sky Anvil', () => {
  it('escalates with drops in a row: more frames, more intensity, a crack from the third', () => {
    const a = anvilImpact(0), b = anvilImpact(1), c = anvilImpact(2), d = anvilImpact(9);
    expect(b.intensity).toBeGreaterThan(a.intensity);
    expect(c.intensity).toBeGreaterThan(b.intensity);
    expect(d.intensity).toBeLessThanOrEqual(1.5);
    expect(b.sequence!.length).toBeGreaterThan(a.sequence!.length);
    expect(a.crack ?? 0).toBe(0);
    expect(c.crack).toBeGreaterThan(0);
    expect(new Set([a.word, b.word, c.word]).size).toBe(3);
  });
  it('keeps its light frames in one block (one inversion per drop) and always comes from above', () => {
    for (const k of [0, 1, 2, 5]) {
      const seq = anvilImpact(k).sequence!;
      const first = seq.findIndex((f) => LIGHT.has(f));
      const last = seq.length - 1 - [...seq].reverse().findIndex((f) => LIGHT.has(f));
      expect(seq.slice(first, last + 1).every((f) => LIGHT.has(f))).toBe(true);
      expect(seq).toContain('beam');
    }
  });
  it('one drop per cooldown, and the chain window outlasts it', () => {
    expect(ANVIL_TIMING.cooldown).toBeGreaterThanOrEqual(0.5);
    expect(ANVIL_TIMING.chainWindow).toBeGreaterThan(ANVIL_TIMING.cooldown * 2);
  });
  it('hurts like a finisher but takes several drops to K.O.', () => {
    const d = toolDamage('whack', 'anvil', 0.92);
    expect(d).toBeGreaterThan(toolDamage('whack', 'mallet', 0.92));
    expect(1 / d).toBeGreaterThan(6);
    expect(1 / d).toBeLessThan(10);
  });
});
