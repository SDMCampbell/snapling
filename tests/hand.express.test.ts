import { describe, expect, it } from 'vitest';
import { EXPRESS, layTrack, pathLength, smoothPath, trackAt } from '../src/hand/tools/express';

describe('doodle express', () => {
  const L = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }];
  it('measures a doodle', () => {
    expect(pathLength(L)).toBeCloseTo(3, 9);
    expect(pathLength([])).toBe(0);
    expect(pathLength([{ x: 1, y: 1 }])).toBe(0);
  });
  it('rounds corners but keeps both ends', () => {
    const s = smoothPath(L, 2);
    expect(s[0]).toEqual(L[0]);
    expect(s[s.length - 1]).toEqual(L[2]);
    expect(s.length).toBeGreaterThan(L.length);
    // the corner is cut: no point sits on it any more, and the path got a little shorter
    expect(s.some((p) => Math.abs(p.x - 2) < 1e-9 && Math.abs(p.y) < 1e-9)).toBe(false);
    expect(pathLength(s)).toBeLessThan(3);
    expect(pathLength(s)).toBeGreaterThan(2.6);
    expect(smoothPath([{ x: 0, y: 0 }, { x: 1, y: 0 }], 3)).toHaveLength(2);
  });
  it('lays track in even steps, ending exactly at the end', () => {
    const tr = layTrack(L, 0.25);
    expect(tr.total).toBeCloseTo(3, 6);
    expect(tr.pts[0]).toEqual({ x: 0, y: 0 });
    const last = tr.pts[tr.pts.length - 1];
    expect(last.x).toBeCloseTo(2, 9);
    expect(last.y).toBeCloseTo(1, 9);
    for (let i = 1; i < tr.pts.length - 1; i++) expect(tr.cum[i] - tr.cum[i - 1]).toBeCloseTo(0.25, 6);
    expect(tr.cum).toHaveLength(tr.pts.length);
    expect(layTrack([]).total).toBe(0);
  });
  it('finds the point and the direction of travel along the track, clamped to its ends', () => {
    const tr = layTrack(L, 0.25);
    const a = trackAt(tr, 1);
    expect(a.x).toBeCloseTo(1, 6);
    expect(a.y).toBeCloseTo(0, 6);
    expect(a.tx).toBeCloseTo(1, 6);
    expect(a.ty).toBeCloseTo(0, 6);
    const b = trackAt(tr, 2.6);
    expect(b.x).toBeCloseTo(2, 6);
    expect(b.y).toBeCloseTo(0.6, 6);
    expect(b.ty).toBeCloseTo(1, 6);
    const before = trackAt(tr, -5), after = trackAt(tr, 99);
    expect(before.x).toBeCloseTo(0, 9);
    expect(after.y).toBeCloseTo(1, 9);
    expect(Math.hypot(after.tx, after.ty)).toBeCloseTo(1, 6);
  });
  it('a tap is no railway, and the ink runs out', () => {
    expect(EXPRESS.minLen).toBeGreaterThan(0.3);
    expect(EXPRESS.maxLen).toBeGreaterThan(EXPRESS.minLen * 4);
    expect(EXPRESS.maxSpeed).toBeGreaterThanOrEqual(EXPRESS.speed);
  });
});
