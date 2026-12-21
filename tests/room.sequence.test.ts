import { describe, expect, it } from 'vitest';
import { CarryWatch, Sequence, inZone, slotX } from '../src/room/sequence';

describe('gadget carry watch', () => {
  it('only a release after a grab opens the load window', () => {
    const c = new CarryWatch(0.5);
    c.noteRelease(); // a tap or a bounce: never grabbed
    expect(c.ready).toBe(false);
    c.noteGrab();
    expect(c.carrying).toBe(true);
    expect(c.ready).toBe(false); // still held: dropping it in is what loads it
    c.noteRelease();
    expect(c.carrying).toBe(false);
    expect(c.ready).toBe(true);
  });

  it('closes the window after it times out or a gadget takes it', () => {
    const c = new CarryWatch(0.5);
    c.noteGrab(); c.noteRelease();
    c.tick(0.3);
    expect(c.ready).toBe(true);
    c.tick(0.3);
    expect(c.ready).toBe(false);
    c.noteGrab(); c.noteRelease();
    c.consume();
    expect(c.ready).toBe(false);
    c.noteGrab(); c.reset();
    expect(c.carrying).toBe(false);
    c.noteRelease();
    expect(c.ready).toBe(false); // reset forgot the grab
  });
});

describe('gadget sequence', () => {
  const phases = [{ name: 'shut', dur: 0.3 }, { name: 'spin', dur: 1 }, { name: 'spit', dur: 0.5 }, { name: 'cooldown', dur: 1 }] as const;

  it('steps through its phases and reports every one it enters, even in one big step', () => {
    const s = new Sequence(phases);
    expect(s.running).toBe(false);
    expect(s.phase).toBe(null);
    expect(s.update(1)).toEqual([]);
    expect(s.start()).toBe('shut');
    expect(s.update(0.1)).toEqual([]);
    expect(s.k).toBeCloseTo(1 / 3);
    expect(s.update(0.25)).toEqual(['spin']);
    expect(s.elapsed).toBeCloseTo(0.05);
    expect(s.update(2)).toEqual(['spit', 'cooldown']);
    expect(s.phase).toBe('cooldown');
    expect(s.update(5)).toEqual([]);
    expect(s.running).toBe(false);
  });

  it('jumps to a named phase (cancel -> cooldown) and ignores bad steps', () => {
    const s = new Sequence(phases);
    s.start();
    expect(s.jump('cooldown')).toBe(true);
    expect(s.phase).toBe('cooldown');
    expect(s.jump('nope' as 'shut')).toBe(false);
    expect(s.update(NaN)).toEqual([]);
    expect(s.update(-1)).toEqual([]);
    s.stop();
    expect(s.running).toBe(false);
    expect(s.k).toBe(0);
  });
});

describe('gadget zones and slots', () => {
  it('tests circles and boxes, and rejects non-finite points', () => {
    expect(inZone({ x: 0, y: 0, r: 1 }, 0.5, 0.5)).toBe(true);
    expect(inZone({ x: 0, y: 0, r: 1 }, 1, 1)).toBe(false);
    expect(inZone({ x0: -1, x1: 1, y0: 0, y1: 2 }, 0, 1)).toBe(true);
    expect(inZone({ x0: -1, x1: 1, y0: 0, y1: 2 }, 0, 3)).toBe(false);
    expect(inZone({ x: 0, y: 0, r: 1 }, NaN, 0)).toBe(false);
  });

  it('keeps a gadget inside the walls on either side', () => {
    const l = slotX(-1, 1, 0.6, 'left', 0.2);
    const r = slotX(-1, 1, 0.6, 'right', 0.2);
    expect(l - 0.3).toBeGreaterThanOrEqual(-1);
    expect(r + 0.3).toBeLessThanOrEqual(1);
    expect(l).toBeCloseTo(-r);
    // the inset shrinks on a narrow (phone) room but never below a sliver
    expect(slotX(-1, 1, 0.6, 'left', 5) - 0.3).toBeCloseTo(-1 + 0.12);
    expect(slotX(-0.2, 0.2, 0.1, 'left', 0.2) - 0.05).toBeCloseTo(-0.2 + 0.06);
  });
});
