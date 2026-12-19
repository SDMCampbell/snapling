import { describe, expect, it } from 'vitest';
import { planBabble, voiceFor } from '../src/audio/babble';

describe('creature babble plan', () => {
  it('splits a line into syllables in order and reveals the whole text by the end', () => {
    const p = planBabble('Is that all you got?!', 'angry');
    expect(p.syllables.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < p.syllables.length; i++) {
      expect(p.syllables[i].at).toBeGreaterThan(p.syllables[i - 1].at);
      expect(p.syllables[i].reveal).toBeGreaterThanOrEqual(p.syllables[i - 1].reveal);
    }
    expect(p.syllables[p.syllables.length - 1].reveal).toBe('Is that all you got?!'.length);
    expect(p.dur).toBeGreaterThan(0.3);
    expect(p.dur).toBeLessThan(2.5);
  });

  it('is deterministic: the same word always sounds the same', () => {
    const a = planBabble('Bring it!', 'angry'), b = planBabble('Bring it!', 'angry');
    expect(a).toEqual(b);
  });

  it('mood changes the voice: K.O. is slow and low, scared is fast and high', () => {
    const line = 'Put me down please';
    const ko = planBabble(line, 'ko'), scared = planBabble(line, 'scared');
    expect(ko.dur).toBeGreaterThan(scared.dur * 1.6);
    const avg = (p: typeof ko) => p.syllables.reduce((s, x) => s + x.pitch, 0) / p.syllables.length;
    expect(avg(scared)).toBeGreaterThan(avg(ko) * 1.4);
  });

  it('questions rise at the end, long lines are capped', () => {
    const q = planBabble('Whatcha doing?', 'curious');
    expect(q.syllables[q.syllables.length - 1].glide).toBeGreaterThan(1.15);
    const long = planBabble('a b c d e f g h i j k l m n o p q r s t u v w x y z', 'idle');
    expect(long.syllables.length).toBeLessThanOrEqual(14);
    expect(long.syllables[long.syllables.length - 1].reveal).toBe(51);
  });

  it('sputters comic cursing and stays silent on empty lines', () => {
    expect(planBabble('@#%&!', 'dizzy').syllables.length).toBe(4);
    expect(planBabble('...', 'ko').syllables.length).toBe(0);
  });

  it('each creature has its own voice', () => {
    const a = voiceFor('Bean', 1), b = voiceFor('Washer', 1);
    expect(a).not.toEqual(b);
    expect(a.size).toBeGreaterThan(0.8); expect(a.size).toBeLessThan(1.25);
  });
});
