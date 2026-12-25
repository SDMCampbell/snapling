import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { flickVelocity, SLING } from '../src/hand/tools/slingshot';
import { slingImpact } from '../src/hand/tools/impact-tuning';

describe('slingshot', () => {
  it('a tap-flick lands where it was aimed, near or far, under gravity', () => {
    for (const [fx, fy, tx, ty] of [[0, 1, 0.4, 0.5], [-1.2, 2, 1.1, 0.4], [1, 0.3, -0.9, 0.35]]) {
      const v = flickVelocity({ x: fx, y: fy }, { x: tx, y: ty }, SLING.flickSpeed, SLING.gravity, new THREE.Vector3());
      // integrate the flight to the target's x
      const t = (tx - fx) / v.x;
      const y = fy + v.y * t - 0.5 * SLING.gravity * t * t;
      expect(y).toBeCloseTo(ty, 5);
    }
  });
  it('bank shots always get a gold frame and their word; weak straight shots get none', () => {
    const bank = slingImpact(0.5, true)!;
    expect(bank.palette).toBe('gold');
    expect(bank.word).toBe('BANK SHOT!');
    expect(slingImpact(0.5, false)).toBeNull();
    expect(slingImpact(0.85, false)!.intensity).toBeLessThan(0.5); // a faint frame, never a big flash
  });
  it('a full pull is fast, a short one still flies', () => {
    expect(SLING.maxSpeed).toBeGreaterThan(SLING.minSpeed * 3);
    expect(SLING.minPull).toBeLessThan(SLING.maxPull / 5);
  });
});
