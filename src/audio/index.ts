/**
 * Snapling SFX: cartoon slapstick, fully synthesized with WebAudio (no files, no packages).
 *
 *   import { sfx } from '../audio';
 *   sfx.unlock();              // call from a user gesture (UI does this on first pointerdown)
 *   sfx.punch(0.8); sfx.voice('oof', sfx.pitchFor('Bean'));
 *
 * Signal chain: voices -> master gain (mute) -> bus compressor -> brick-wall limiter -> speakers,
 * so flurries of hits stay loud but never clip. Every sound is throttled per kind, randomised a
 * little in pitch, and dropped if too many voices are already ringing.
 */
import { makeNoise, noise, tone, vary, vocal, type Bus } from './synth';
import { planBabble, speakBabble, voiceFor, type BabbleMood, type BabblePlan } from './babble';

export { planBabble, voiceFor, type BabbleMood, type BabblePlan } from './babble';

export type VoiceKind = 'oof' | 'eep' | 'grumble' | 'giggle' | 'hey' | 'ow';

const MUTE_KEY = 'snapling.muted';
const MAX_VOICES = 28;

/** Minimum spacing between two sounds of the same kind (seconds). */
const THROTTLE: Record<string, number> = {
  punch: 0.035, slap: 0.04, whoosh: 0.11, grab: 0.08, throw: 0.15, smash: 0.09, squish: 0.12,
  voice: 0.32, clatter: 0.07, ko: 1.2, heal: 0.4, click: 0.03,
  // tools
  boxing: 0.05, bell: 0.9, boing: 0.12, crack: 0.08, cheer: 1.5, bong: 0.12, zapTick: 0.085, shortCircuit: 0.6,
  splashTick: 0.11, drip: 0.09, snap: 0.07, tickle: 0.12, equip: 0.15, toolbox: 0.2,
  growl: 0.8, counter: 0.6, glass: 0.6, finisher: 1.5, block: 0.06, clank: 0.06, sweep: 1.2,
  tink: 0.1, thump: 0.1, bwomp: 0.12, gulp: 0.4, cannon: 0.8, overkill: 0.12,
  anvil: 0.2, anvilWhistle: 0.3, anvilThud: 0.2,
  plungerFire: 0.12, plungerStick: 0.08, plungerPop: 0.1,
  holeOpen: 0.5, holeSpit: 0.3, holeFizzle: 0.3,
  bubbleBlow: 0.25, bubblePlip: 0.07, bubbleEngulf: 0.5, bubblePop: 0.12,
  slingStretch: 0.3, slingTwang: 0.12, slingHit: 0.06, slingBounce: 0.05,
  peelToss: 0.15, peelSplat: 0.1, peelSlip: 0.25,
  trackLay: 0.2, trainWhistle: 0.6, trainHit: 0.3, trainToot: 0.3,
  gravityCharge: 0.3, gravityFlip: 0.6, gravityBack: 0.4, gravityRattle: 0.15,
  // room gadgets
  gLoad: 0.4, gStart: 0.4, gPay: 0.8, tick: 0.05,
};

/**
 * Level trims per sound (x amplitude), from the offline loudness pass over every weapon (run 2, v36): each
 * sound rendered on its own with renderOffline and compared by its loudest 50 ms. Payoff hits sit around
 * -5 to -11 dB, a tool's signature cue (a whistle, a flip) around -13 to -20 dB, small cues (a toss, a
 * whoosh, a tick) around -28 to -36 dB. Sounds not listed play as written.
 */
const LEVEL: Record<string, number> = {
  anvilWhistle: 1.6, plungerStick: 1.6,
  peelToss: 1.8, peelSlip: 1.4,
  trackLay: 4, trainWhistle: 2, trainHit: 1.33,
  gravityCharge: 1.9, gravityFlip: 1.6, gravityBack: 1.6, gravityRattle: 4,
};

/** A bus `level` times as loud as `bus` (a gain node in front of it; freed with the sounds that use it). */
function trimmed(bus: Bus, level: number | undefined): Bus {
  if (!level || level === 1) return bus;
  const g = bus.ctx.createGain();
  g.gain.value = level;
  g.connect(bus.out);
  return { ctx: bus.ctx, out: g, noise: bus.noise };
}

/** The room gadgets (src/room/attractions.ts). */
export type GadgetSound = 'washer' | 'toaster' | 'microwave' | 'press';

/** Continuous sounds: tools (taser buzz, spray hiss, start on 'tool-start', stop on 'tool-stop') and gadgets (spin cycle, microwave hum). */
export type LoopKind = 'taser' | 'spray' | 'washer' | 'microwave';
export const TOOL_LOOPS: readonly LoopKind[] = ['taser', 'spray'];

class SfxEngine {
  private ctx: AudioContext | null = null;
  private bus: Bus | null = null;
  private master: GainNode | null = null;
  private last = new Map<string, number>();
  private voices = 0;
  private _muted = readMuted();
  private muteCbs = new Set<(m: boolean) => void>();
  private loops = new Map<LoopKind, { stop: (t: number) => void; timer: number }>();
  private babbleOut: GainNode | null = null;
  private offline: { bus: Bus; at: number } | null = null;
  private babbleUntil = 0;
  /** The last line spoken (tests / debugging). */
  lastBabble: { text: string; mood: BabbleMood; syllables: number; at: number } | null = null;

  get muted() { return this._muted; }
  get unlocked() { return !!this.ctx && this.ctx.state === 'running'; }

  setMuted(m: boolean) {
    this._muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* private mode */ }
    if (m) { this.stopAllLoops(); this.hush(); }
    if (this.ctx && this.master) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(m ? 0 : 0.9, t, 0.03);
    }
    this.muteCbs.forEach((cb) => cb(m));
  }
  onMuteChange(cb: (m: boolean) => void) { this.muteCbs.add(cb); return () => { this.muteCbs.delete(cb); }; }

  /** Create/resume the AudioContext. Must run inside a user gesture on iOS/Chrome autoplay policy. */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        const ctx = new AC({ latencyHint: 'interactive' });
        const master = ctx.createGain();
        master.gain.value = this._muted ? 0 : 0.9;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 6;
        comp.attack.value = 0.003; comp.release.value = 0.18;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20;
        limiter.attack.value = 0.001; limiter.release.value = 0.08;
        master.connect(comp).connect(limiter).connect(ctx.destination);
        this.ctx = ctx;
        this.master = master;
        this.bus = { ctx, out: master, noise: makeNoise(ctx) };
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch (e) {
      console.warn('[audio] unavailable:', e);
    }
  }

  /** Per-creature voice pitch from its name (0.8..1.35), so each critter sounds like itself. */
  pitchFor(name: string): number {
    let h = 2166136261;
    for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 0.8 + ((h >>> 0) % 1000) / 1000 * 0.55;
  }

  /** Returns the bus + start time if this sound may play now, else null. */
  private gate(kind: string, durS: number, essential = false): [Bus, number] | null {
    if (this.offline) return [trimmed(this.offline.bus, LEVEL[kind]), this.offline.at];
    const ctx = this.ctx, bus = this.bus;
    if (!ctx || !bus || this._muted || ctx.state !== 'running') return null;
    const now = ctx.currentTime;
    const prev = this.last.get(kind) ?? -1;
    if (now - prev < (THROTTLE[kind] ?? 0.03)) return null;
    if (this.voices >= MAX_VOICES && !essential) return null;
    this.last.set(kind, now);
    this.voices++;
    setTimeout(() => { this.voices = Math.max(0, this.voices - 1); }, durS * 1000 + 60);
    return [trimmed(bus, LEVEL[kind]), now + 0.005];
  }

  // ---------------------------------------------------------------- impacts

  punch(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('punch', 0.3, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.07) * (1.15 - s * 0.35);
    tone(bus, t, { from: 170 * p, to: 42 * p, glide: 0.16, dur: 0.2 + s * 0.12, gain: 0.55 + s * 0.45 });
    tone(bus, t, { type: 'triangle', from: 110 * p, to: 55 * p, dur: 0.14, gain: 0.3 + s * 0.2 });
    noise(bus, t, { filter: 'lowpass', freq: 2600 + s * 2000, freqTo: 300, dur: 0.06 + s * 0.04, gain: 0.35 + s * 0.4 });
  }

  slap(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('slap', 0.2, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 2600 * vary(0.12), q: 0.9, dur: 0.07 + s * 0.05, gain: 0.6 + s * 0.4 });
    noise(bus, t, { filter: 'highpass', freq: 5000, dur: 0.035, gain: 0.45 + s * 0.3 });
    tone(bus, t, { from: 240 * vary(0.06), to: 110, dur: 0.08, gain: 0.25 + s * 0.2 });
  }

  /** Thrown creature hits the room: boom + crunch grains + a wet splat on big ones. */
  smash(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('smash', 0.6, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.06);
    tone(bus, t, { from: 95 * p, to: 32, dur: 0.3 + s * 0.25, gain: 0.6 + s * 0.4 });
    noise(bus, t, { filter: 'lowpass', freq: 1400, freqTo: 200, dur: 0.18 + s * 0.15, gain: 0.5 + s * 0.4 });
    const grains = 2 + Math.round(s * 4);
    for (let i = 0; i < grains; i++) {
      noise(bus, t + 0.012 * i + Math.random() * 0.03, { filter: 'bandpass', freq: 900 + Math.random() * 1800, q: 3, dur: 0.04, gain: 0.3 + s * 0.3 });
    }
    if (s > 0.45) noise(bus, t + 0.02, { filter: 'lowpass', freq: 3200, freqTo: 260, q: 2, dur: 0.26, gain: 0.35 * s });
  }

  /** Jelly wobble after an impact. */
  squish(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('squish', 0.45); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 260 * vary(0.1), to: 150, dur: 0.3 + s * 0.15, gain: 0.12 + s * 0.12, vibrato: { rate: 13 + Math.random() * 4, depth: 40 + s * 40 } });
  }

  /**
   * What the creature's body sounds like after an impact (its material, guessed from its colours):
   * jelly squishes (the classic), hard things clink, plush things thump, rubbery things bwomp.
   */
  body(material: 'jelly' | 'hard' | 'plush' | 'rubber', strength: number) {
    const s = clamp01(strength);
    if (material === 'hard') {
      // a struck mug: a short inharmonic ring (bell-ish partials), brighter when harder
      const g = this.gate('tink', 0.35); if (!g) return;
      const [bus, t] = g;
      const f = 1250 * vary(0.08) * (1 + s * 0.15);
      tone(bus, t, { type: 'sine', from: f, dur: 0.22 + s * 0.12, gain: 0.13 + s * 0.12, attack: 0.002 });
      tone(bus, t, { type: 'sine', from: f * 2.76, dur: 0.12 + s * 0.06, gain: 0.06 + s * 0.05, attack: 0.002 });
      tone(bus, t, { type: 'sine', from: f * 5.4, dur: 0.06, gain: 0.03 + s * 0.03, attack: 0.001 });
      noise(bus, t, { filter: 'highpass', freq: 4500, dur: 0.02, gain: 0.12 + s * 0.1 });
    } else if (material === 'plush') {
      // a punched cushion: a dull, padded whump (all low end, no ring)
      const g = this.gate('thump', 0.3); if (!g) return;
      const [bus, t] = g;
      noise(bus, t, { filter: 'lowpass', freq: 380, freqTo: 110, q: 0.5, dur: 0.16 + s * 0.08, gain: 0.4 + s * 0.3, attack: 0.008 });
      tone(bus, t, { from: 105 * vary(0.08), to: 58, dur: 0.14 + s * 0.06, gain: 0.2 + s * 0.14, attack: 0.004 });
    } else if (material === 'rubber') {
      // a rubber toy: a squeaky pitch-bend bwomp
      const g = this.gate('bwomp', 0.4); if (!g) return;
      const [bus, t] = g;
      const p = vary(0.1);
      tone(bus, t, { type: 'triangle', from: 380 * p, to: 140 * p, glide: 0.2, dur: 0.24 + s * 0.1, gain: 0.16 + s * 0.14 });
      tone(bus, t, { type: 'sine', from: 760 * p, to: 280 * p, glide: 0.18, dur: 0.16, gain: 0.04 + s * 0.04 });
    } else {
      this.squish(s);
    }
  }

  /** Voxel chunks knocked off: little plastic clicks clattering away. */
  clatter(count: number) {
    const n = Math.min(7, Math.max(1, Math.round(count / 2)));
    const g = this.gate('clatter', 0.4); if (!g) return;
    const [bus, t] = g;
    for (let i = 0; i < n; i++) {
      const dt = i * 0.035 + Math.random() * 0.05;
      noise(bus, t + dt, { filter: 'bandpass', freq: 1800 + Math.random() * 2200, q: 7, dur: 0.03, gain: 0.35, pan: Math.random() * 1.4 - 0.7 });
      tone(bus, t + dt, { type: 'triangle', from: 900 + Math.random() * 900, dur: 0.05, gain: 0.08 });
    }
  }

  // ---------------------------------------------------------------- hand

  /** Fast hand swing through the air. speed in m/s. */
  whoosh(speed: number) {
    const s = clamp01(speed / 9);
    if (s < 0.12) return;
    const g = this.gate('whoosh', 0.3); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 380, freqTo: 1500 + s * 1500, q: 1.6, dur: 0.16 + s * 0.12, gain: 0.08 + s * 0.22, attack: 0.04 });
  }

  grab() {
    const g = this.gate('grab', 0.12); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 380 * vary(0.08), to: 950, dur: 0.07, gain: 0.3 });
    noise(bus, t, { filter: 'highpass', freq: 3500, dur: 0.02, gain: 0.15 });
  }

  throwSwoosh(speed: number) {
    const s = clamp01(speed / 10);
    const g = this.gate('throw', 0.5); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 300, freqTo: 2400 + s * 1500, q: 1.2, dur: 0.3 + s * 0.15, gain: 0.15 + s * 0.25, attack: 0.05 });
    tone(bus, t, { from: 300, to: 700 + s * 500, dur: 0.25, gain: 0.05 + s * 0.05 });
  }

  // ---------------------------------------------------------------- creature

  voice(kind: VoiceKind, pitch = 1) {
    // While the creature is talking, the line is its voice: no grunts on top of the words.
    if (!this.offline && this.ctx && this.ctx.currentTime < this.babbleUntil) return;
    const g = this.gate('voice', 0.6); if (!g) return;
    const [bus, t] = g;
    const p = pitch * vary(0.05);
    switch (kind) {
      case 'oof':
        vocal(bus, t, { contour: [[0, 300 * p], [0.08, 230 * p], [0.22, 150 * p]], formants: [550, 950], dur: 0.24, gain: 0.32 });
        break;
      case 'ow':
        vocal(bus, t, { contour: [[0, 340 * p], [0.07, 420 * p], [0.3, 210 * p]], formants: [700, 1100], dur: 0.32, gain: 0.32 });
        break;
      case 'eep':
        vocal(bus, t, { contour: [[0, 620 * p], [0.12, 980 * p]], formants: [320, 2400], dur: 0.14, gain: 0.26 });
        break;
      case 'grumble':
        vocal(bus, t, { contour: [[0, 150 * p], [0.15, 120 * p], [0.3, 160 * p], [0.5, 110 * p]], formants: [650, 1150], dur: 0.55, gain: 0.3, tremolo: 18 });
        break;
      case 'giggle':
        for (let i = 0; i < 3; i++) vocal(bus, t + i * 0.09, { contour: [[0, 520 * p], [0.06, 640 * p]], formants: [400, 2000], dur: 0.07, gain: 0.22 });
        break;
      case 'hey':
        vocal(bus, t, { contour: [[0, 280 * p], [0.12, 400 * p], [0.22, 360 * p]], formants: [600, 1800], dur: 0.24, gain: 0.28 });
        break;
    }
  }

  /** Knockout: ring-side bell (inharmonic partials) + descending slide whistle. */
  ko() {
    const g = this.gate('ko', 1.8, true); if (!g) return;
    const [bus, t] = g;
    for (const [mult, gain, dur] of [[1, 0.35, 1.4], [2.76, 0.16, 0.9], [5.4, 0.08, 0.6], [8.93, 0.04, 0.4]] as const) {
      tone(bus, t, { from: 640 * mult, dur, gain, attack: 0.002 });
      tone(bus, t + 0.22, { from: 640 * mult, dur: dur * 0.8, gain: gain * 0.8, attack: 0.002 });
    }
    tone(bus, t + 0.45, { type: 'sine', from: 1500, to: 260, glide: 1.0, dur: 1.05, gain: 0.22, attack: 0.03, vibrato: { rate: 7, depth: 30 } });
  }

  heal() {
    const g = this.gate('heal', 0.9, true); if (!g) return;
    const [bus, t] = g;
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      tone(bus, t + i * 0.07, { from: f, dur: 0.5, gain: 0.14, attack: 0.005 });
      tone(bus, t + i * 0.07, { type: 'triangle', from: f * 2, dur: 0.25, gain: 0.04 });
    });
    noise(bus, t, { filter: 'highpass', freq: 7000, dur: 0.6, gain: 0.05, attack: 0.1 });
  }

  /**
   * The creature says a line in its own gibberish voice (one blip per syllable). A new line cuts
   * off the previous one. Returns the plan when it plays (for typewriter sync), else null.
   */
  speak(text: string, name: string, mood: BabbleMood = 'idle', delayS = 0, paceScale = 1): BabblePlan | null {
    const voice = voiceFor(name, this.pitchFor(name));
    const plan = planBabble(text, mood, voice.pace * paceScale);
    if (this.offline) { speakBabble(this.offline.bus, this.offline.at + delayS, plan, voice, this.offline.bus.out); return plan; }
    const ctx = this.ctx, bus = this.bus;
    if (!ctx || !bus || this._muted || ctx.state !== 'running') return null;
    if (!plan.syllables.length) return null;
    this.hush();
    const t = ctx.currentTime + 0.01 + Math.max(0, delayS);
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(bus.out);
    speakBabble(bus, t, plan, voice, out);
    this.babbleOut = out;
    this.babbleUntil = t + plan.dur;
    this.lastBabble = { text, mood, syllables: plan.syllables.length, at: performance.now() };
    setTimeout(() => { if (this.babbleOut === out) this.babbleOut = null; out.disconnect(); }, (delayS + plan.dur) * 1000 + 400);
    return plan;
  }

  /** Cut the creature off mid-sentence (a new line, a K.O., leaving the screen). */
  hush() {
    const out = this.babbleOut, ctx = this.ctx;
    this.babbleOut = null;
    this.babbleUntil = 0;
    if (!out || !ctx) return;
    const t = ctx.currentTime;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(out.gain.value, t);
    out.gain.linearRampToValueAtTime(0, t + 0.04);
  }

  /** Whether the creature is mid-sentence. */
  get speaking() { return !!this.ctx && this.ctx.currentTime < this.babbleUntil; }

  /**
   * Render sounds offline (no speakers) for a listen check. Inside `draw`, call `at(seconds)` to
   * move the playhead, then any sfx method (`sfx.punch(0.8)`, `sfx.speak(...)`) as usual: throttles
   * and the mute switch are bypassed. Returns the mono samples. Used by dev scripts to plot sounds.
   */
  async renderOffline(seconds: number, draw: (sfx: SfxEngine, at: (s: number) => void) => void, sampleRate = 22050): Promise<Float32Array> {
    const ctx = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate);
    const bus: Bus = { ctx: ctx as unknown as AudioContext, out: ctx.destination, noise: makeNoise(ctx as unknown as AudioContext) };
    this.offline = { bus, at: 0 };
    try { draw(this, (s) => { if (this.offline) this.offline.at = s; }); } finally { this.offline = null; }
    const buf = await ctx.startRendering();
    return buf.getChannelData(0);
  }

  /** K.O. finisher: a sub boom and a slowed-down whoosh under the bell (time has slowed). */
  finisher() {
    const g = this.gate('finisher', 1.4, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 72, to: 28, glide: 0.9, dur: 1.1, gain: 0.75, attack: 0.01 });
    tone(bus, t, { type: 'triangle', from: 144, to: 50, glide: 0.7, dur: 0.8, gain: 0.25 });
    noise(bus, t, { filter: 'lowpass', freq: 900, freqTo: 120, q: 1.5, dur: 1.0, gain: 0.35, attack: 0.02 });
    noise(bus, t + 0.05, { filter: 'bandpass', freq: 700, freqTo: 180, q: 2, dur: 0.9, gain: 0.18, attack: 0.15 });
  }

  // ---------------------------------------------------------------- fighting back

  /** Wind-up: a rising, rumbling growl under the creature's line (a fuse being lit). */
  growl() {
    const g = this.gate('growl', 1.1); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'sawtooth', from: 70, to: 140, dur: 0.95, gain: 0.16, attack: 0.25, vibrato: { rate: 24, depth: 14 } });
    noise(bus, t, { filter: 'lowpass', freq: 300, freqTo: 900, dur: 0.95, gain: 0.12, attack: 0.3 });
  }

  /** Counter hit: a bright ding-ding plus a fat thwack. */
  counter() {
    const g = this.gate('counter', 1.2, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 130, to: 40, glide: 0.2, dur: 0.3, gain: 0.8 });
    noise(bus, t, { filter: 'lowpass', freq: 2400, freqTo: 300, dur: 0.12, gain: 0.6 });
    for (const [dt, f] of [[0.03, 1318.5], [0.15, 1760]] as const) {
      tone(bus, t + dt, { from: f, dur: 0.6, gain: 0.2, attack: 0.002 });
      tone(bus, t + dt, { type: 'triangle', from: f * 2.76, dur: 0.3, gain: 0.06, attack: 0.002 });
    }
  }

  /** A tin can knocked flying: a hollow, slightly detuned tin clank (stronger = brighter, louder). */
  clank(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('clank', 0.35); if (!g) return;
    const [bus, t] = g;
    const f = 520 + Math.random() * 260 + s * 200;
    const pan = Math.random() * 1.2 - 0.6;
    for (const [m, gain] of [[1, 0.16], [2.71, 0.09], [4.13, 0.05]] as const) {
      tone(bus, t, { type: 'triangle', from: f * m, to: f * m * 0.97, dur: 0.12 + 0.1 * s, gain: gain * (0.5 + 0.5 * s), attack: 0.001, pan });
    }
    noise(bus, t, { filter: 'bandpass', freq: 3200, q: 2.5, dur: 0.03, gain: 0.25 * (0.4 + 0.6 * s), pan });
  }

  /** Stuffed into the cannon: a muffled gulp, then the fuse hisses (about as long as the fuse). */
  cannonLoad(fuseS = 1.1) {
    const g = this.gate('gulp', fuseS + 0.2, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 320, to: 120, dur: 0.14, gain: 0.35, attack: 0.004 });
    noise(bus, t, { filter: 'lowpass', freq: 700, dur: 0.1, gain: 0.25 });
    noise(bus, t + 0.12, { filter: 'highpass', freq: 4200, dur: fuseS - 0.1, gain: 0.13, attack: 0.05 });
    noise(bus, t + 0.12, { filter: 'bandpass', freq: 2600, freqTo: 3600, q: 4, dur: fuseS - 0.1, gain: 0.06, attack: 0.05 });
  }

  /** The cannon goes off: a deep boom, a bright crack and a puff. */
  cannonBoom() {
    const g = this.gate('cannon', 0.9, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 110, to: 30, glide: 0.5, dur: 0.7, gain: 0.85, attack: 0.002 });
    noise(bus, t, { filter: 'bandpass', freq: 1800, q: 0.8, dur: 0.06, gain: 0.7 });
    noise(bus, t, { filter: 'lowpass', freq: 1600, freqTo: 140, dur: 0.6, gain: 0.6, attack: 0.003 });
    noise(bus, t + 0.04, { filter: 'bandpass', freq: 500, freqTo: 220, q: 1.2, dur: 0.45, gain: 0.2, attack: 0.04 });
  }

  // ---------------------------------------------------------------- room gadgets

  /** It went in: a door slam, a clunk into a slot, a thunk on the press bed. */
  gadgetLoad(id: GadgetSound) {
    const g = this.gate('gLoad', 0.5, true); if (!g) return;
    const [bus, t] = g;
    if (id === 'washer') {
      tone(bus, t, { from: 180, to: 90, dur: 0.12, gain: 0.4 });
      noise(bus, t, { filter: 'lowpass', freq: 900, dur: 0.08, gain: 0.35 });
      noise(bus, t + 0.05, { filter: 'bandpass', freq: 600, freqTo: 300, q: 1.5, dur: 0.35, gain: 0.18, attack: 0.03 }); // slosh
    } else if (id === 'toaster') {
      tone(bus, t, { from: 260, to: 140, dur: 0.1, gain: 0.35 });
      for (let k = 0; k < 4; k++) tone(bus, t + 0.12 + k * 0.035, { type: 'square', from: 1400 + k * 90, dur: 0.02, gain: 0.05, attack: 0.001 }); // lever ratchet
      noise(bus, t + 0.12, { filter: 'highpass', freq: 3000, dur: 0.15, gain: 0.08 });
    } else if (id === 'microwave') {
      tone(bus, t, { from: 200, to: 110, dur: 0.09, gain: 0.35 });
      noise(bus, t, { filter: 'lowpass', freq: 1200, dur: 0.06, gain: 0.3 });
      tone(bus, t + 0.28, { type: 'square', from: 2093, dur: 0.07, gain: 0.05, attack: 0.002 }); // beep
      tone(bus, t + 0.4, { type: 'square', from: 2093, dur: 0.07, gain: 0.05, attack: 0.002 });
    } else {
      tone(bus, t, { from: 120, to: 60, dur: 0.18, gain: 0.5 });
      tone(bus, t, { type: 'triangle', from: 820, to: 760, dur: 0.25, gain: 0.07, attack: 0.002 }); // steel ring
      noise(bus, t, { filter: 'lowpass', freq: 700, dur: 0.1, gain: 0.3 });
    }
  }

  /** The machine starts (lasts `durS`): the spin cycle, the toaster's timer, the hum, the hydraulics. */
  gadgetStart(id: GadgetSound, durS: number) {
    const d = Math.max(0.3, Math.min(6, durS));
    if (id === 'washer') { this.startLoop('washer', d); return; }
    if (id === 'microwave') { this.startLoop('microwave', d); return; }
    const g = this.gate('gStart', d, true); if (!g) return;
    const [bus, t] = g;
    if (id === 'toaster') {
      // the timer ticks faster as it heats, under a rising element hiss
      let at = 0, gap = 0.22;
      while (at < d - 0.05) { tone(bus, t + at, { type: 'square', from: 2600, dur: 0.015, gain: 0.04, attack: 0.001 }); at += gap; gap = Math.max(0.07, gap * 0.9); }
      noise(bus, t, { filter: 'highpass', freq: 5000, dur: d, gain: 0.05, attack: d * 0.8 });
    } else {
      // lever clank, then a long hydraulic hiss and a groaning pump
      tone(bus, t, { type: 'triangle', from: 300, to: 180, dur: 0.12, gain: 0.3 });
      noise(bus, t, { filter: 'bandpass', freq: 1800, q: 3, dur: 0.05, gain: 0.3 });
      noise(bus, t + 0.25, { filter: 'highpass', freq: 3800, freqTo: 2400, dur: d - 0.25, gain: 0.16, attack: 0.08 });
      tone(bus, t + 0.25, { type: 'sawtooth', from: 48, to: 70, dur: d - 0.2, gain: 0.08, attack: 0.1 });
    }
  }

  /** The payoff: SPLOOSH, TOING, DING, KRUNCH. */
  gadgetPayoff(id: GadgetSound) {
    this.gadgetStop();
    const g = this.gate('gPay', 1.4, true); if (!g) return;
    const [bus, t] = g;
    if (id === 'washer') {
      tone(bus, t, { from: 180, to: 90, dur: 0.12, gain: 0.35 }); // door pops
      noise(bus, t, { filter: 'lowpass', freq: 2400, freqTo: 300, dur: 0.55, gain: 0.55 }); // sploosh
      noise(bus, t + 0.04, { filter: 'bandpass', freq: 900, freqTo: 400, q: 1.2, dur: 0.4, gain: 0.3 });
      tone(bus, t + 0.05, { from: 300, to: 900, dur: 0.12, gain: 0.15 }); // bloop
      for (let k = 0; k < 4; k++) tone(bus, t + 0.25 + k * 0.08, { from: 1200 + k * 300, to: 1800 + k * 300, dur: 0.05, gain: 0.05 }); // drips
    } else if (id === 'toaster') {
      // TOING: a spring flinging up, with a metallic ping
      tone(bus, t, { from: 220, to: 1100, glide: 0.18, dur: 0.6, gain: 0.35, vibrato: { rate: 26, depth: 60 } });
      tone(bus, t, { type: 'triangle', from: 1760, dur: 0.5, gain: 0.12, attack: 0.002 });
      tone(bus, t, { type: 'triangle', from: 2640, dur: 0.3, gain: 0.06, attack: 0.002 });
      noise(bus, t, { filter: 'bandpass', freq: 2500, q: 2, dur: 0.05, gain: 0.3 });
    } else if (id === 'microwave') {
      // DING (a bell with a long tail) and the door pops open
      for (const [f, gn] of [[1568, 0.24], [3136, 0.07], [4702, 0.04]] as const) tone(bus, t, { from: f, dur: 1.3, gain: gn, attack: 0.002 });
      tone(bus, t + 0.15, { from: 240, to: 120, dur: 0.1, gain: 0.25 });
      noise(bus, t + 0.15, { filter: 'lowpass', freq: 1500, dur: 0.06, gain: 0.2 });
    } else {
      // KRUNCH: a deep slam, crunching metal, then the hiss of the release
      tone(bus, t, { from: 90, to: 28, glide: 0.4, dur: 0.6, gain: 0.85, attack: 0.002 });
      noise(bus, t, { filter: 'lowpass', freq: 2000, freqTo: 150, dur: 0.45, gain: 0.6 });
      for (let k = 0; k < 5; k++) noise(bus, t + 0.02 + k * 0.03, { filter: 'bandpass', freq: 2200 + k * 400, q: 4, dur: 0.04, gain: 0.18 });
      tone(bus, t, { type: 'triangle', from: 640, to: 560, dur: 0.5, gain: 0.08 });
      noise(bus, t + 0.95, { filter: 'highpass', freq: 3500, freqTo: 1800, dur: 0.9, gain: 0.13, attack: 0.04 });
    }
  }

  /** A gadget stood down (or finished): its loop stops. */
  gadgetStop() { this.stopLoop('washer'); this.stopLoop('microwave'); }

  /** Every can down: a fairground bell ding-ding and a little crowd "ooh". */
  sweep() {
    const g = this.gate('sweep', 1.4, true); if (!g) return;
    const [bus, t] = g;
    for (const [dt, f] of [[0, 1568], [0.12, 2093], [0.24, 2637]] as const) {
      tone(bus, t + dt, { from: f, dur: 0.5, gain: 0.16, attack: 0.002 });
      tone(bus, t + dt, { type: 'triangle', from: f * 2.01, dur: 0.25, gain: 0.04, attack: 0.002 });
    }
    noise(bus, t + 0.15, { filter: 'bandpass', freq: 1000, q: 0.6, dur: 1.0, gain: 0.1, attack: 0.3 });
  }

  /** A blow bounces off its guard: a dull tonk and a short metal ping. */
  block() {
    const g = this.gate('block', 0.25); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 260, to: 150, dur: 0.08, gain: 0.4 });
    tone(bus, t, { type: 'triangle', from: 1860, dur: 0.18, gain: 0.09, attack: 0.002 });
    noise(bus, t, { filter: 'bandpass', freq: 1800, q: 3, dur: 0.04, gain: 0.25 });
  }

  /** The creature smacks into the glass: a dull bonk and a tinkle of cracks. */
  glassHit() {
    const g = this.gate('glass', 0.9, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 180, to: 70, dur: 0.18, gain: 0.55 });
    noise(bus, t, { filter: 'bandpass', freq: 3200, q: 1.2, dur: 0.05, gain: 0.5 });
    for (let i = 0; i < 7; i++) {
      const dt = 0.03 + i * 0.045 + Math.random() * 0.03;
      tone(bus, t + dt, { type: 'triangle', from: 2600 + Math.random() * 2600, dur: 0.07, gain: 0.07, pan: Math.random() * 1.2 - 0.6 });
      noise(bus, t + dt, { filter: 'highpass', freq: 6000, dur: 0.02, gain: 0.12 });
    }
  }

  // ---------------------------------------------------------------- tools

  /** Boxing glove: fat padded thump; big ones get the ring bell. */
  boxing(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('boxing', 0.4, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.06);
    tone(bus, t, { from: 120 * p, to: 38, glide: 0.2, dur: 0.26 + s * 0.14, gain: 0.7 + s * 0.3 });
    noise(bus, t, { filter: 'lowpass', freq: 900 + s * 900, freqTo: 140, q: 1.2, dur: 0.12 + s * 0.06, gain: 0.55 + s * 0.35 });
    tone(bus, t, { type: 'triangle', from: 75 * p, to: 48, dur: 0.18, gain: 0.3 });
    if (s > 0.7) this.bell(0.5 + s * 0.4);
  }

  /** Single ring-side bell ding. */
  bell(level = 0.8) {
    const g = this.gate('bell', 1.2); if (!g) return;
    const [bus, t] = g;
    for (const [mult, gain, dur] of [[1, 0.26, 1.1], [2.76, 0.12, 0.7], [5.4, 0.06, 0.45]] as const) {
      tone(bus, t + 0.04, { from: 880 * mult, dur, gain: gain * level, attack: 0.002 });
    }
  }

  /** Mallet: rubbery BOING + thud. */
  boing(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('boing', 0.7, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.08);
    tone(bus, t, { from: 90 * p, to: 40, dur: 0.22, gain: 0.6 + s * 0.3 });
    noise(bus, t, { filter: 'lowpass', freq: 700, freqTo: 120, dur: 0.1, gain: 0.45 + s * 0.3 });
    tone(bus, t + 0.02, { type: 'triangle', from: 180 * p, to: 420 * p, glide: 0.08, dur: 0.5 + s * 0.2, gain: 0.22 + s * 0.12, vibrato: { rate: 16, depth: 60 + s * 50 } });
  }

  /** Bat: wooden CRACK; a home-run smash gets a crowd-ish whistle. */
  crack(strength: number, homeRun = false) {
    const s = clamp01(strength);
    const g = this.gate('crack', 0.35, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 1700 * vary(0.08), q: 2.2, dur: 0.05 + s * 0.03, gain: 0.8 + s * 0.2 });
    noise(bus, t, { filter: 'highpass', freq: 3500, dur: 0.03, gain: 0.5 });
    for (const f of [620, 1130, 1790]) tone(bus, t, { type: 'triangle', from: f * vary(0.04), dur: 0.09 + s * 0.05, gain: 0.12 + s * 0.08 });
    tone(bus, t, { from: 140, to: 60, dur: 0.12, gain: 0.35 });
    if (homeRun) this.cheer();
  }

  /**
   * Overkill Fist: a rising whoosh that slams into a huge CRACK, a sub boom and a long rumbling tail.
   * `chain` (0, 1, 2...) stacks echo cracks and drops the boom lower each hit.
   */
  overkill(strength: number, chain = 0) {
    const s = clamp01(strength);
    const c = Math.max(0, Math.min(6, Math.floor(chain)));
    const g = this.gate('overkill', 1.4, true); if (!g) return;
    const [bus, t0] = g;
    // whoosh in (reverse swell)
    noise(bus, t0, { filter: 'bandpass', freq: 260, freqTo: 3400, q: 1.4, dur: 0.085, gain: 0.35 + s * 0.2, attack: 0.07 });
    const t = t0 + 0.06;
    const drop = 1 - c * 0.06;
    // the crack: a white-hot snap plus a bright body
    noise(bus, t, { filter: 'highpass', freq: 2800, dur: 0.035, gain: 0.95 });
    noise(bus, t, { filter: 'bandpass', freq: 1500 * vary(0.06), q: 1.6, dur: 0.09, gain: 0.85 });
    // the boom
    tone(bus, t, { from: 95 * drop, to: 26, glide: 0.5, dur: 0.75 + c * 0.06, gain: 0.95, attack: 0.002 });
    tone(bus, t, { type: 'triangle', from: 190 * drop, to: 58, glide: 0.3, dur: 0.4, gain: 0.35 });
    noise(bus, t + 0.01, { filter: 'lowpass', freq: 1800, freqTo: 120, q: 1.2, dur: 0.7 + c * 0.08, gain: 0.6, attack: 0.004 });
    // sizzling debris in the air
    noise(bus, t + 0.05, { filter: 'highpass', freq: 5200, dur: 0.45, gain: 0.08 + c * 0.015, attack: 0.03 });
    // echo cracks: ka-ka-KOOM as the chain grows
    for (let i = 1; i <= Math.min(3, c); i++) {
      const dt = 0.11 * i;
      noise(bus, t + dt, { filter: 'bandpass', freq: 1300 - i * 180, q: 1.4, dur: 0.06, gain: 0.5 / i, pan: i % 2 ? -0.4 : 0.4 });
      tone(bus, t + dt, { from: 80, to: 30, dur: 0.3, gain: 0.35 / i });
    }
  }

  /** Sky Anvil on its way down: a long falling whistle (about as long as the fall). */
  anvilWhistle(durS = 0.5) {
    const d = Math.max(0.25, Math.min(1.2, durS));
    const g = this.gate('anvilWhistle', d + 0.1, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 2100 * vary(0.03), to: 520, glide: d, dur: d, gain: 0.11, attack: 0.04, vibrato: { rate: 7, depth: 18 } });
    noise(bus, t, { filter: 'bandpass', freq: 900, freqTo: 2600, q: 1.2, dur: d, gain: 0.07, attack: d * 0.8 });
  }

  /**
   * Sky Anvil lands on it: a heavy iron KLANG (inharmonic, anvil-like partials), a deep thud and a
   * crunch. `chain` (0, 1, 2...) drops it lower and adds a ground-shaking sub.
   */
  anvil(strength: number, chain = 0) {
    const s = clamp01(strength);
    const c = Math.max(0, Math.min(4, Math.floor(chain)));
    const g = this.gate('anvil', 1.6, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.03) * (1 - c * 0.08);
    noise(bus, t, { filter: 'highpass', freq: 2600, dur: 0.03, gain: 0.85 });
    for (const [mult, gain, dur] of [[1, 0.34, 1.1], [2.76, 0.22, 0.8], [5.4, 0.12, 0.5], [8.93, 0.07, 0.3]] as const) {
      tone(bus, t, { type: 'triangle', from: 560 * p * mult, dur: dur * (0.7 + 0.4 * s), gain: gain * (0.7 + 0.4 * s), attack: 0.001, vibrato: { rate: 6, depth: 2 * mult } });
    }
    tone(bus, t, { from: 100 * p, to: 32, glide: 0.35, dur: 0.6 + 0.1 * c, gain: 0.9, attack: 0.002 });
    noise(bus, t + 0.005, { filter: 'lowpass', freq: 1400, freqTo: 120, dur: 0.45 + 0.1 * c, gain: 0.55, attack: 0.003 });
    if (c >= 1) tone(bus, t + 0.02, { from: 55, to: 24, dur: 0.9, gain: 0.5 + 0.1 * c, attack: 0.01 });
  }

  /** Sky Anvil hits the floor (a miss): a dull boom, a clank and dust. */
  anvilThud() {
    const g = this.gate('anvilThud', 0.8, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 85, to: 30, glide: 0.3, dur: 0.5, gain: 0.75, attack: 0.002 });
    noise(bus, t, { filter: 'lowpass', freq: 900, freqTo: 100, dur: 0.4, gain: 0.5 });
    tone(bus, t, { type: 'triangle', from: 480 * vary(0.05), dur: 0.35, gain: 0.12, attack: 0.001 });
    noise(bus, t + 0.05, { filter: 'bandpass', freq: 700, q: 0.8, dur: 0.5, gain: 0.12, attack: 0.08 });
  }

  /** Slingshot pulled back: a rubbery creak. */
  slingStretch() {
    const g = this.gate('slingStretch', 0.35); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'sawtooth', from: 140 * vary(0.05), to: 230, glide: 0.25, dur: 0.28, gain: 0.05, attack: 0.03, vibrato: { rate: 23, depth: 12 } });
    noise(bus, t, { filter: 'bandpass', freq: 900, freqTo: 1500, q: 3, dur: 0.25, gain: 0.04, attack: 0.05 });
  }

  /** Slingshot fired: a band TWANG and a little whoosh (faster shots are brighter). */
  slingTwang(speed: number) {
    const s = clamp01(speed / 15);
    const g = this.gate('slingTwang', 0.4, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'triangle', from: 300 + 260 * s, to: 110, glide: 0.12, dur: 0.22, gain: 0.22, attack: 0.001, vibrato: { rate: 38, depth: 30 } });
    noise(bus, t, { filter: 'highpass', freq: 2500, dur: 0.02, gain: 0.35 });
    noise(bus, t + 0.02, { filter: 'bandpass', freq: 600, freqTo: 2400 + s * 1500, q: 1.4, dur: 0.18, gain: 0.08 + s * 0.12, attack: 0.03 });
  }

  /** A slingshot ball hits it: a rubbery BOINK with a little ring on hard shots. */
  slingHit(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('slingHit', 0.4, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 1800, q: 1.2, dur: 0.025, gain: 0.5 + 0.3 * s });
    tone(bus, t, { from: 520 * vary(0.06), to: 180, glide: 0.12, dur: 0.18, gain: 0.32 + 0.2 * s, attack: 0.001 });
    tone(bus, t, { from: 140, to: 70, dur: 0.12, gain: 0.3 * s });
    if (s > 0.75) tone(bus, t + 0.03, { type: 'triangle', from: 1320 * vary(0.03), dur: 0.2, gain: 0.1 });
  }

  /** A slingshot ball bounces off the room: a small rubber boip. */
  slingBounce(speed: number) {
    const s = clamp01(speed / 12);
    const g = this.gate('slingBounce', 0.15); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 380 + 300 * s, to: 220, glide: 0.05, dur: 0.07, gain: 0.06 + 0.12 * s, attack: 0.001 });
  }

  /** The Gravity Switch charges: a hum that climbs for about as long as a full charge takes, with a strained creak. */
  gravityCharge() {
    const g = this.gate('gravityCharge', 1.2); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'sawtooth', from: 70, to: 210, glide: 1.1, dur: 1.15, gain: 0.05, attack: 0.08, vibrato: { rate: 17, depth: 5 } });
    tone(bus, t, { type: 'triangle', from: 280, to: 840, glide: 1.1, dur: 1.15, gain: 0.04, attack: 0.2 });
    noise(bus, t + 0.1, { filter: 'bandpass', freq: 500, freqTo: 1500, q: 7, dur: 1.0, gain: 0.03, attack: 0.3 });
  }

  /** The lever goes over and gravity flips: a heavy clunk, then everything swoops upward for as long as it stays flipped. */
  gravityFlip(durS = 1) {
    const d = Math.max(0.5, Math.min(1.6, durS));
    const g = this.gate('gravityFlip', d + 0.3, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 900, q: 1.2, dur: 0.035, gain: 0.6 });
    tone(bus, t, { from: 150, to: 60, glide: 0.08, dur: 0.16, gain: 0.4, attack: 0.002 });
    tone(bus, t + 0.04, { from: 140 * vary(0.04), to: 1250, glide: 0.42, dur: 0.5, gain: 0.2, attack: 0.03, vibrato: { rate: 11, depth: 18 } });
    tone(bus, t + 0.04, { type: 'triangle', from: 210, to: 1900, glide: 0.42, dur: 0.46, gain: 0.06, attack: 0.03 });
    noise(bus, t + 0.05, { filter: 'bandpass', freq: 400, freqTo: 2600, q: 1.6, dur: 0.5, gain: 0.12, attack: 0.2 });
    tone(bus, t + 0.5, { type: 'sawtooth', from: 96, to: 90, glide: d, dur: Math.max(0.1, d - 0.4), gain: 0.04, attack: 0.1, vibrato: { rate: 6, depth: 4 } });
  }

  /** The lever snaps back: the clunk again and a swoop down. */
  gravityBack() {
    const g = this.gate('gravityBack', 0.6, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 800, q: 1.2, dur: 0.035, gain: 0.6 });
    tone(bus, t, { from: 130, to: 55, glide: 0.08, dur: 0.16, gain: 0.4, attack: 0.002 });
    tone(bus, t + 0.03, { from: 1250, to: 110, glide: 0.34, dur: 0.4, gain: 0.2, attack: 0.02, vibrato: { rate: 11, depth: 18 } });
    noise(bus, t + 0.03, { filter: 'bandpass', freq: 2400, freqTo: 350, q: 1.6, dur: 0.38, gain: 0.12, attack: 0.1 });
  }

  /** Let go before it's charged: the lever only rattles. */
  gravityRattle() {
    const g = this.gate('gravityRattle', 0.15); if (!g) return;
    const [bus, t] = g;
    for (let i = 0; i < 2; i++) noise(bus, t + i * 0.05, { filter: 'bandpass', freq: 1300 - i * 300, q: 4, dur: 0.02, gain: 0.2 });
  }

  /** Doodle Express, the pencil lays track: three quick ratchet clicks. */
  trackLay() {
    const g = this.gate('trackLay', 0.2); if (!g) return;
    const [bus, t] = g;
    for (let i = 0; i < 3; i++) noise(bus, t + i * 0.045, { filter: 'bandpass', freq: 1900 + i * 500, q: 5, dur: 0.018, gain: 0.16 });
  }

  /**
   * The train comes: a two-note steam whistle (whoo-WHOOO), then chuffing that speeds up for as long
   * as it runs (`durS`), over a low rumble.
   */
  trainWhistle(durS = 1) {
    const d = Math.max(0.5, Math.min(2.4, durS));
    const g = this.gate('trainWhistle', d + 0.3, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.03);
    for (const [at, len, gain] of [[0, 0.14, 0.11], [0.19, 0.4, 0.14]] as const) {
      for (const f of [587, 698, 880]) tone(bus, t + at, { type: 'triangle', from: f * p * 0.96, to: f * p, glide: 0.05, dur: len, gain: gain * (f === 698 ? 1 : 0.7), attack: 0.02, vibrato: { rate: 6, depth: 5 } });
      noise(bus, t + at, { filter: 'bandpass', freq: 3200, q: 0.8, dur: len, gain: gain * 0.35, attack: 0.02 });
    }
    let at = 0.12, gap = 0.15;
    while (at < d) {
      noise(bus, t + at, { filter: 'lowpass', freq: 620, q: 0.8, dur: 0.06, gain: 0.2, attack: 0.008 });
      at += gap;
      gap = Math.max(0.075, gap * 0.9);
    }
    tone(bus, t + 0.05, { type: 'sawtooth', from: 48, to: 62, glide: d, dur: d, gain: 0.07, attack: 0.15, vibrato: { rate: 13, depth: 4 } });
  }

  /** The train hits it: an iron clang over a deep thud, with the bell dinging after. */
  trainHit(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('trainHit', 0.9, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.03);
    noise(bus, t, { filter: 'bandpass', freq: 1500, q: 0.9, dur: 0.05, gain: 0.7 });
    tone(bus, t, { from: 130, to: 42, glide: 0.16, dur: 0.34, gain: 0.5 + 0.2 * s, attack: 0.002 });
    for (const [mult, gain, dur] of [[1, 0.2, 0.5], [2.76, 0.11, 0.35], [5.4, 0.06, 0.22]] as const) {
      tone(bus, t, { type: 'triangle', from: 240 * p * mult, dur, gain: gain * (0.7 + 0.3 * s), attack: 0.002 });
    }
    for (const at of [0.16, 0.36]) tone(bus, t + at, { type: 'triangle', from: 1568 * p, dur: 0.3, gain: 0.09, attack: 0.002 });
  }

  /** A doodle too short to be a railway: one small, sad toot. */
  trainToot() {
    const g = this.gate('trainToot', 0.3); if (!g) return;
    const [bus, t] = g;
    for (const f of [587, 698]) tone(bus, t, { type: 'triangle', from: f, to: f * 0.92, glide: 0.14, dur: 0.16, gain: 0.07, attack: 0.02 });
  }

  /** A banana peel is tossed: a soft floppy flutter. */
  peelToss() {
    const g = this.gate('peelToss', 0.2); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 600, freqTo: 1300, q: 1.2, dur: 0.14, gain: 0.07, attack: 0.03 });
    tone(bus, t, { type: 'triangle', from: 420, to: 300, glide: 0.1, dur: 0.1, gain: 0.03, vibrato: { rate: 30, depth: 40 } });
  }

  /** It lands on the floor: a small wet splat. */
  peelSplat() {
    const g = this.gate('peelSplat', 0.15); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'lowpass', freq: 1400, q: 1.5, dur: 0.05, gain: 0.2, attack: 0.002 });
    tone(bus, t, { from: 230 * vary(0.08), to: 120, glide: 0.05, dur: 0.07, gain: 0.12, attack: 0.001 });
  }

  /** The slip: a squeak of a sole, then a slide whistle shooting up (higher and longer for a wipeout). */
  peelSlip(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('peelSlip', 0.5, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 2600, freqTo: 3800, q: 6, dur: 0.07, gain: 0.22 + 0.1 * s, attack: 0.004 });
    tone(bus, t + 0.03, { from: 420 * vary(0.05), to: 1300 + 700 * s, glide: 0.2 + 0.1 * s, dur: 0.26 + 0.14 * s, gain: 0.2 + 0.08 * s, attack: 0.01, vibrato: { rate: 7, depth: 14 } });
    tone(bus, t + 0.03, { type: 'triangle', from: 840, to: 2600 + 1400 * s, glide: 0.2 + 0.1 * s, dur: 0.24 + 0.12 * s, gain: 0.05, attack: 0.01 });
  }

  /** The bungee plunger shoots out: a rubbery fwip with the cord whirring after it. */
  plungerFire() {
    const g = this.gate('plungerFire', 0.12); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 260, to: 900, glide: 0.08, dur: 0.1, gain: 0.12, attack: 0.002 });
    noise(bus, t, { filter: 'bandpass', freq: 2400, q: 1.2, dur: 0.14, gain: 0.07, attack: 0.01 });
  }

  /** It sticks: a wet THWUCK (a low thud + a short suction squelch). */
  plungerStick(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('plungerStick', 0.08); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 170, to: 70, glide: 0.06, dur: 0.12, gain: 0.25 + 0.1 * s, attack: 0.001 });
    noise(bus, t + 0.01, { filter: 'lowpass', freq: 900, q: 2, dur: 0.1, gain: 0.16, attack: 0.002 });
    tone(bus, t + 0.05, { type: 'triangle', from: 520, to: 300, glide: 0.07, dur: 0.09, gain: 0.08, vibrato: { rate: 40, depth: 40 } });
  }

  /** It pops off: a rising SHLOOP-pop, bigger after a big fling. */
  plungerPop(speed: number) {
    const s = clamp01(speed / 12);
    const g = this.gate('plungerPop', 0.1); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'triangle', from: 220, to: 700 + 500 * s, glide: 0.09 + 0.05 * s, dur: 0.12 + 0.06 * s, gain: 0.14 + 0.08 * s, attack: 0.003 });
    tone(bus, t + 0.1 + 0.05 * s, { from: 1300, to: 900, glide: 0.03, dur: 0.04, gain: 0.12, attack: 0.001 });
    noise(bus, t, { filter: 'bandpass', freq: 700, q: 1.4, dur: 0.12, gain: 0.08, attack: 0.01 });
  }

  /**
   * The Pocket Black Hole tears open and pulls for `durS`: a deep VWOOM that sinks, a wobbling low drone
   * and a suction whoosh that rises in pitch as it pulls harder.
   */
  holeOpen(durS = 1.1) {
    const d = Math.max(0.4, Math.min(1.6, durS));
    const g = this.gate('holeOpen', d + 0.2, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 180 * vary(0.04), to: 46, glide: 0.25, dur: 0.4, gain: 0.5, attack: 0.004 });
    tone(bus, t + 0.05, { type: 'sawtooth', from: 55, to: 82, glide: d, dur: d, gain: 0.07, attack: 0.1, vibrato: { rate: 9, depth: 6 } });
    noise(bus, t + 0.05, { filter: 'bandpass', freq: 260, freqTo: 2200, q: 2.2, dur: d, gain: 0.16, attack: d * 0.85 });
    tone(bus, t + 0.1, { type: 'triangle', from: 900, to: 140, glide: d * 0.9, dur: d * 0.9, gain: 0.05, attack: 0.05, vibrato: { rate: 14, depth: 40 } });
  }

  /** It spits it out: a rubbery PTOO chirp, a deep boom and a burst of air. */
  holeSpit(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('holeSpit', 0.9, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'triangle', from: 240 * vary(0.05), to: 1100, glide: 0.06, dur: 0.09, gain: 0.22, attack: 0.002 });
    noise(bus, t + 0.05, { filter: 'highpass', freq: 1800, dur: 0.03, gain: 0.5 });
    tone(bus, t + 0.06, { from: 130, to: 34, glide: 0.4, dur: 0.55, gain: 0.7 + 0.2 * s, attack: 0.003 });
    noise(bus, t + 0.06, { filter: 'lowpass', freq: 2400, freqTo: 160, dur: 0.45, gain: 0.4, attack: 0.004 });
  }

  /** A hole with nothing to swallow (or torn away) closes: a sad sinking bwoo. */
  holeFizzle() {
    const g = this.gate('holeFizzle', 0.5); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'triangle', from: 420, to: 90, glide: 0.35, dur: 0.38, gain: 0.14, attack: 0.01, vibrato: { rate: 11, depth: 14 } });
    noise(bus, t, { filter: 'bandpass', freq: 900, freqTo: 200, q: 1.5, dur: 0.3, gain: 0.05 });
  }

  /** Blowing through the bubble wand: a soft breathy whoo. */
  bubbleBlow() {
    const g = this.gate('bubbleBlow', 0.35); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 700, freqTo: 1100, q: 1.3, dur: 0.3, gain: 0.06, attack: 0.06 });
    tone(bus, t + 0.05, { type: 'triangle', from: 640 * vary(0.06), to: 820, glide: 0.2, dur: 0.22, gain: 0.03, attack: 0.05 });
  }

  /** A bubble sticks to it: a tiny wet plip. */
  bubblePlip() {
    const g = this.gate('bubblePlip', 0.08); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { from: 1400 * vary(0.12), to: 2200, glide: 0.03, dur: 0.05, gain: 0.07, attack: 0.002 });
  }

  /** The bubbles merge round it and it floats off: a big wobbly BLOOOP going up. */
  bubbleEngulf() {
    const g = this.gate('bubbleEngulf', 0.8, true); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'sine', from: 180 * vary(0.04), to: 620, glide: 0.45, dur: 0.55, gain: 0.22, attack: 0.01, vibrato: { rate: 9, depth: 30 } });
    tone(bus, t + 0.05, { type: 'triangle', from: 900, to: 1500, glide: 0.4, dur: 0.45, gain: 0.05, attack: 0.05, vibrato: { rate: 13, depth: 60 } });
    noise(bus, t, { filter: 'lowpass', freq: 600, q: 3, dur: 0.25, gain: 0.08, attack: 0.02 });
  }

  /** POP: a sharp click with a little wet drop after it (bigger for the big bubble). */
  bubblePop(strength = 0.3) {
    const s = clamp01(strength);
    const g = this.gate('bubblePop', 0.25, s > 0.2); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'highpass', freq: 2200 - 900 * s, dur: 0.018 + 0.02 * s, gain: 0.3 + 0.5 * s });
    tone(bus, t + 0.005, { from: 1800 - 900 * s, to: 500, glide: 0.04, dur: 0.06 + 0.06 * s, gain: 0.08 + 0.2 * s, attack: 0.001 });
  }

  /** Two-note "wheee-whoo" whistle + crowd noise swell for a home run. */
  cheer() {
    const g = this.gate('cheer', 1.6); if (!g) return;
    const [bus, t] = g;
    tone(bus, t + 0.12, { from: 1400, to: 2600, glide: 0.25, dur: 0.3, gain: 0.14, vibrato: { rate: 9, depth: 25 } });
    tone(bus, t + 0.45, { from: 2600, to: 1900, glide: 0.4, dur: 0.45, gain: 0.12, vibrato: { rate: 9, depth: 25 } });
    noise(bus, t + 0.1, { filter: 'bandpass', freq: 1100, q: 0.6, dur: 1.2, gain: 0.12, attack: 0.35 });
  }

  /** Frying pan: metallic BONG with a long ring. */
  bong(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('bong', 1.6, true); if (!g) return;
    const [bus, t] = g;
    const p = vary(0.04);
    noise(bus, t, { filter: 'bandpass', freq: 2400, q: 1.5, dur: 0.03, gain: 0.6 });
    for (const [mult, gain, dur] of [[1, 0.32, 1.3], [2.32, 0.18, 1.0], [4.25, 0.1, 0.7], [6.8, 0.05, 0.4]] as const) {
      tone(bus, t, { from: 330 * p * mult, dur: dur * (0.7 + s * 0.5), gain: gain * (0.7 + s * 0.4), attack: 0.002, vibrato: { rate: 5.5, depth: 3 * mult } });
    }
  }

  /** One taser tick (throttled so held zaps never machine-gun). wet = extra fizz. */
  zapTick(strength: number, wet = 0) {
    const s = clamp01(strength);
    const g = this.gate('zapTick', 0.12); if (!g) return;
    const [bus, t] = g;
    for (let i = 0; i < 3; i++) noise(bus, t + Math.random() * 0.04, { filter: 'highpass', freq: 3000 + Math.random() * 4000, dur: 0.012, gain: 0.18 + s * 0.2 + wet * 0.15 });
    tone(bus, t, { type: 'square', from: 2200 * vary(0.2), to: 900, dur: 0.03, gain: 0.04 + s * 0.04 });
  }

  /** Taser on a soaked creature: big short-circuit pop + sizzle. */
  shortCircuit(level = 1) {
    const g = this.gate('shortCircuit', 0.8, true); if (!g) return;
    const [bus, t] = g;
    const l = clamp01(level);
    noise(bus, t, { filter: 'lowpass', freq: 5000, freqTo: 300, dur: 0.18, gain: 0.7 * l + 0.2 });
    tone(bus, t, { type: 'square', from: 120, to: 40, dur: 0.25, gain: 0.25 });
    for (let i = 0; i < 6; i++) noise(bus, t + 0.05 + i * 0.05 + Math.random() * 0.03, { filter: 'highpass', freq: 2500 + Math.random() * 5000, dur: 0.02, gain: 0.3 });
    noise(bus, t + 0.08, { filter: 'highpass', freq: 5000, dur: 0.5, gain: 0.08, attack: 0.05 });
  }

  /** One spray "spritz" tick while water is held. */
  splashTick(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('splashTick', 0.2); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 1200 * vary(0.2), q: 1.4, dur: 0.06, gain: 0.16 + s * 0.12 });
    if (Math.random() < 0.6) this.drip();
  }

  /** Little water plink. */
  drip() {
    const g = this.gate('drip', 0.15); if (!g) return;
    const [bus, t] = g;
    const f = 900 + Math.random() * 900;
    tone(bus, t + Math.random() * 0.06, { from: f, to: f * 2.1, glide: 0.05, dur: 0.06, gain: 0.09 });
  }

  /** Wet towel snap. */
  snap(strength: number) {
    const s = clamp01(strength);
    const g = this.gate('snap', 0.25, true); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'highpass', freq: 2200, dur: 0.025, gain: 0.9 });
    noise(bus, t + 0.004, { filter: 'bandpass', freq: 3600 * vary(0.1), q: 1.5, dur: 0.06 + s * 0.04, gain: 0.6 + s * 0.3 });
    noise(bus, t + 0.02, { filter: 'lowpass', freq: 1400, dur: 0.1, gain: 0.15 });
  }

  /** Feather swish (the giggle comes from the creature's voice). */
  tickle() {
    const g = this.gate('tickle', 0.3); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: 5200, freqTo: 3000, q: 2, dur: 0.18, gain: 0.07, attack: 0.04 });
  }

  /** Tool swing whoosh, flavoured per tool (heavier tools are lower). */
  toolWhoosh(tool: string, speed: number) {
    const s = clamp01(speed / 9);
    if (s < 0.12) return;
    const g = this.gate('whoosh', 0.35); if (!g) return;
    const [bus, t] = g;
    const base = ({ mallet: 220, bat: 260, pan: 300, rag: 700, feather: 1400, boxing: 330, overkill: 180 } as Record<string, number>)[tool] ?? 380;
    noise(bus, t, { filter: 'bandpass', freq: base, freqTo: base * 3 + s * 1200, q: tool === 'rag' ? 3 : 1.5, dur: 0.16 + s * 0.14, gain: 0.08 + s * 0.24, attack: 0.04 });
  }

  /** Equip clink: a little latch + a tool-ish note. */
  equip(tool: string) {
    const g = this.gate('equip', 0.3); if (!g) return;
    const [bus, t] = g;
    const f = ({ hand: 660, boxing: 440, mallet: 392, bat: 494, pan: 587, taser: 880, water: 740, rag: 523, feather: 988, overkill: 330, anvil: 262, slingshot: 698, plunger: 349, blackhole: 196, bubble: 1175, peel: 784, express: 523, gravity: 147 } as Record<string, number>)[tool] ?? 660;
    noise(bus, t, { filter: 'bandpass', freq: 3000, q: 4, dur: 0.02, gain: 0.25 });
    tone(bus, t + 0.03, { type: 'triangle', from: f, dur: 0.12, gain: 0.14 });
    tone(bus, t + 0.09, { type: 'triangle', from: f * 1.5, dur: 0.16, gain: 0.12 });
  }

  /** Toolbox lid creak/clack (open) or shut (close). */
  toolbox(open: boolean) {
    const g = this.gate('toolbox', 0.3); if (!g) return;
    const [bus, t] = g;
    noise(bus, t, { filter: 'bandpass', freq: open ? 1600 : 900, q: 5, dur: 0.03, gain: 0.3 });
    tone(bus, t, { type: 'triangle', from: open ? 300 : 420, to: open ? 520 : 220, dur: 0.12, gain: 0.12 });
  }

  /**
   * Start a continuous loop (taser buzz / spray hiss). Idempotent; auto-stops after `maxS` seconds
   * in case a 'tool-stop' never arrives.
   */
  startLoop(kind: LoopKind, maxS = 8) {
    const ctx = this.ctx, bus = this.bus;
    if (!ctx || !bus || this._muted || ctx.state !== 'running') return;
    const existing = this.loops.get(kind);
    if (existing) { clearTimeout(existing.timer); existing.timer = window.setTimeout(() => this.stopLoop(kind), maxS * 1000); return; }
    const t = ctx.currentTime + 0.005;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.connect(bus.out);
    const nodes: AudioScheduledSourceNode[] = [];
    const extra: AudioNode[] = [out];
    if (kind === 'taser') {
      out.gain.linearRampToValueAtTime(0.09, t + 0.03);
      const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 118;
      const osc2 = ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 236.7;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 23;
      const lg = ctx.createGain(); lg.gain.value = 0.5;
      const amp = ctx.createGain(); amp.gain.value = 0.6;
      lfo.connect(lg).connect(amp.gain);
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.7;
      const g2 = ctx.createGain(); g2.gain.value = 0.35;
      osc.connect(amp); osc2.connect(g2).connect(amp);
      amp.connect(bp).connect(out);
      nodes.push(osc, osc2, lfo); extra.push(lg, amp, bp, g2);
    } else if (kind === 'washer') {
      // the spin cycle: a motor whine that winds up over the cycle, and sloshing water
      out.gain.linearRampToValueAtTime(0.12, t + 0.4);
      const osc = ctx.createOscillator(); osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(55, t); osc.frequency.exponentialRampToValueAtTime(190, t + Math.max(0.5, maxS * 0.85));
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 2;
      const og = ctx.createGain(); og.gain.value = 0.5;
      const src = ctx.createBufferSource(); src.buffer = bus.noise; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 1.4;
      const slosh = ctx.createGain(); slosh.gain.value = 0.6;
      const lfo = ctx.createOscillator(); lfo.frequency.setValueAtTime(1.6, t); lfo.frequency.linearRampToValueAtTime(7, t + maxS * 0.85);
      const lg = ctx.createGain(); lg.gain.value = 0.45;
      lfo.connect(lg).connect(slosh.gain);
      osc.connect(lp).connect(og).connect(out);
      src.connect(bp).connect(slosh).connect(out);
      nodes.push(osc, src, lfo); extra.push(lp, og, bp, slosh, lg);
    } else if (kind === 'microwave') {
      // mains hum with a fan behind it
      out.gain.linearRampToValueAtTime(0.1, t + 0.08);
      const osc = ctx.createOscillator(); osc.type = 'square'; osc.frequency.value = 120;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 480;
      const og = ctx.createGain(); og.gain.value = 0.45;
      const src = ctx.createBufferSource(); src.buffer = bus.noise; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7;
      const fan = ctx.createGain(); fan.gain.value = 0.35;
      osc.connect(lp).connect(og).connect(out);
      src.connect(bp).connect(fan).connect(out);
      nodes.push(osc, src); extra.push(lp, og, bp, fan);
    } else {
      out.gain.linearRampToValueAtTime(0.14, t + 0.06);
      const src = ctx.createBufferSource(); src.buffer = bus.noise; src.loop = true;
      const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 4200; hp.Q.value = 0.6;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 7;
      const lg = ctx.createGain(); lg.gain.value = 0.04;
      lfo.connect(lg).connect(out.gain);
      src.connect(hp).connect(out);
      nodes.push(src, lfo); extra.push(hp, lg);
    }
    nodes.forEach((n) => n.start(t));
    const stop = (at: number) => {
      out.gain.cancelScheduledValues(at);
      out.gain.setValueAtTime(out.gain.value, at);
      out.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
      nodes.forEach((n) => { try { n.stop(at + 0.12); } catch { /* already stopped */ } });
      nodes[0].onended = () => { nodes.forEach((n) => n.disconnect()); extra.forEach((n) => n.disconnect()); };
    };
    this.loops.set(kind, { stop, timer: window.setTimeout(() => this.stopLoop(kind), maxS * 1000) });
  }

  stopLoop(kind: LoopKind) {
    const l = this.loops.get(kind);
    if (!l) return;
    this.loops.delete(kind);
    clearTimeout(l.timer);
    if (this.ctx) l.stop(this.ctx.currentTime);
  }

  stopAllLoops() { for (const k of [...this.loops.keys()]) this.stopLoop(k); }
  /** Stop the tools' loops only (a gadget's spin cycle or hum keeps going through a tool change). */
  stopToolLoops() { for (const k of TOOL_LOOPS) this.stopLoop(k); }

  /** Which loops are running (tests / debugging). */
  get activeLoops(): LoopKind[] { return [...this.loops.keys()]; }

  /** Soft UI tick for buttons. */
  click() {
    const g = this.gate('click', 0.05); if (!g) return;
    const [bus, t] = g;
    tone(bus, t, { type: 'triangle', from: 1200 * vary(0.05), to: 800, dur: 0.04, gain: 0.08 });
  }
}

function clamp01(v: number) { return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5; }
function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
}

export type Sfx = SfxEngine;
export const sfx: Sfx = new SfxEngine();

/** Unlock audio on the first user gesture (pointer, touch or key). Safe to call more than once. */
export function installAudioUnlock(): void {
  const go = () => {
    sfx.unlock();
    if (sfx.unlocked) {
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('touchend', go, true);
      window.removeEventListener('keydown', go, true);
    }
  };
  window.addEventListener('pointerdown', go, true);
  window.addEventListener('touchend', go, true);
  window.addEventListener('keydown', go, true);
}
