/**
 * Tiny WebAudio synthesis kit: every Snapling sound is built from these (no asset files).
 * All functions schedule nodes at an absolute time `t` and clean themselves up when done.
 */

export interface Bus {
  ctx: AudioContext;
  out: AudioNode;
  noise: AudioBuffer;
}

export function makeNoise(ctx: AudioContext, seconds = 1.5): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** Random multiplier around 1 (e.g. vary(0.06) -> 0.94..1.06). */
export const vary = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;

/** Attack/decay envelope on a gain param. Exponential decay to silence. */
export function envelope(g: AudioParam, t: number, peak: number, attack: number, decay: number) {
  g.cancelScheduledValues(t);
  g.setValueAtTime(0.0001, t);
  g.linearRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

export interface ToneOpts {
  type?: OscillatorType;
  from: number;
  to?: number;
  /** Seconds for the pitch glide (defaults to the whole duration). */
  glide?: number;
  dur: number;
  gain: number;
  attack?: number;
  /** Optional vibrato: rate Hz and depth in Hz. */
  vibrato?: { rate: number; depth: number };
  dest?: AudioNode;
  pan?: number;
}

export function tone(bus: Bus, t: number, o: ToneOpts): void {
  const { ctx } = bus;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.from, t);
  if (o.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + (o.glide ?? o.dur));
  const g = ctx.createGain();
  envelope(g.gain, t, o.gain, o.attack ?? 0.004, o.dur);
  let lfo: OscillatorNode | null = null;
  if (o.vibrato) {
    lfo = ctx.createOscillator();
    lfo.frequency.value = o.vibrato.rate;
    const lg = ctx.createGain();
    lg.gain.setValueAtTime(o.vibrato.depth, t);
    lg.gain.exponentialRampToValueAtTime(Math.max(0.01, o.vibrato.depth * 0.1), t + o.dur);
    lfo.connect(lg).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + o.dur + 0.05);
  }
  osc.connect(g);
  connectOut(bus, g, o.dest, o.pan);
  osc.start(t);
  osc.stop(t + (o.attack ?? 0.004) + o.dur + 0.05);
  osc.onended = () => { osc.disconnect(); g.disconnect(); lfo?.disconnect(); };
}

export interface NoiseOpts {
  filter: BiquadFilterType;
  freq: number;
  freqTo?: number;
  q?: number;
  dur: number;
  gain: number;
  attack?: number;
  dest?: AudioNode;
  pan?: number;
}

export function noise(bus: Bus, t: number, o: NoiseOpts): void {
  const { ctx } = bus;
  const src = ctx.createBufferSource();
  src.buffer = bus.noise;
  src.playbackRate.value = vary(0.1);
  const f = ctx.createBiquadFilter();
  f.type = o.filter;
  f.frequency.setValueAtTime(o.freq, t);
  if (o.freqTo !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqTo), t + o.dur);
  f.Q.value = o.q ?? 0.8;
  const g = ctx.createGain();
  envelope(g.gain, t, o.gain, o.attack ?? 0.002, o.dur);
  src.connect(f).connect(g);
  connectOut(bus, g, o.dest, o.pan);
  const offset = Math.random() * (bus.noise.duration - o.dur - 0.1);
  src.start(t, Math.max(0, offset), o.dur + 0.1);
  src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
}

function connectOut(bus: Bus, node: AudioNode, dest: AudioNode | undefined, pan: number | undefined) {
  const target = dest ?? bus.out;
  if (pan !== undefined && typeof bus.ctx.createStereoPanner === 'function') {
    const p = bus.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(p).connect(target);
  } else node.connect(target);
}

/**
 * Formant "voice": a buzzy source pushed through two band-pass formants, with a pitch contour.
 * Reads as a little cartoon vocalisation ("oof", "eep") without samples.
 */
export function vocal(bus: Bus, t: number, o: {
  contour: [number, number][]; // [timeOffset s, Hz]
  formants: [number, number];
  dur: number;
  gain: number;
  tremolo?: number;
  dest?: AudioNode;
}): void {
  const { ctx } = bus;
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  const [first, ...rest] = o.contour;
  osc.frequency.setValueAtTime(first[1], t + first[0]);
  for (const [dt, hz] of rest) osc.frequency.exponentialRampToValueAtTime(hz, t + dt);
  const sum = ctx.createGain();
  sum.gain.value = 1;
  for (const [i, fHz] of o.formants.entries()) {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = fHz;
    bp.Q.value = i === 0 ? 6 : 9;
    const fg = ctx.createGain();
    fg.gain.value = i === 0 ? 1 : 0.6;
    osc.connect(bp).connect(fg).connect(sum);
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(o.gain, t + 0.015);
  g.gain.setValueAtTime(o.gain, t + o.dur * 0.6);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  let trem: OscillatorNode | null = null;
  if (o.tremolo) {
    trem = ctx.createOscillator();
    trem.frequency.value = o.tremolo;
    const tg = ctx.createGain();
    tg.gain.value = o.gain * 0.5;
    trem.connect(tg).connect(g.gain);
    trem.start(t);
    trem.stop(t + o.dur + 0.05);
  }
  sum.connect(g).connect(o.dest ?? bus.out);
  osc.start(t);
  osc.stop(t + o.dur + 0.05);
  osc.onended = () => { osc.disconnect(); sum.disconnect(); g.disconnect(); trem?.disconnect(); };
}
