/**
 * Creature babble: every speech-bubble line is "spoken" in a cartoon gibberish voice, one blip per
 * syllable, like a Saturday-morning critter. Deterministic per syllable (the same word always sounds
 * the same), shaped by the creature's own voice (pitch, formant size, speed) and by its mood.
 *
 *   const plan = planBabble('Is that all you got?!', 'angry');  // pure: timing for the typewriter
 *   speakBabble(bus, t, plan, voice, dest);                      // schedules the blips
 */
import type { Bus } from './synth';
import { noise, vocal } from './synth';

export type BabbleMood = 'idle' | 'curious' | 'happy' | 'dizzy' | 'scared' | 'sleepy' | 'hurt' | 'angry'
  | 'ko' | 'shocked' | 'giggly' | 'soggy';

export interface BabbleVoice {
  /** Base pitch multiplier (0.8..1.35, from the creature's name). */
  pitch: number;
  /** Formant scale: < 1 = bigger, boomier body; > 1 = smaller, squeakier. */
  size: number;
  /** Speaking-rate multiplier (> 1 = faster). */
  pace: number;
}

export interface BabbleSyllable {
  /** Seconds from the start of the line. */
  at: number;
  dur: number;
  /** Characters of the line revealed once this syllable starts (typewriter sync). */
  reveal: number;
  vowel: string;
  onset: 'plosive' | 'hiss' | 'soft' | 'none';
  /** Pitch multiplier for this blip (mood contour x punctuation x per-syllable hash). */
  pitch: number;
  /** Ending glide multiplier (> 1 rises, < 1 falls). */
  glide: number;
  gain: number;
}

export interface BabblePlan {
  text: string;
  syllables: BabbleSyllable[];
  /** Total spoken length in seconds. */
  dur: number;
  mood: BabbleMood;
}

/** How each mood colours the voice. */
const MOOD_VOICE: Record<BabbleMood, { pitch: number; rate: number; gain: number; tremolo?: number; spread: number; fall: number }> = {
  idle: { pitch: 1, rate: 1, gain: 1, spread: 0.12, fall: 0.12 },
  curious: { pitch: 1.08, rate: 1.05, gain: 0.95, spread: 0.16, fall: -0.05 },
  happy: { pitch: 1.18, rate: 1.15, gain: 1, spread: 0.22, fall: 0.05 },
  dizzy: { pitch: 0.95, rate: 0.8, gain: 0.9, tremolo: 5, spread: 0.3, fall: 0.1 },
  scared: { pitch: 1.4, rate: 1.35, gain: 0.95, tremolo: 11, spread: 0.1, fall: -0.05 },
  sleepy: { pitch: 0.74, rate: 0.62, gain: 0.7, spread: 0.06, fall: 0.25 },
  hurt: { pitch: 1.22, rate: 1.15, gain: 1.05, spread: 0.14, fall: 0.2 },
  angry: { pitch: 0.82, rate: 1.25, gain: 1.2, tremolo: 22, spread: 0.08, fall: -0.02 },
  ko: { pitch: 0.8, rate: 0.6, gain: 0.8, spread: 0.08, fall: 0.4 },
  shocked: { pitch: 1.25, rate: 1.4, gain: 1.05, tremolo: 34, spread: 0.18, fall: 0 },
  giggly: { pitch: 1.3, rate: 1.3, gain: 0.95, spread: 0.3, fall: 0 },
  soggy: { pitch: 0.86, rate: 0.78, gain: 0.85, tremolo: 6, spread: 0.06, fall: 0.18 },
};

/** Vowel -> [F1, F2] in Hz (cartoon-scaled), so different words really sound different. */
const FORMANTS: Record<string, [number, number]> = {
  a: [820, 1250], e: [520, 1850], i: [330, 2350], o: [540, 920], u: [360, 820], y: [340, 2150], '': [600, 1400],
};

const MAX_SYLLABLES = 14;
const BASE_SYL = 0.092; // seconds per syllable at rate 1
const WORD_GAP = 0.035;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/** The creature's voice from its name: pitch, body size and pace (stable per name). */
export function voiceFor(name: string, pitch: number): BabbleVoice {
  const a = hash(name + '#size'), b = hash(name + '#pace');
  return { pitch, size: 0.88 + a * 0.3, pace: 0.9 + b * 0.25 };
}

function onsetOf(c: string): BabbleSyllable['onset'] {
  if (!c) return 'none';
  if ('pbtdkgcq'.includes(c)) return 'plosive';
  if ('szfvhxj'.includes(c)) return 'hiss';
  return 'soft';
}

/**
 * Split a line into spoken syllables with timings. Pure (no audio), so the bubble can type the
 * text out in step with the voice, and tests can check it.
 */
export function planBabble(text: string, mood: BabbleMood = 'idle', pace = 1): BabblePlan {
  const mv = MOOD_VOICE[mood] ?? MOOD_VOICE.idle;
  const rate = mv.rate * pace;
  const syl: BabbleSyllable[] = [];
  const re = /[a-z']+|[.!?]+|[@#$%&*]+/gi;
  let m: RegExpExecArray | null;
  let t = 0;
  const lower = text.toLowerCase();
  const tokens: { word: string; end: number; punct: boolean }[] = [];
  while ((m = re.exec(lower))) tokens.push({ word: m[0], end: m.index + m[0].length, punct: /^[.!?]+$/.test(m[0]) });
  for (let w = 0; w < tokens.length && syl.length < MAX_SYLLABLES; w++) {
    const tok = tokens[w];
    if (tok.punct) {
      // "..." is a trailing-off pause; the last syllable before ! / ? gets an accent.
      const last = syl[syl.length - 1];
      if (tok.word.includes('...') || tok.word === '..') { t += 0.16 / rate; if (last) last.glide *= 0.82; }
      else if (last) {
        if (tok.word.includes('?')) { last.glide *= 1.32; last.pitch *= 1.04; }
        if (tok.word.includes('!')) { last.gain *= 1.25; last.pitch *= 1.1; }
        t += 0.06 / rate;
      }
      if (last) last.reveal = Math.max(last.reveal, tok.end);
      continue;
    }
    if (/^[@#$%&*]+$/.test(tok.word)) {
      // Comic-strip cursing (a "grawlix"): one sputtered blip per symbol.
      let pos = tok.end - tok.word.length;
      for (const c of tok.word) {
        if (syl.length >= MAX_SYLLABLES) break;
        pos++;
        const h = hash(c + 'grawlix');
        const dur = (BASE_SYL * 0.8) / rate;
        syl.push({ at: t, dur, reveal: pos, vowel: 'aeiou'[(h * 5) | 0], onset: h > 0.5 ? 'plosive' : 'hiss', pitch: 0.9 + h * 0.4, glide: 0.9, gain: 1.05 });
        t += dur + 0.01 / rate;
      }
      t += WORD_GAP / rate;
      continue;
    }
    const word = tok.word.replace(/'/g, '');
    const chunks = word.match(/[^aeiouy]*[aeiouy]+(?:[^aeiouy]+$)?|[^aeiouy]+/g) ?? [word];
    let pos = tok.end - tok.word.length;
    for (const ch of chunks) {
      if (syl.length >= MAX_SYLLABLES) break;
      pos += ch.length;
      const vm = /[aeiouy]/.exec(ch);
      const vowel = vm ? vm[0] : '';
      const h = hash(ch);
      const dur = (BASE_SYL * (0.75 + Math.min(ch.length, 5) * 0.09) * (vowel ? 1 : 0.7)) / rate;
      syl.push({
        at: t, dur, reveal: Math.min(tok.end, pos),
        vowel, onset: onsetOf(ch[0] === vowel ? '' : ch[0]),
        pitch: 1 + (h - 0.5) * 2 * mv.spread,
        glide: 1 + (hash(ch + '~') - 0.5) * 0.2,
        gain: 0.85 + h * 0.25,
      });
      t += dur + 0.012 / rate;
    }
    t += WORD_GAP / rate;
  }
  // Declination: lines drift down (or up for curious/scared), giggles bounce up and down.
  const n = syl.length;
  syl.forEach((s, i) => {
    const k = n > 1 ? i / (n - 1) : 0;
    s.pitch *= mv.pitch * (1 - mv.fall * k);
    if (mood === 'giggly') s.pitch *= i % 2 ? 1.18 : 0.94;
    if (mood === 'shocked' && i % 3 === 1) s.pitch *= 1.25; // st-st-stutter
  });
  // Typewriter: the whole text is out by the end of the voice, even past the syllable cap.
  if (n) syl[n - 1].reveal = text.length;
  return { text, syllables: syl, dur: n ? syl[n - 1].at + syl[n - 1].dur : 0, mood };
}

/** Schedule a planned line on the bus at time t (seconds, audio clock), routed into `dest`. */
export function speakBabble(bus: Bus, t: number, plan: BabblePlan, voice: BabbleVoice, dest: AudioNode): void {
  const mv = MOOD_VOICE[plan.mood] ?? MOOD_VOICE.idle;
  const f0 = 215 * voice.pitch;
  for (const s of plan.syllables) {
    const at = t + s.at;
    const f = f0 * s.pitch;
    const [f1, f2] = FORMANTS[s.vowel] ?? FORMANTS[''];
    const gain = 0.5 * mv.gain * s.gain;
    vocal(bus, at, {
      contour: [[0, f * 1.06], [s.dur * 0.35, f], [s.dur, f * s.glide]],
      formants: [f1 * voice.size, f2 * voice.size],
      dur: s.dur,
      gain,
      tremolo: mv.tremolo,
      dest,
    });
    if (s.onset === 'plosive') noise(bus, at, { filter: 'bandpass', freq: 1800 * voice.size, q: 1.2, dur: 0.018, gain: gain * 0.9, dest });
    else if (s.onset === 'hiss') noise(bus, at, { filter: 'highpass', freq: 4200, dur: Math.min(0.05, s.dur * 0.45), gain: gain * 0.45, dest });
  }
}
