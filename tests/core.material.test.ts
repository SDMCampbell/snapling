import { describe, expect, it } from 'vitest';
import { materialOf } from '../src/core/material';
import { createDemoModel } from '../src/voxel/demo';

const solid = (rgb: number) => ({ data: new Uint16Array(64).fill(1), palette: [rgb], meta: { source: 'photo' as const } }) as unknown as Parameters<typeof materialOf>[0];

describe('creature material (from its colours)', () => {
  it('Bean squishes', () => expect(materialOf(createDemoModel())).toBe('jelly'));
  it('a white mug or a grey washer clinks', () => {
    expect(materialOf(solid(0xf4f4f2))).toBe('hard');
    expect(materialOf(solid(0xb8bcc4))).toBe('hard');
  });
  it('a brown teddy or a ginger cat thumps', () => {
    expect(materialOf(solid(0x5a3a22))).toBe('plush');
    expect(materialOf(solid(0xd9782e))).toBe('plush');
  });
  it('black headphones bwomp', () => expect(materialOf(solid(0x111214))).toBe('rubber'));
  it('bright colours stay jelly', () => {
    expect(materialOf(solid(0xffd23f))).toBe('jelly');
    expect(materialOf(solid(0x2fa84f))).toBe('jelly');
  });
});
