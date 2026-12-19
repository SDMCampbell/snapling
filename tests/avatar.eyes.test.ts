import { describe, expect, it } from 'vitest';
import type { EyeHint } from '../src/core/contracts';
import { createDemoModel } from '../src/voxel/demo';
import { toPixels, type Pixels } from '../src/avatar/lattice';
import { computeEyeAnchors } from '../src/avatar/eyes';
import {
  autoEyes, autoPlaceEyes, clampEyeRadius, EYE_R_MAX, EYE_R_MIN, hintFromPlace, orderEyes, placeEyes, placeFromHint, snapToBody,
} from '../src/avatar/eyeplace';
import { canvasToPixel, fitView, pixelToCanvas } from '../src/ui/eyeview';
import { withEyes } from '../src/ui/creatures';

const v3 = (x: number, y: number) => ({ x, y, z: 0 });

/** A w x h picture with a solid rectangle [x0, x1) x [y0, y1) (pixel y up). */
function block(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Pixels {
  const data = new Uint16Array(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[x + y * w] = 1;
  return { w, h, data };
}

describe('eye editor view mapping (pixel y up <-> canvas y down)', () => {
  const bounds: [number, number, number, number] = [4, 2, 23, 31]; // 20 x 30 solid pixels
  it('fits the creature plus padding with a whole number of device px per pixel, centered', () => {
    const v = fitView(bounds, 6, 354, 422, 3);
    // view = 32 x 42 pixels; 354*3/32 = 33.1, 422*3/42 = 30.1 -> 30 device px = 10 css px per pixel
    expect(v.scale).toBeCloseTo(10, 6);
    expect(Number.isInteger(v.scale * 3)).toBe(true);
    expect(v.x0).toBe(-2);
    expect(v.y1).toBe(38);
    expect(v.ox).toBeCloseTo((354 - 320) / 2, 6);
    expect(v.oy).toBeCloseTo((422 - 420) / 2, 6);
  });
  it('flips y: the top of the view is the top of the canvas, the feet are lower down', () => {
    const v = fitView(bounds, 6, 300, 300);
    const top = pixelToCanvas(v, 10, v.y1);
    expect(top.y).toBeCloseTo(v.oy, 6);
    const head = pixelToCanvas(v, 10, 30), feet = pixelToCanvas(v, 10, 2);
    expect(head.y).toBeLessThan(feet.y);
    // +X stays to the right
    expect(pixelToCanvas(v, 20, 10).x).toBeGreaterThan(pixelToCanvas(v, 8, 10).x);
  });
  it('round-trips pixel <-> canvas', () => {
    const v = fitView(bounds, 6, 1000, 640, 2);
    for (const [x, y] of [[4, 2], [12.25, 17.5], [23.9, 31.9], [0, 0]]) {
      const c = pixelToCanvas(v, x, y);
      const p = canvasToPixel(v, c.x, c.y);
      expect(p.x).toBeCloseTo(x, 9);
      expect(p.y).toBeCloseTo(y, 9);
    }
  });
  it('never scales below one device pixel per creature pixel', () => {
    const v = fitView(bounds, 6, 10, 10, 1);
    expect(v.scale).toBe(1);
  });
});

describe('eye radius from the hint', () => {
  const hint = (radius?: number): EyeHint => ({ left: v3(18, 22), right: v3(8, 22), ...(radius === undefined ? {} : { radius }) });
  it('follows the eye spacing when no size was chosen (sep * 0.36, clamped)', () => {
    expect(placeFromHint(hint())!.radiusPx).toBeCloseTo(3.6, 6);
    expect(placeFromHint({ left: v3(30, 5), right: v3(2, 5) })!.radiusPx).toBe(EYE_R_MAX);
    expect(placeFromHint({ left: v3(10, 5), right: v3(10, 5) })).toBeNull(); // eyes on top of each other, no size
  });
  it('honours a chosen radius, clamped to the sane range', () => {
    expect(placeFromHint(hint(2.2))!.radiusPx).toBeCloseTo(2.2, 6);
    expect(placeFromHint(hint(0.2))!.radiusPx).toBe(EYE_R_MIN);
    expect(placeFromHint(hint(99))!.radiusPx).toBe(EYE_R_MAX);
    expect(placeFromHint(hint(Number.NaN))!.radiusPx).toBeCloseTo(3.6, 6); // a broken size is ignored
    expect(clampEyeRadius(3)).toBe(3);
  });
  it('a chosen radius keeps eyes that sit close together', () => {
    const e = placeFromHint({ left: v3(10.2, 5), right: v3(10, 5), radius: 2 })!;
    expect(e.radiusPx).toBe(2);
  });
  it('computeEyeAnchors (the live avatar) uses the chosen spot and size', () => {
    const m = createDemoModel();
    const p = toPixels(m);
    const before = computeEyeAnchors(m, p);
    m.meta.eyeHint = { left: v3(15.5, 10.25), right: v3(9, 12), radius: 4.4 };
    const a = computeEyeAnchors(m, p);
    expect(a.left.x).toBe(15.5); expect(a.left.y).toBe(10.25);
    expect(a.right.x).toBe(9); expect(a.right.y).toBe(12);
    expect(a.radiusPx).toBeCloseTo(4.4, 6);
    expect(a.radiusPx).not.toBeCloseTo(before.radiusPx, 3);
  });
  it('falls back to the silhouette without a hint', () => {
    const m = createDemoModel();
    delete m.meta.eyeHint;
    const p = toPixels(m);
    const a = placeEyes(m, p), b = autoEyes(p);
    expect(a).toEqual(b);
    expect(a.left.x).toBeGreaterThan(a.right.x);
  });
});

describe('placing eyes by hand', () => {
  const p = block(20, 20, 5, 4, 15, 16);
  it('keeps an eye on the body', () => {
    expect(snapToBody(p, 8.3, 9.7)).toEqual({ x: 8.3, y: 9.7 });
    const out = snapToBody(p, 1, 10.5); // left of the body
    expect(out.x).toBeGreaterThanOrEqual(5); expect(out.x).toBeLessThan(5.1);
    expect(out.y).toBeCloseTo(10.5, 6);
    const corner = snapToBody(p, 19, 19);
    expect(corner.x).toBeGreaterThan(14.9); expect(corner.x).toBeLessThan(15);
    expect(corner.y).toBeGreaterThan(15.9); expect(corner.y).toBeLessThan(16);
  });
  it('names the eye further to +X the creature\'s left', () => {
    const a = { x: 3, y: 1 }, b = { x: 9, y: 2 };
    expect(orderEyes(a, b)).toEqual({ left: b, right: a });
    const hnt = hintFromPlace({ left: a, right: b, radiusPx: 7 });
    expect(hnt.left.x).toBe(9); expect(hnt.right.x).toBe(3);
    expect(hnt.left.z).toBe(0);
    expect(hnt.radius).toBe(EYE_R_MAX);
  });
});

describe('saving the eyes (meta)', () => {
  const born: EyeHint = { left: v3(18, 22), right: v3(8, 22) };
  const mine: EyeHint = { left: v3(14, 12), right: v3(6, 13), radius: 2.5 };
  it('keeps the placement it was born with, so Auto can restore it', () => {
    const m1 = withEyes({ name: 'x', source: 'photo', createdAt: 0, archetype: 'blob', eyeHint: born }, mine);
    expect(m1.eyeHint).toEqual(mine);
    expect(m1.eyeHintAuto).toEqual(born);
    const m2 = withEyes(m1, { ...mine, radius: 4 });
    expect(m2.eyeHintAuto).toEqual(born); // a second edit doesn't overwrite it
    const m3 = withEyes(m2, null);
    expect(m3.eyeHint).toEqual(born);
    expect(autoPlaceEyes({ meta: m2 }, block(30, 30, 0, 0, 30, 30)).left).toEqual({ x: 18, y: 22 });
  });
  it('a creature born without a hint goes back to the silhouette', () => {
    const m1 = withEyes({ name: 'x', source: 'photo', createdAt: 0, archetype: 'blob' }, mine);
    expect(m1.eyeHintAuto).toBeNull();
    const m2 = withEyes(m1, null);
    expect(m2.eyeHint).toBeUndefined();
    expect(m2.eyeHintAuto).toBeNull();
  });
});
