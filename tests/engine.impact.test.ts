import { describe, expect, it } from 'vitest';
import {
  FRAME_LUMINANCE, MAX_CHANGES_PER_S, chooseSequence, countChanges, darkOnly, defaultSequence, frameDurations, isChange,
  oneInversion, shortInversion,
} from '../src/engine/impact';
import { IMPACT, OVERKILL_TIMING, overkillImpact } from '../src/hand/tools/impact-tuning';
import type { ImpactFrameKind } from '../src/core/contracts';

const light = (k: ImpactFrameKind) => FRAME_LUMINANCE[k] > 0.3;
const ROOM = 0.55;

/**
 * Play a run of impacts through the flash guard the way the engine does (rolling one-second window of
 * brightness changes, each change stamped at the moment it happens) and return every change time.
 */
function simulate(hits: { at: number; wanted: ImpactFrameKind[]; I: number; hold?: number }[]) {
  const changes: number[] = [];
  const played: { mode: string; seq: ImpactFrameKind[] }[] = [];
  let busyUntil = -1;
  for (const h of hits) {
    if (h.at < busyUntil) { played.push({ mode: 'ignored', seq: [] }); continue; }
    const recent = changes.filter((t) => t > h.at - 1000).length;
    const pick = chooseSequence(h.wanted, MAX_CHANGES_PER_S - recent);
    played.push(pick);
    if (pick.mode === 'calm') continue;
    const durs = frameDurations(pick.seq.length, h.I, h.hold ?? 1);
    const starts: number[] = [];
    let t = h.at;
    for (const d of durs) { starts.push(t); t += d; }
    const lums = [ROOM, ...pick.seq.map((k) => FRAME_LUMINANCE[k]), ROOM];
    for (let k = 1; k < lums.length; k++) if (isChange(lums[k - 1], lums[k])) changes.push(k - 1 < starts.length ? starts[k - 1] : t);
    busyUntil = t;
  }
  return { changes, played };
}

function maxInAnySecond(times: number[]) {
  let best = 0;
  for (const t of times) best = Math.max(best, times.filter((u) => u >= t && u < t + 1000).length);
  return best;
}

describe('impact frame sequences', () => {
  it('default sequences open on the line art and grow with the frame count', () => {
    for (let n = 1; n <= 8; n++) {
      const s = defaultSequence(n);
      expect(s.length).toBe(n);
      expect(s[0]).toBe('lines');
    }
    expect(defaultSequence(5)).toEqual(['lines', 'urchin', 'cross', 'beam', 'tint']);
  });

  it('fallbacks keep the frames but cost fewer brightness changes', () => {
    const want = defaultSequence(6);
    const one = oneInversion(want), short = shortInversion(want), dark = darkOnly(want);
    expect([...one].sort()).toEqual([...want].sort());
    expect(countChanges(one)).toBeLessThan(countChanges(want));
    expect(short.filter(light)).toEqual(['beam']);
    expect(countChanges(short)).toBeLessThanOrEqual(3);
    expect(dark.some(light)).toBe(false);
    expect(countChanges(dark)).toBe(2); // room -> black -> room: one flash
  });

  it('a single sequence never exceeds the cap on its own', () => {
    for (let n = 1; n <= 8; n++) expect(countChanges(defaultSequence(n))).toBeLessThanOrEqual(MAX_CHANGES_PER_S);
    for (let c = 0; c < 10; c++) expect(countChanges(overkillImpact(c).sequence!)).toBeLessThanOrEqual(4);
  });

  it('an Overkill combo stays under 3 flashes a second and still frames every hit', () => {
    // the fastest the Fist can land: one super punch per cooldown (the freeze only adds to the gap)
    const gap = OVERKILL_TIMING.cooldown * 1000 + 20;
    expect(gap).toBeGreaterThanOrEqual(500);
    const hits = Array.from({ length: 12 }, (_, c) => {
      const spec = overkillImpact(c);
      return { at: c * gap, wanted: [...spec.sequence!], I: spec.intensity, hold: spec.hold };
    });
    const { changes, played } = simulate(hits);
    expect(maxInAnySecond(changes)).toBeLessThanOrEqual(MAX_CHANGES_PER_S);
    // most hits still get a full-screen sequence (black frames with line art at least), not just calm
    expect(played.filter((p) => p.mode !== 'calm' && p.mode !== 'ignored').length).toBeGreaterThanOrEqual(8);
    expect(played.filter((p) => p.seq.some(light)).length).toBeGreaterThanOrEqual(5);
  });

  it('a bat combo and the home run that follows stay under the cap; the home run keeps its beam', () => {
    const swing = IMPACT.bat(1)!;
    const hits = [
      { at: 0, wanted: [...swing.sequence!], I: swing.intensity, hold: swing.hold },
      { at: 600, wanted: ['lines', 'urchin', 'cross', 'lines', 'beam', 'tint'] as ImpactFrameKind[], I: 1, hold: 1.2 },
      { at: 1300, wanted: [...swing.sequence!], I: swing.intensity, hold: swing.hold },
      { at: 1900, wanted: [...swing.sequence!], I: swing.intensity, hold: swing.hold },
    ];
    const { changes, played } = simulate(hits);
    expect(maxInAnySecond(changes)).toBeLessThanOrEqual(MAX_CHANGES_PER_S);
    expect(played[1].seq).toContain('beam');
  });

  it('a lone home run plays the full alternating sequence', () => {
    const { played } = simulate([{ at: 0, wanted: ['lines', 'urchin', 'cross', 'lines', 'beam', 'tint'], I: 1, hold: 1.2 }]);
    expect(played[0].mode).toBe('full');
    expect(played[0].seq).toEqual(['lines', 'urchin', 'cross', 'lines', 'beam', 'tint']);
  });

  it('frames are short cuts: at least two screen frames, a whole sequence well under half a second', () => {
    for (const n of [1, 4, 7]) {
      const d = frameDurations(n, 1.5, 1.25);
      expect(Math.min(...d)).toBeGreaterThanOrEqual(34);
      expect(d.reduce((a, b) => a + b, 0)).toBeLessThan(450);
    }
  });

  it('weak tools get no frame or a subtle one; the feather never', () => {
    expect(IMPACT.bat(0.2)).toBeNull();
    expect(IMPACT.taserFirstTouch()!.intensity).toBeLessThan(0.35);
    expect(IMPACT.soaked().word).toBe('SOAKED!');
  });
});
