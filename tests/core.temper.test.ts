import { describe, expect, it } from 'vitest';
import { TEMPER_LINES, TEMPERS, temperOf, type Temper } from '../src/core/temper';
import { createDemoModel } from '../src/voxel/demo';

const photo = (seed: number) => {
  const data = new Uint8Array(512);
  let s = seed;
  for (let i = 0; i < data.length; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; data[i] = s % 5; }
  return { data, palette: [0xff0000 + seed, 0x00ff00, 0x0000ff], meta: { source: 'photo' as const } } as unknown as Parameters<typeof temperOf>[0];
};

describe('creature temper', () => {
  it('Bean (the demo) is always cheeky', () => {
    expect(temperOf(createDemoModel())).toBe('cheeky');
    expect(temperOf(null)).toBe('cheeky');
  });
  it('the same photo always gets the same temper', () => {
    for (let k = 0; k < 20; k++) expect(temperOf(photo(k))).toBe(temperOf(photo(k)));
  });
  it('photos spread over every temper', () => {
    const seen = new Set<Temper>();
    for (let k = 0; k < 200; k++) seen.add(temperOf(photo(k)));
    expect([...seen].sort()).toEqual(Object.keys(TEMPERS).sort());
  });
  it('a hothead snaps sooner and more often than a drama queen', () => {
    expect(TEMPERS.hothead.angryHits).toBeLessThan(TEMPERS.drama.angryHits);
    expect(TEMPERS.hothead.cooldown[1]).toBeLessThan(TEMPERS.drama.cooldown[0]);
    for (const t of Object.keys(TEMPER_LINES) as Temper[]) for (const lines of Object.values(TEMPER_LINES[t])) expect(lines!.length).toBeGreaterThan(0);
  });
});
