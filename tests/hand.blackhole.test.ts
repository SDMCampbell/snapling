import { describe, expect, it } from 'vitest';
import { BLACKHOLE, holeSpot, spiralPoint, spitDir } from '../src/hand/tools/blackhole';
import { BLACKHOLE_TIMING, blackholeImpact } from '../src/hand/tools/impact-tuning';
import { toolDamage } from '../src/avatar/damage';

const ROOM = { left: -3, right: 3, floor: 0, ceiling: 4 };
const LIGHT = new Set(['urchin', 'beam', 'tint']);

describe('Pocket Black Hole', () => {
  it('opens where you tap, or above the creature when you tap on it, always inside the room', () => {
    expect(holeSpot({ x: 1, y: 2 }, { x: -2, y: 0.5 }, ROOM)).toEqual({ x: 1, y: 2 });
    const above = holeSpot({ x: -2.1, y: 0.6 }, { x: -2, y: 0.5 }, ROOM);
    expect(above.x).toBeCloseTo(-2 < ROOM.left + BLACKHOLE.margin ? ROOM.left + BLACKHOLE.margin : -2);
    expect(above.y).toBeGreaterThan(0.5 + 0.5);
    const corner = holeSpot({ x: 9, y: 9 }, null, ROOM);
    expect(corner.x).toBeLessThanOrEqual(ROOM.right - BLACKHOLE.margin);
    expect(corner.y).toBeLessThanOrEqual(ROOM.ceiling - BLACKHOLE.topMargin + 1e-9);
    expect(holeSpot({ x: 0, y: -5 }, null, ROOM).y).toBeGreaterThanOrEqual(ROOM.floor + BLACKHOLE.minAbove);
    // a room too narrow for the margins: the middle
    expect(holeSpot({ x: 0.9, y: 2 }, null, { left: -1, right: 1, floor: 0, ceiling: 4 }).x).toBe(0);
  });
  it('drags it in along a spiral that starts where it stands and ends at the core', () => {
    const hole = { x: 0, y: 2 }, start = { x: 0, y: 1 };
    const p0 = spiralPoint(0, hole, start);
    expect(p0.x).toBeCloseTo(0); expect(p0.y).toBeCloseTo(1);
    const p1 = spiralPoint(1, hole, start);
    expect(Math.hypot(p1.x - hole.x, p1.y - hole.y)).toBeCloseTo(BLACKHOLE.coreR);
    // the radius only ever closes in, and it winds round (more than half a turn)
    let prev = Infinity, turned = 0, lastA = Math.atan2(p0.y - hole.y, p0.x - hole.x);
    for (let i = 0; i <= 40; i++) {
      const p = spiralPoint(i / 40, hole, start);
      const r = Math.hypot(p.x - hole.x, p.y - hole.y);
      expect(r).toBeLessThanOrEqual(prev + 1e-9);
      prev = r;
      const a = Math.atan2(p.y - hole.y, p.x - hole.x);
      let da = a - lastA; if (da < -Math.PI) da += Math.PI * 2; if (da > Math.PI) da -= Math.PI * 2;
      turned += da; lastA = a;
    }
    expect(turned).toBeGreaterThan(Math.PI);
  });
  it('pulls a far creature straight in, and only swirls it close to the hole (never swung round the room)', () => {
    const hole = { x: 0, y: 2 }, start = { x: 4, y: 2 };
    for (let i = 0; i <= 40; i++) {
      const p = spiralPoint(i / 40, hole, start);
      const r = Math.hypot(p.x - hole.x, p.y - hole.y);
      if (r > BLACKHOLE.swirlR) expect(Math.abs(p.y - hole.y)).toBeLessThan(1e-6);
    }
  });
  it('spits it toward the farther wall, a little upward', () => {
    const l = spitDir(-2, ROOM), r = spitDir(2, ROOM);
    expect(l.x).toBeGreaterThan(0); expect(r.x).toBeLessThan(0);
    expect(l.y).toBeGreaterThan(0);
    expect(Math.hypot(l.x, l.y)).toBeCloseTo(1);
  });
  it('one inversion per spit, a longer cut and its own word on a K.O.', () => {
    for (const ko of [false, true]) {
      const seq = blackholeImpact(ko).sequence!;
      const first = seq.findIndex((f) => LIGHT.has(f));
      const last = seq.length - 1 - [...seq].reverse().findIndex((f) => LIGHT.has(f));
      expect(seq.slice(first, last + 1).every((f) => LIGHT.has(f))).toBe(true);
    }
    expect(blackholeImpact(true).sequence!.length).toBeGreaterThan(blackholeImpact(false).sequence!.length);
    expect(blackholeImpact(true).word).not.toBe(blackholeImpact(false).word);
    expect(blackholeImpact(false).palette).toBe('void');
  });
  it('one hole at a time: the cooldown outlasts the pull', () => {
    expect(BLACKHOLE_TIMING.cooldown).toBeGreaterThanOrEqual(BLACKHOLE.open + BLACKHOLE.pull);
  });
  it('the spit hurts more than a punch, but it takes several holes (with the wall) to K.O.', () => {
    const spit = toolDamage('punch', 'blackhole', BLACKHOLE.strength);
    expect(spit).toBeGreaterThan(toolDamage('punch', 'overkill', BLACKHOLE.strength));
    const perHole = spit + toolDamage('smash', 'blackhole', 1);
    expect(1 / perHole).toBeGreaterThan(5);
    expect(1 / perHole).toBeLessThan(10);
  });
});
