import { describe, expect, it } from 'vitest';
import { ATTRACTION_NAMES, DEFAULT_ROOM, ROOMS, deriveTimes, normalizeRoomId, roomDef, PLAYROOM_DAY } from '../src/room/rooms';

const TIMES = ['day', 'dusk', 'night'] as const;

describe('rooms', () => {
  it('has the playroom first, unique ids, and at least one attraction in every room but the training room', () => {
    expect(ROOMS[0].id).toBe('playroom');
    expect(DEFAULT_ROOM).toBe('playroom');
    expect(new Set(ROOMS.map((r) => r.id)).size).toBe(ROOMS.length);
    expect(ROOMS.map((r) => r.id)).toEqual(['playroom', 'laundromat', 'kitchen', 'garage', 'training']);
    for (const r of ROOMS) {
      expect(r.name.length).toBeGreaterThan(0);
      if (r.training) continue;
      expect(r.attractions.length).toBeGreaterThan(0);
      expect(r.target).toBe(ATTRACTION_NAMES[r.attractions[0]]);
    }
    expect(roomDef('playroom').attractions).toEqual(['cannon']);
    expect(roomDef('playroom').props).toContain('cans');
  });

  it('has a bare training room: a practice grid, no attractions, props or poster, and the readout on', () => {
    const t = roomDef('training');
    expect(t.id).toBe('training');
    expect(t.name).toBe('Training Room');
    expect(t.training).toBe(true);
    expect(t.attractions).toEqual([]);
    expect(t.props).toEqual([]);
    expect(t.decor).toEqual(['label']);
    expect(t.style).toEqual({ wall: 4, floor: 3 });
    expect(ROOMS.filter((r) => r.training).map((r) => r.id)).toEqual(['training']);
  });

  it('falls back to the playroom for unknown or missing saved rooms', () => {
    expect(normalizeRoomId('training')).toBe('training');
    expect(normalizeRoomId('kitchen')).toBe('kitchen');
    expect(normalizeRoomId('garage')).toBe('garage');
    expect(normalizeRoomId(null)).toBe('playroom');
    expect(normalizeRoomId('moon base')).toBe('playroom');
    expect(normalizeRoomId(3)).toBe('playroom');
    expect(roomDef('nope').id).toBe('playroom');
  });

  it('gives every room a complete, valid palette for every time of day', () => {
    const keys = Object.keys(PLAYROOM_DAY).sort();
    for (const r of ROOMS) {
      for (const t of TIMES) {
        const p = r.palettes[t];
        expect(Object.keys(p).sort()).toEqual(keys);
        for (const v of Object.values(p)) {
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(0xffffff);
        }
      }
    }
  });

  it('derives a warmer dusk and a darker night from a day palette', () => {
    const lum = (c: number) => 0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255);
    const t = deriveTimes(PLAYROOM_DAY);
    expect(t.day).toBe(PLAYROOM_DAY);
    expect(lum(t.night.wallTop)).toBeLessThan(lum(PLAYROOM_DAY.wallTop));
    expect(lum(t.night.outline)).toBeLessThanOrEqual(lum(PLAYROOM_DAY.outline) + 1);
    const red = (c: number) => (c >> 16) & 255, blue = (c: number) => c & 255;
    expect(red(t.dusk.wallTop) - blue(t.dusk.wallTop)).toBeGreaterThanOrEqual(red(PLAYROOM_DAY.wallTop) - blue(PLAYROOM_DAY.wallTop));
  });
});
