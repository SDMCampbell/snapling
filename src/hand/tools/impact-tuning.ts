/**
 * Impact frames per tool, in one place. Each function gets what actually landed (strength 0..1)
 * and returns the frame to play, or null. Intensity: 0..1 for ordinary tools (the bat's full swing
 * is the biggest), up to 1.5 for the Overkill Fist. Below 0.35 the engine plays one subtle frame
 * over the scene (no flash). See ImpactFrameOptions in core/contracts.ts and the frame types there:
 * L = lines (line art on black), U = urchin (inverted), X = cross flare, B = beam (white-out), T = tint.
 *
 *   tool           when                                      intensity   palette    frames
 *   feather, rag   never
 *   spray bottle   once per soaking (wet crosses 0.9)         0.3         water      subtle, "SOAKED!" after
 *   taser          first touch of a zap                       0.25        electric   subtle
 *                  (short circuit, from the creature)         0.6         electric   L X
 *   bare hand      slap >= 0.8; punch chains 4, 7, 10...      0.3-0.55    ink        subtle / L
 *   boxing gloves  every 2nd punch in a chain; hooks >= 0.72  0.4-0.65    red        L / L X
 *   frying pan     slam; swipes >= 0.45                       0.4-0.7     ink        L X
 *   mallet         slam; swipes >= 0.5                        0.45-0.7    red        L X
 *   baseball bat   swings >= 0.35 (bunts never)               0.55-1.0    red        L X / L X U / L X U T (longest hold)
 *                  (a launch into the wall: HOME RUN!)        1.0         gold       L U X L B T, beam along the flight
 *   Overkill Fist  EVERY hit, escalating with the chain       1.05-1.5    purple     L X U T .. L X L X B U T, crack from the 3rd
 *                  (at most one super punch per OVERKILL_TIMING.cooldown s)
 *   slingshot      hard shots >= 0.8, bank shots always            0.35-0.5    red / gold subtle / L, "BANK SHOT!"
 *   Sky Anvil      every drop that lands, bigger in a row         1.05-1.4    ink        L B U .. L X L X B U T, beam from above, crack from the 3rd
 *                  (one drop per ANVIL_TIMING.cooldown s)
 *   banana peel    the landing after a wipeout (a slip at speed)   0.36-0.5    gold       subtle / L, "WIPEOUT!"
 *   Doodle Express the train hits it (every train that does)    1.15 / 1.3  red        L X U T; K.O.: L X L B U T, beam along the track
 *                  (one train at a time)
 *   Gravity Switch the slam into the ceiling (every flip)         1.1-1.35    purple     L X U T, beam straight up, crack at full charge
 *                  the slam back into the floor                  0.8-1.0     purple     L X L (no inversion); K.O.: L X L B U T
 *                  (one flip at a time: the two slams are most of a second apart)
 *   Black Hole     the spit (every hole that caught it)          1.1 / 1.25  void       L X U T, beam along the spit; K.O.: L X L B U T
 *                  (one hole per BLACKHOLE_TIMING.cooldown s)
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
  /**
   * The bat: the biggest of the ordinary tools. A full swing cuts line art, cross flare, urchin and
   * tinted urchin (one inversion: 3 brightness changes, so a swing a little later and the home run that
   * may follow still get frames) and holds longest.
   */
  bat(s: number): ImpactSpec | null {
    if (s < 0.35) return null;
    const k = ramp(s, 0.35, 1);
    return {
      intensity: 0.55 + 0.45 * k,
      palette: 'red',
      sequence: k > 0.85 ? ['lines', 'cross', 'urchin', 'tint'] : k > 0.45 ? ['lines', 'cross', 'urchin'] : ['lines', 'cross'],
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

/**
 * The Overkill Fist's rhythm, in seconds of live time (freezes from hit-stop and impact frames don't count):
 *   cooldown     a super punch (tap or uppercut) can't be thrown again until this long after the last one;
 *                presses in between do nothing (the cursor and the belt icon show a sweep until it's ready)
 *   chainWindow  landed hits this close keep the chain (and the punch strength) escalating; must stay well
 *                above the cooldown so a player who hits again as soon as it's ready still builds a chain
 */
export const OVERKILL_TIMING = {
  cooldown: 0.5,
  chainWindow: 1.6,
};

/** The Overkill Fist's sound words (popped up right after each frame), one per hit in a chain (the last ones repeat). */
export const OVERKILL_WORDS = ['KRAKOOM!', 'BADOOM!!', 'ZGRAAAK!', 'KA-THOOM!', 'WHUDOOOM!', 'MEGA THOOM!!', 'OVERKILL!!'];

/**
 * Every hit gets the full show; a chain adds frames, spikes, bursts, the white-out beam (from the 3rd
 * hit, stronger with the chain), a crack and a longer hold. The light frames come in one block (one
 * inversion per hit: 3-4 brightness changes), so about two hits a second fit under the flash cap;
 * the rest fall back to black frames with line art.
 */
export function overkillImpact(chain: number): ImpactSpec {
  const c = Math.max(0, chain);
  const word = c < OVERKILL_WORDS.length ? OVERKILL_WORDS[c] : OVERKILL_WORDS[OVERKILL_WORDS.length - 3 + (c % 3)];
  const sequence: ImpactSpec['sequence'] = c === 0
    ? ['lines', 'cross', 'urchin', 'tint']
    : c === 1
      ? ['lines', 'cross', 'lines', 'urchin', 'tint']
      : ['lines', 'cross', 'lines', 'cross', 'beam', 'urchin', 'tint'];
  return {
    intensity: Math.min(1.5, 1.05 + 0.09 * c),
    palette: 'purple',
    sequence,
    hold: 1 + 0.05 * Math.min(c, 5),
    word,
    crack: c >= 2 ? Math.min(1, 0.35 + 0.16 * (c - 2)) : 0,
  };
}

/**
 * The Sky Anvil's rhythm, in seconds of live time: one drop per `cooldown` (counted from the tap; the fall
 * itself takes about half a second), and drops within `chainWindow` of each other grow bigger.
 */
export const ANVIL_TIMING = {
  cooldown: 1.0,
  chainWindow: 2.4,
};

export const ANVIL_WORDS = ['KA-CHUNK!', 'KLANNNG!!', "ANVIL'D!!!", 'MEGA-CHUNK!!!'];

/**
 * A landing anvil: the white-out beam always comes straight down from above (the blow's direction), the
 * frames grow with each drop in a row (they grow bigger too) and the third cracks the screen. One
 * inversion per drop, so the cooldown keeps it well inside the flash cap.
 */
export function anvilImpact(chain: number): ImpactSpec {
  const c = Math.max(0, chain);
  const word = ANVIL_WORDS[Math.min(c, ANVIL_WORDS.length - 1)];
  const sequence: ImpactSpec['sequence'] = c === 0
    ? ['lines', 'beam', 'urchin']
    : c === 1
      ? ['lines', 'cross', 'beam', 'urchin', 'tint']
      : ['lines', 'cross', 'lines', 'beam', 'urchin', 'tint'];
  return {
    intensity: Math.min(1.4, 1.05 + 0.15 * c),
    palette: 'ink',
    sequence,
    hold: 1.05 + 0.05 * Math.min(c, 3),
    word,
    crack: c >= 2 ? Math.min(0.9, 0.5 + 0.15 * (c - 2)) : 0,
  };
}

/** A slingshot ball: a bank shot (it bounced off the room first) always gets a gold frame and its word; a hard straight shot a faint one. */
export function slingImpact(s: number, bank: boolean): ImpactSpec | null {
  if (bank) return { intensity: 0.4 + 0.15 * ramp(s, 0.5, 1), palette: 'gold', frames: 1, word: 'BANK SHOT!' };
  return s >= 0.8 ? { intensity: 0.35, palette: 'red', frames: 1 } : null;
}

/**
 * The Pocket Black Hole's rhythm, in seconds of live time: one hole per `cooldown`, counted from the tap
 * (the hole itself lasts about 1.1 s before it spits, then collapses).
 */
export const BLACKHOLE_TIMING = {
  cooldown: 1.4,
};

/**
 * The spit out of the black hole: a full sequence in the hot 'void' tint, the white-out beam streaking
 * along the way it's spat (`dir`). One inversion per hole, and at most one hole every BLACKHOLE_TIMING.cooldown
 * seconds, so it stays well inside the flash cap. A K.O. spit gets a longer cut and its own word. The
 * beam streaks along the hit's direction, which the hole sets to the way it spits.
 */
export function blackholeImpact(ko: boolean): ImpactSpec {
  return {
    intensity: ko ? 1.25 : 1.1,
    palette: 'void',
    sequence: ko ? ['lines', 'cross', 'lines', 'beam', 'urchin', 'tint'] : ['lines', 'cross', 'urchin', 'tint'],
    hold: ko ? 1.15 : 1.05,
    word: ko ? 'SPAGHETTIFIED!!' : 'PTOOIE!!',
  };
}

/** A banana-peel slip: only a wipeout (it crossed the peel at speed) gets a frame, a small gold one, as it lands on its back. */
export function peelImpact(slip: number): ImpactSpec | null {
  return slip >= 0.8 ? { intensity: 0.36 + 0.14 * ramp(slip, 0.8, 1), palette: 'gold', frames: 1, word: 'WIPEOUT!' } : null;
}

export const EXPRESS_WORDS = ['CHOO-CHOO!!', 'ALL ABOARD!!', 'WHOO-WHOOO!!', 'NEXT STOP: WALL!!'];

/**
 * The Doodle Express hits it: a full sequence, the beam streaking along the track (the blow's direction).
 * One inversion per train and only one train at a time (it has to cross the room and clear the line first),
 * so it stays well inside the flash cap. The words take turns (`n` = trains that have hit so far).
 */
export function expressImpact(ko: boolean, n: number): ImpactSpec {
  return {
    intensity: ko ? 1.3 : 1.15,
    palette: 'red',
    sequence: ko ? ['lines', 'cross', 'lines', 'beam', 'urchin', 'tint'] : ['lines', 'cross', 'urchin', 'tint'],
    hold: ko ? 1.15 : 1.05,
    word: ko ? 'END OF THE LINE!!' : EXPRESS_WORDS[Math.max(0, Math.floor(n)) % EXPRESS_WORDS.length],
  };
}

/**
 * The Gravity Switch's two slams. Into the ceiling: the full sequence, bigger with the charge, the beam
 * straight up, a crack at (nearly) full charge. Back into the floor, most of a second later: black frames
 * with line art only (no second inversion so soon, whatever the flash guard would allow), unless it's the K.O.
 */
export function gravityImpact(up: boolean, charge: number, ko: boolean): ImpactSpec {
  const c = clamp01(charge);
  if (ko) return { intensity: 1.3, palette: 'purple', sequence: ['lines', 'cross', 'lines', 'beam', 'urchin', 'tint'], hold: 1.15, word: 'WHAT GOES UP!!' };
  if (up) {
    return {
      intensity: 1.1 + 0.25 * c,
      palette: 'purple',
      sequence: c >= 0.7 ? ['lines', 'cross', 'lines', 'beam', 'urchin', 'tint'] : ['lines', 'cross', 'urchin', 'tint'],
      hold: 1.05 + 0.1 * c,
      word: c >= 0.95 ? 'CEILING!!!' : 'CEILING!!',
      crack: c >= 0.95 ? 0.6 : 0,
    };
  }
  return { intensity: 0.8 + 0.2 * c, palette: 'purple', sequence: ['lines', 'cross', 'lines'], hold: 1, word: '...AND BACK!!' };
}
