/**
 * Impact frames per tool, in one place. Each function gets what actually landed (strength 0..1)
 * and returns the frame to play, or null. Intensity: 0..1 for ordinary tools (the bat's full swing
 * is the biggest), up to 1.5 for the Overkill Fist. See ImpactFrameOptions in core/contracts.ts.
 *
 *   tool           when                                      intensity   palette    frames
 *   feather, rag   never
 *   spray bottle   once per soaking (wet crosses 0.9)         0.3         water      1   "SOAKED!"
 *   taser          first touch of a zap                       0.25        electric   1
 *                  (short circuit, from the creature)         0.6         electric   2
 *   bare hand      slap >= 0.8; punch chains 4, 7, 10...      0.3-0.55    ink        1-2
 *   boxing gloves  every 2nd punch in a chain; hooks >= 0.72  0.4-0.65    red        1-2
 *   frying pan     slam; swipes >= 0.45                       0.4-0.7     ink        2
 *   mallet         slam; swipes >= 0.5                        0.45-0.7    red        2
 *   baseball bat   swings >= 0.35 (bunts never)               0.55-1.0    red        2-4 (longest hold)
 *                  (a launch into the wall: HOME RUN!)        1.0         gold       3
 *   Overkill Fist  EVERY hit, escalating with the chain       1.05-1.5    red / ink  2-5, word, crack from the 3rd
 */
import type { ImpactSpec } from './types';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (s: number, from: number, to: number) => clamp01((s - from) / (to - from));

export const IMPACT = {
  hand(s: number, chain: number, swipe: boolean): ImpactSpec | null {
    if (swipe) return s >= 0.8 ? { intensity: 0.3 + 0.2 * ramp(s, 0.8, 1), palette: 'ink', frames: 1 } : null;
    if (chain >= 4 && (chain - 4) % 3 === 0) return { intensity: Math.min(0.55, 0.3 + 0.03 * (chain - 4)), palette: 'ink', frames: chain >= 10 ? 2 : 1 };
    return null;
  },
  boxing(s: number, chain: number, swipe: boolean): ImpactSpec | null {
    if (swipe) return s >= 0.72 ? { intensity: 0.45 + 0.2 * ramp(s, 0.72, 0.9), palette: 'red', frames: s >= 0.85 ? 2 : 1 } : null;
    if (chain >= 1 && chain % 2 === 1) return { intensity: Math.min(0.6, 0.4 + 0.04 * chain), palette: 'red', frames: chain >= 5 ? 2 : 1 };
    return null;
  },
  malletSlam(s: number): ImpactSpec | null {
    return { intensity: 0.45 + 0.25 * s, palette: 'red', frames: 2 };
  },
  malletSwipe(s: number): ImpactSpec | null {
    return s >= 0.5 ? { intensity: 0.45 + 0.25 * ramp(s, 0.5, 0.85), palette: 'red', frames: 2 } : null;
  },
  panSlam(s: number): ImpactSpec | null {
    return { intensity: 0.4 + 0.3 * s, palette: 'ink', frames: 2 };
  },
  panSwipe(s: number): ImpactSpec | null {
    return s >= 0.45 ? { intensity: 0.4 + 0.3 * ramp(s, 0.45, 0.7), palette: 'ink', frames: 2 } : null;
  },
  /** The bat: the biggest of the ordinary tools. A full swing holds longest, flips through four frames. */
  bat(s: number): ImpactSpec | null {
    if (s < 0.35) return null;
    const k = ramp(s, 0.35, 1);
    return {
      intensity: 0.55 + 0.45 * k,
      palette: 'red',
      frames: k > 0.85 ? 4 : k > 0.45 ? 3 : 2,
      hold: 1 + 0.35 * k,
    };
  },
  taserFirstTouch(): ImpactSpec | null {
    return { intensity: 0.25, palette: 'electric', frames: 1 };
  },
  soaked(): ImpactSpec {
    return { intensity: 0.3, palette: 'water', frames: 1, word: 'SOAKED!' };
  },
};

/** The Overkill Fist's lettering, one per hit in a chain (the last ones repeat). */
export const OVERKILL_WORDS = ['KRAKOOM!', 'BADOOM!!', 'ZGRAAAK!', 'KA-THOOM!', 'WHUDOOOM!', 'MEGA THOOM!!', 'OVERKILL!!'];

/** Every hit gets the full show; a chain adds frames, lines, a crack and a longer hold. */
export function overkillImpact(chain: number): ImpactSpec {
  const c = Math.max(0, chain);
  const word = c < OVERKILL_WORDS.length ? OVERKILL_WORDS[c] : OVERKILL_WORDS[OVERKILL_WORDS.length - 3 + (c % 3)];
  return {
    intensity: Math.min(1.5, 1.05 + 0.09 * c),
    palette: c % 2 === 0 ? 'red' : 'ink',
    frames: Math.min(5, 2 + c),
    hold: 1 + 0.05 * Math.min(c, 5),
    word,
    crack: c >= 2 ? Math.min(1, 0.35 + 0.16 * (c - 2)) : 0,
  };
}
