import { describe, expect, it } from 'vitest';
import { PEEL, landStrength, slipDir, slipStrength, tossPoint } from '../src/hand/tools/peel';

describe('banana peel', () => {
  it('a slip is harder the faster it crossed the peel, capped at 1', () => {
    expect(slipStrength(0)).toBeCloseTo(PEEL.strength, 9);
    expect(slipStrength(PEEL.fullSpeed / 2)).toBeGreaterThan(slipStrength(0));
    expect(slipStrength(-PEEL.fullSpeed)).toBeCloseTo(Math.min(1, PEEL.strength + PEEL.speedBonus), 9);
    expect(slipStrength(99)).toBeLessThanOrEqual(1);
    expect(slipStrength(Number.NaN)).toBeCloseTo(PEEL.strength, 9);
  });
  it('a standing slip never counts as a wipeout, a fast one does', () => {
    expect(slipStrength(0)).toBeLessThan(0.8);
    expect(slipStrength(PEEL.fullSpeed)).toBeGreaterThanOrEqual(0.8);
  });
  it('its feet go the way it was travelling; standing, away from the middle of the peel', () => {
    expect(slipDir(2, -0.1, 1)).toBe(1);
    expect(slipDir(-2, 0.1, 1)).toBe(-1);
    expect(slipDir(0.1, 0.1, -1)).toBe(1);
    expect(slipDir(-0.1, -0.1, 1)).toBe(-1);
    expect(slipDir(0, 0, -0.3)).toBe(-1);
    expect(slipDir(0, 0, 0.3)).toBe(1);
  });
  it('a tossed peel starts at the hand, arcs, and ends on its spot', () => {
    const from = { x: -1, y: 1.4 }, to = { x: 0.8, y: 0 };
    expect(tossPoint(from, to, 0)).toEqual(from);
    const end = tossPoint(from, to, 1);
    expect(end.x).toBeCloseTo(to.x, 9);
    expect(end.y).toBeCloseTo(to.y, 9);
    const mid = tossPoint(from, to, 0.5);
    expect(mid.y).toBeGreaterThan((from.y + to.y) / 2);
    expect(tossPoint(from, to, 7).x).toBeCloseTo(to.x, 9);
  });
  it('the landing is harder after a faster fall and a bigger slip, within 0..1', () => {
    expect(landStrength(-4, 0.5)).toBeGreaterThan(landStrength(-2, 0.5));
    expect(landStrength(-3, 1)).toBeGreaterThan(landStrength(-3, 0.5));
    expect(landStrength(-50, 1)).toBeLessThanOrEqual(1);
    expect(landStrength(0, 0)).toBeGreaterThanOrEqual(0);
  });
  it('keeps a few peels at once and re-arms slower than a tap-spam', () => {
    expect(PEEL.max).toBeGreaterThanOrEqual(2);
    expect(PEEL.max).toBeLessThanOrEqual(4);
    expect(PEEL.reload + PEEL.arm).toBeGreaterThan(0.5);
  });
});
