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

export type VoiceKind = 'oof' | 'eep' | 'grumble' | 'giggle' | 'hey' | 'ow';

const MUTE_KEY = 'snapling.muted';
const MAX_VOICES = 28;

/** Minimum spacing between two sounds of the same kind (seconds). */
const THROTTLE: Record<string, number> = {
  punch: 0.035, slap: 0.04, whoosh: 0.11, grab: 0.08, throw: 0.15, smash: 0.09, squish: 0.12,
  voice: 0.32, clatter: 0.07, ko: 1.2, heal: 0.4, click: 0.03,
};

class SfxEngine {
  private ctx: AudioContext | null = null;
  private bus: Bus | null = null;
  private master: GainNode | null = null;
  private last = new Map<string, number>();
  private voices = 0;
  private _muted = readMuted();
  private muteCbs = new Set<(m: boolean) => void>();

  get muted() { return this._muted; }
  get unlocked() { return !!this.ctx && this.ctx.state === 'running'; }

  setMuted(m: boolean) {
    this._muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* private mode */ }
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
    const ctx = this.ctx, bus = this.bus;
    if (!ctx || !bus || this._muted || ctx.state !== 'running') return null;
    const now = ctx.currentTime;
    const prev = this.last.get(kind) ?? -1;
    if (now - prev < (THROTTLE[kind] ?? 0.03)) return null;
    if (this.voices >= MAX_VOICES && !essential) return null;
    this.last.set(kind, now);
    this.voices++;
    setTimeout(() => { this.voices = Math.max(0, this.voices - 1); }, durS * 1000 + 60);
    return [bus, now + 0.005];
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
