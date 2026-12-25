/**
 * Impact frames: the anime "impact frame" cut on a big hit.
 *
 * On trigger, time stops (the engine freezes physics, entities and the hand) and the picture cuts, for
 * a few very short frames, to stylised stills drawn by one fullscreen shader pass each (drawn once,
 * then held: the canvas keeps the last picture while nothing changes):
 *   'lines'  black; the creature and the held tool as glowing white line art (traced from their own
 *            pixels: the silhouette edge plus colour boundaries inside), thin streaks out of the contact
 *   'urchin' inverted: white, a dark burst of needle spikes around the creature (left as a white hole
 *            with a glowing rim), small spiky bursts flung off it
 *   'cross'  black; a long thin cross-shaped flare through the contact, a jagged core, broken shards
 *   'beam'   near white-out: a huge bright spiky blob and a thick beam streaking in along the blow,
 *            a tinted halo and iridescent petals at its edge
 *   'tint'   white; the urchin tinted with the palette, the creature as a hatched silhouette, a cross
 * Everything has bloom (analytic glow around lines, beams and edges) and an RGB split: the red and
 * blue channels are drawn a few pixels apart, so every edge gets red / cyan fringes. Colour is
 * otherwise almost absent; the palette only tints glow, rims and the tinted urchin.
 * Every frame snaps the camera in a little; at the end it all snaps back with a heavy shake.
 *
 * Comfort and safety:
 *   - Flash guard: each frame type has a measured mean luminance (FRAME_LUMINANCE); every change of
 *     >= 0.1 between consecutive pictures (room -> frames -> room) is counted, and a sequence never
 *     pushes the trailing second over 6 changes (3 flashes, the WCAG general flash limit). When the
 *     requested order doesn't fit, it is played with all light frames in one block (one inversion),
 *     then with only its most important light frame, then as black frames only, then 'calm'.
 *   - 'calm' (prefers-reduced-motion, the "Calmer hits" setting, or an exhausted flash budget) and
 *     weak hits ('subtle'): the normal picture freezes briefly with the glowing line art and streaks
 *     added over it. No ground change, no inversion, no white-out, no camera tilt (reduced motion:
 *     no camera push either).
 *   - A 2D overlay draws the optional screen crack as glowing white cracks.
 */
import * as THREE from 'three';
import type { ImpactFrameKind, ImpactFrameLevel, ImpactFrameOptions, ImpactPalette } from '../core/contracts';
import type { StageCamera } from './camera';

type Kind = ImpactFrameKind;
const KIND_ID: Record<Kind, number> = { lines: 0, urchin: 1, cross: 2, beam: 3, tint: 4 };
const KINDS: readonly Kind[] = ['lines', 'urchin', 'cross', 'beam', 'tint'];

/**
 * Mean WCAG relative luminance of each frame type over the stage, measured from captures at 390x844
 * and 1280x800 (intensity 1-1.5): lines 0.03-0.13, cross 0.04-0.15, urchin 0.75-0.91, beam 0.72-0.81,
 * tint 0.66-0.85. The values here are picked so that every pair that may differ by 0.1 counts as a change.
 */
export const FRAME_LUMINANCE: Record<Kind, number> = { lines: 0.03, cross: 0.05, urchin: 0.86, beam: 0.72, tint: 0.83 };
/** The room's picture, roughly (the rooms measure 0.5-0.65 by day, darker at night). */
const ROOM_LUMINANCE = 0.55;
/** Brightness changes in any rolling second: 6 changes = 3 flashes (WCAG 2.3.1 general flash limit). */
export const MAX_CHANGES_PER_S = 6;
const FLASH_DELTA = 0.1;
/** Below this intensity a hit gets one subtle frame over the scene (never a flash). */
const SUBTLE_BELOW = 0.35;

const isLight = (k: Kind) => FRAME_LUMINANCE[k] > 0.3;
export function isChange(a: number, b: number) {
  return Math.abs(a - b) >= FLASH_DELTA && Math.min(a, b) < 0.8;
}
/** Brightness changes a sequence causes: room -> frames -> room. */
export function countChanges(seq: readonly Kind[]): number {
  const l = [ROOM_LUMINANCE, ...seq.map((k) => FRAME_LUMINANCE[k]), ROOM_LUMINANCE];
  let n = 0;
  for (let k = 1; k < l.length; k++) if (isChange(l[k - 1], l[k])) n++;
  return n;
}

/** The default order for n frames: the reference rhythm, light and dark frames alternating. */
export function defaultSequence(n: number): Kind[] {
  const T: Kind[][] = [[], ['lines'], ['lines', 'cross'], ['lines', 'urchin', 'cross'], ['lines', 'urchin', 'cross', 'tint'], ['lines', 'urchin', 'cross', 'beam', 'tint']];
  const c = Math.max(1, Math.min(8, Math.round(n) || 1));
  if (c <= 5) return T[c].slice();
  const s = T[5].slice();
  for (let k = 5; k < c; k++) s.splice(3, 0, k % 2 ? 'lines' : 'cross'); // more black frames before the beam
  return s;
}
/** Same frames, the light ones in one block after the dark ones: one inversion instead of several. */
export function oneInversion(seq: readonly Kind[]): Kind[] {
  return [...seq.filter((k) => !isLight(k)), ...seq.filter(isLight)];
}
/** The black frames, then just the one light frame that matters most (the beam, else the tinted urchin). */
export function shortInversion(seq: readonly Kind[]): Kind[] {
  const d = seq.filter((k) => !isLight(k)).slice(0, 3);
  const light = (['beam', 'tint', 'urchin'] as Kind[]).find((k) => seq.includes(k));
  return light ? [...(d.length ? d : ['lines' as Kind]), light] : d;
}
/** Black frames only (line art, cross flares): one flash. */
export function darkOnly(seq: readonly Kind[]): Kind[] {
  const d = seq.filter((k) => !isLight(k)).slice(0, 3);
  if (d[0] !== 'lines') d.unshift('lines');
  if (d.length < 2 && seq.length > 1) d.push('cross');
  return d.slice(0, 3);
}

export type FullMode = 'full' | 'single' | 'short' | 'dark' | 'calm';
/** Pick what fits a flash budget (brightness changes still allowed this second): the order asked for, or a fallback. */
export function chooseSequence(wanted: readonly Kind[], budget: number): { seq: Kind[]; mode: FullMode } {
  const one = oneInversion(wanted), short = shortInversion(wanted), dark = darkOnly(wanted);
  if (countChanges(wanted) <= budget) return { seq: wanted.slice(), mode: 'full' };
  if (countChanges(one) <= budget) return { seq: one, mode: 'single' };
  if (short.some(isLight) && countChanges(short) <= budget) return { seq: short, mode: 'short' };
  if (countChanges(dark) <= budget) return { seq: dark, mode: 'dark' };
  return { seq: ['lines'], mode: 'calm' };
}
/** How long each frame holds (ms) at intensity I: a beat on the first, then a cut every 2-3 screen frames. */
export function frameDurations(n: number, I: number, hold = 1): number[] {
  const Ic = Math.min(1, Math.max(0, I));
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const base = k === 0 ? 40 + 30 * Ic : k === n - 1 ? 40 + 16 * Ic : 30 + 10 * Ic;
    out.push(Math.max(34, base * hold));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Palettes: the tint the frames take on (glow, hole rim, tinted urchin, streaks in the dark mass)
// ---------------------------------------------------------------------------------------------

interface Tint { glow: number; rim: number; tint: number; streak: number }
const TINTS: Record<ImpactPalette, Tint> = {
  ink: { glow: 0xffeedd, rim: 0xc8f8ff, tint: 0x6a6f8c, streak: 0x2a3a42 },
  red: { glow: 0xff5040, rim: 0xffd0c4, tint: 0xc4283c, streak: 0x4a1c24 },
  gold: { glow: 0xffb830, rim: 0xfff0b0, tint: 0xd4960e, streak: 0x4a3a12 },
  electric: { glow: 0x30d4ff, rim: 0xc4f4ff, tint: 0x2a78ff, streak: 0x12405a },
  water: { glow: 0x28e0cc, rim: 0xc0fff4, tint: 0x129a90, streak: 0x0e3c3a },
  purple: { glow: 0xb050ff, rim: 0xe8ccff, tint: 0x9a4cc8, streak: 0x36184c },
  void: { glow: 0xff7a3a, rim: 0xffd9b8, tint: 0xd0306a, streak: 0x3a1024 },
};
const rgb = (h: number, out: THREE.Vector3) => out.set(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255);
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** WCAG relative luminance of an sRGB colour. */
export function relLuminance(h: number): number {
  return 0.2126 * lin(((h >> 16) & 255) / 255) + 0.7152 * lin(((h >> 8) & 255) / 255) + 0.0722 * lin((h & 255) / 255);
}

// ---------------------------------------------------------------------------------------------
// Shader
// ---------------------------------------------------------------------------------------------

const VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec2 res;
uniform float px;
uniform float kind;
uniform float over;
uniform float seed;
uniform vec2 hitP;
uniform vec2 urcP;
uniform vec2 bdir;
uniform sampler2D tSubj;
uniform float hasSubj;
uniform vec4 sBox;
uniform sampler2D tTool;
uniform float hasTool;
uniform vec3 cGlow, cRim, cTint, cStreak;
uniform float uR, uL, uN, uSt;
uniform vec4 sec[4];
uniform float nSec;
uniform vec4 shard[3];
uniform float nShard;
uniform float rayN, rayL;
uniform float hLen, vLen, beamW, flareR;
uniform float blobR, bigW;
uniform float caPx;

const float PI = 3.14159265;
const float TAU = 6.2831853;

float hash(float n) { return fract(sin(n * 12.9898 + seed * 7.233) * 43758.5453); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }

// A spiky "sea urchin": a solid core of radius R with three layers of needle spikes up to L long,
// the longest toward angle sdA (stretch st). Returns coverage 0..1 (anti-aliased).
float spiky(vec2 q, float R, float L, float N, float st, float sdA, float s0) {
  float r = length(q);
  if (r > L * (1.0 + st) + 4.0 * px) return 0.0;
  float aa = 0.75 * px;
  float a = atan(q.y, q.x);
  float cov = smoothstep(R + aa, R - aa, r);
  for (int layer = 0; layer < 3; layer++) {
    // a few broad spikes, then more and more thin needles
    float fl = float(layer);
    float n = floor(N * (1.0 + 1.1 * fl + 0.3 * fl * fl));
    float seg = TAU / n;
    float i0 = floor((a + PI) / seg);
    float base = R * (0.72 - 0.08 * fl);
    float wm = 1.0 / (1.0 + 0.75 * fl + 0.25 * fl * fl);
    float k0 = 0.35 - 0.1 * fl;
    float k1 = 0.45 + 0.3 * fl;
    for (int j = -1; j <= 1; j++) {
      float i = mod(i0 + float(j), n);
      float k = i + fl * 131.0 + s0;
      float h1 = hash(k * 1.7);
      float h2 = hash(k * 3.3 + 7.0);
      float h3 = hash(k * 5.1 + 3.0);
      float ac = (i + 0.5 + (h1 - 0.5) * 0.8) * seg - PI;
      float da = mod(a - ac + PI, TAU) - PI;
      float lm = 1.0 + st * pow(max(cos(ac - sdA), 0.0), 4.0);
      float len = R + (L - R) * (k0 + k1 * h2 * h2) * lm;
      float t = (r - base) / max(len - base, 1.0);
      if (t < 0.0 || t > 1.0) continue;
      float hw = (0.5 + 0.6 * h3) * seg * base * wm * pow(1.0 - t, 1.25);
      float d = abs(da) * r;
      cov = max(cov, smoothstep(hw + aa, hw - aa, d));
    }
  }
  return cov;
}

// Fine radial streaks inside a dark burst (lighter hairs toward the tips).
float streaks(vec2 q, float R) {
  float a = atan(q.y, q.x);
  float r = length(q);
  float s = hash(floor((a + PI) / TAU * 420.0) + 900.0);
  return s * s * smoothstep(R * 0.8, R * 1.7, r);
}

// Thin bright streaks out of the contact: x = line, y = glow.
vec2 rays(vec2 q) {
  vec2 o = vec2(0.0);
  float aa = 0.75 * px;
  for (int k = 0; k < 20; k++) {
    float fk = float(k);
    if (fk >= rayN) break;
    float ang = (fk + 0.5 + (hash(fk * 2.3 + 50.0) - 0.5) * 0.9) / rayN * TAU;
    float len = rayL * (0.3 + 0.7 * hash(fk * 4.1 + 60.0));
    vec2 u = vec2(cos(ang), sin(ang));
    float al = dot(q, u);
    if (al < 0.0 || al > len) continue;
    float pr = abs(dot(q, vec2(-u.y, u.x)));
    float t = al / len;
    float w = px * (0.7 + 1.1 * hash(fk * 6.7 + 70.0)) * (1.0 - t);
    o.x = max(o.x, smoothstep(w + aa, w - aa, pr) * (1.0 - 0.4 * t));
    o.y += exp(-pr / (6.0 * px)) * (1.0 - t) * 0.4;
  }
  return o;
}

// One long thin streak from the origin along u.
vec2 streak(vec2 q, vec2 u, float len, float w) {
  float al = dot(q, u);
  if (al < 0.0 || al > len) return vec2(0.0);
  float pr = abs(dot(q, vec2(-u.y, u.x)));
  float t = al / len;
  float hw = w * (1.0 - t);
  float aa = 0.75 * px;
  return vec2(smoothstep(hw + aa, hw - aa, pr), exp(-pr / (4.0 * px)) * (1.0 - t) * 0.5);
}

// A beam along axis u through the origin, tapering to points at +-len: x = coverage, y = glow.
vec2 beam(vec2 q, vec2 u, float len, float w) {
  float al = abs(dot(q, u));
  float pr = abs(dot(q, vec2(-u.y, u.x)));
  float t = al / len;
  if (t > 1.0) return vec2(0.0);
  float hw = w * pow(1.0 - t, 0.8);
  float aa = 0.75 * px;
  return vec2(smoothstep(hw + aa, hw - aa, pr), exp(-pr / (w * 3.0 + 3.0 * px)) * (1.0 - t));
}

// A jagged shard: a saw-toothed blade at s.xy, angle s.z, length s.w.
float shardCov(vec2 p, vec4 s) {
  vec2 q = p - s.xy;
  float c = cos(s.z), sn = sin(s.z);
  vec2 l = vec2(c * q.x + sn * q.y, -sn * q.x + c * q.y);
  float L = s.w;
  if (l.x < 0.0 || l.x > L) return 0.0;
  float t = l.x / L;
  float top = L * 0.34 * (1.0 - t) * (0.45 + 0.55 * fract(t * 5.0));
  float bot = -L * 0.2 * (1.0 - t) * (0.5 + 0.5 * fract(t * 3.7 + 0.4));
  float aa = 0.75 * px;
  return smoothstep(bot - aa, bot + aa, l.y) * smoothstep(top + aa, top - aa, l.y);
}

// Line art of a sprite: its silhouette edge, plus colour boundaries inside (fainter).
float lineArt(sampler2D t, vec2 p, float w) {
  vec4 a = texture2D(t, (p + vec2(w, 0.0)) / res);
  vec4 b = texture2D(t, (p - vec2(w, 0.0)) / res);
  vec4 c = texture2D(t, (p + vec2(0.0, w)) / res);
  vec4 d = texture2D(t, (p - vec2(0.0, w)) / res);
  float outer = max(abs(a.a - b.a), abs(c.a - d.a));
  float inside = min(min(a.a, b.a), min(c.a, d.a));
  float inner = inside * smoothstep(0.05, 0.14, max(abs(lum(a.rgb) - lum(b.rgb)), abs(lum(c.rgb) - lum(d.rgb))));
  return clamp(max(outer * 1.5, inner * 0.75), 0.0, 1.0);
}

// Bloom around a sprite's silhouette edge: how much alpha changes on two rings around p.
float halo(sampler2D t, vec2 p, float r1, float r2) {
  float c = texture2D(t, p / res).a;
  float s1 = 0.0;
  float s2 = 0.0;
  for (int k = 0; k < 8; k++) {
    float an = float(k) * 0.7853982 + 0.3;
    vec2 u = vec2(cos(an), sin(an));
    s1 += abs(texture2D(t, (p + u * r1) / res).a - c);
    s2 += abs(texture2D(t, (p + u * r2) / res).a - c);
  }
  return s1 / 8.0 * 0.65 + s2 / 8.0 * 0.45;
}

float alphaAt(sampler2D t, vec2 p) { return texture2D(t, p / res).a; }

bool inBox(vec2 p, vec4 b, float m) { return p.x > b.x - m && p.y > b.y - m && p.x < b.z + m && p.y < b.w + m; }

// RGB split: red is drawn this far one way, blue the other (radial plus a twist, so radial
// spikes get fringes on their sides too).
vec2 caOff(vec2 p, vec2 c, float k) {
  vec2 d = p - c;
  float r = length(d);
  vec2 u = r > 0.001 ? d / r : vec2(1.0, 0.0);
  float m = max(res.x, res.y);
  return (u + vec2(-u.y, u.x) * 0.35) * k * (0.35 + 0.65 * min(1.0, r / (0.3 * m)));
}

float urchinAll(vec2 p, float sdA) {
  float m = spiky(p - urcP, uR, uL, uN, uSt, sdA, 0.0);
  for (int i = 0; i < 4; i++) {
    if (float(i) >= nSec) break;
    vec4 s = sec[i];
    m = max(m, spiky(p - s.xy, s.z, s.w, 11.0, 0.3, sdA + float(i), 40.0 + float(i) * 17.0));
  }
  return m;
}

float crossAll(vec2 p, out float glow) {
  vec2 q = p - hitP;
  vec2 h = beam(q, vec2(1.0, 0.0), hLen, beamW);
  vec2 v = beam(q, vec2(0.0, 1.0), vLen, beamW * 1.6);
  float f = spiky(q, flareR, flareR * 2.8, 16.0, 0.6, atan(-bdir.y, -bdir.x), 7.0);
  float cov = max(max(h.x, v.x), f);
  for (int i = 0; i < 3; i++) {
    if (float(i) >= nShard) break;
    cov = max(cov, shardCov(p, shard[i]));
  }
  float r = length(q);
  glow = h.y * 0.7 + v.y * 0.7 + exp(-max(r - flareR, 0.0) / (flareR * 1.1)) * 0.8;
  return cov;
}

float beamAll(vec2 p, out float dist) {
  vec2 q = p - hitP;
  vec2 back = -bdir;
  vec2 bc = q - bdir * blobR * 0.55;
  float blob = spiky(bc, blobR, blobR * 1.45, 22.0, 0.3, atan(bdir.y, bdir.x), 3.0);
  float al = dot(q, back);
  float pr = abs(dot(q, vec2(-back.y, back.x)));
  float aa = 1.0 * px;
  float b1 = al > 0.0 ? smoothstep(bigW + aa, bigW - aa, pr) : 0.0;
  vec2 side = vec2(-back.y, back.x);
  if (side.y > 0.0) side = -side; // the second beam goes down the screen
  float al2 = dot(q, side);
  float pr2 = abs(dot(q, back));
  float w2 = bigW * 0.5 * (1.0 - clamp(al2 / (0.4 * max(res.x, res.y)), 0.0, 1.0));
  float b2 = al2 > 0.0 ? smoothstep(w2 + aa, w2 - aa, pr2) : 0.0;
  dist = min(length(bc) - blobR * 1.15, min(al > 0.0 ? pr - bigW : 1e5, al2 > 0.0 ? pr2 - w2 : 1e5));
  return max(blob, max(b1, b2));
}

void main() {
  vec2 p = gl_FragCoord.xy;
  float grain = (ign(floor(p / max(px, 1.0)) + seed) - 0.5) * 0.8;
  int K = int(kind + 0.5);
  vec3 col = vec3(0.0);
  float aa = 0.75 * px;
  float sdA = atan(-bdir.y, -bdir.x);

  if (K == 0) {
    // glowing white line art on black (or added over the scene)
    vec2 o = caOff(p, hitP, caPx);
    float glow = 0.0;
    vec3 line = vec3(0.0);
    float w = 1.1 * px;
    if (hasSubj > 0.5) {
      line.r = lineArt(tSubj, p + o, w);
      line.g = lineArt(tSubj, p, w);
      line.b = lineArt(tSubj, p - o, w);
      if (inBox(p, sBox, 16.0 * px)) glow += halo(tSubj, p, 3.0 * px, 8.0 * px) * 1.6;
    }
    if (hasTool > 0.5) {
      line.r = max(line.r, lineArt(tTool, p + o, w));
      line.g = max(line.g, lineArt(tTool, p, w));
      line.b = max(line.b, lineArt(tTool, p - o, w));
      glow += halo(tTool, p, 3.0 * px, 8.0 * px) * 1.4;
    }
    vec2 rr = rays(p + o - hitP);
    vec2 rg = rays(p - hitP);
    vec2 rb = rays(p - o - hitP);
    vec2 tr = streak(p - hitP, -bdir, rayL * 1.6, 1.3 * px);
    vec2 tg = streak(p + o - hitP, -bdir, rayL * 1.6, 1.3 * px);
    float rc = length(p - hitP);
    float coreR = 4.0 * px;
    float core = smoothstep(coreR + aa, coreR - aa, rc);
    glow += rg.y + tr.y + exp(-rc / (coreR * 3.0)) * 1.4;
    col = max(line, vec3(rr.x, rg.x, rb.x));
    col = max(col, vec3(tg.x, tr.x, tr.x));
    col = max(col, vec3(core));
    col += mix(vec3(1.0), cGlow, 0.6) * glow * (over > 0.5 ? 0.4 : 0.7);
    if (over < 0.5) col += grain * 0.03;
  } else if (K == 1) {
    // inverted: white ground, dark needle burst, the creature a white hole with a glowing rim
    vec2 o = caOff(p, urcP, caPx);
    float mr = urchinAll(p + o, sdA);
    float mg = urchinAll(p, sdA);
    float mb = urchinAll(p - o, sdA);
    vec3 dark = vec3(0.012, 0.018, 0.022) + cStreak * streaks(p - urcP, uR) * 1.2;
    col = mix(vec3(1.0), dark, vec3(mr, mg, mb));
    if (hasSubj > 0.5) {
      vec2 o2 = o * 0.6;
      float ar = alphaAt(tSubj, p + o2);
      float ag = alphaAt(tSubj, p);
      float ab = alphaAt(tSubj, p - o2);
      col = mix(col, vec3(1.0), vec3(ar, ag, ab));
      if (inBox(p, sBox, 14.0 * px)) col += cRim * halo(tSubj, p, 2.5 * px, 7.0 * px) * (1.0 - ag) * mg * 3.2;
    }
    if (hasTool > 0.5) {
      float t1 = alphaAt(tTool, p + o);
      float t2 = alphaAt(tTool, p);
      float t3 = alphaAt(tTool, p - o);
      col = mix(col, vec3(0.02), vec3(t1, t2, t3));
    }
    col += grain * 0.03;
  } else if (K == 2) {
    // cross flare on black
    vec2 o = caOff(p, hitP, caPx * 1.2);
    float g0;
    float g1;
    float g2;
    float cr = crossAll(p + o, g0);
    float cg = crossAll(p, g1);
    float cb = crossAll(p - o, g2);
    vec3 white = mix(vec3(1.0), cGlow, 0.06);
    col = white * vec3(cr, cg, cb) + mix(vec3(1.0), cGlow, 0.65) * g1 * 0.6;
    col += grain * 0.03;
  } else if (K == 3) {
    // white-out: a huge bright blob and a thick beam along the blow, halo and iridescent petals
    vec2 o = caOff(p, hitP, caPx * 2.2);
    float d0;
    float d1;
    float d2;
    float wr = beamAll(p + o, d0);
    float wg = beamAll(p, d1);
    float wb = beamAll(p - o, d2);
    float minDim = min(res.x, res.y);
    float hal = exp(-max(d1, 0.0) / (0.1 * minDim));
    vec2 q = p - hitP - bdir * blobR * 0.55;
    float pet = spiky(q, blobR * 0.98, blobR * 1.45, 34.0, 0.2, atan(bdir.y, bdir.x), 61.0) * (1.0 - wg);
    float a = atan(q.y, q.x);
    vec3 petal = hue(a * 0.9 + hash(floor((a + PI) * 9.0)) * 0.5) * 0.6 + 0.4;
    col = cGlow * hal * 0.95 + petal * pet * 0.75;
    col = mix(col, vec3(1.0), vec3(wr, wg, wb));
    col += grain * 0.03;
  } else {
    // tinted urchin on white: tinted haze, dark cross, the creature as a hatched silhouette
    vec2 o = caOff(p, urcP, caPx);
    vec2 q = p - urcP;
    float r = length(q);
    vec3 haze = mix(cTint, vec3(1.0), 0.55);
    col = mix(vec3(1.0), haze, exp(-max(r - uR, 0.0) / (uL * 0.3)) * 0.45);
    float mr = urchinAll(p + o, sdA);
    float mg = urchinAll(p, sdA);
    float mb = urchinAll(p - o, sdA);
    vec3 dark = mix(vec3(0.05, 0.03, 0.06), cTint * 0.5, 0.55) + cTint * streaks(q, uR) * 0.6;
    col = mix(col, dark, vec3(mr, mg, mb));
    // a thin dark cross through the burst
    float big = max(res.x, res.y);
    vec2 hb = beam(p - urcP, vec2(1.0, 0.0), big, 2.6 * px);
    vec2 vb = beam(p - urcP, vec2(0.0, 1.0), big, 3.2 * px);
    vec2 hb2 = beam(p + o - urcP, vec2(1.0, 0.0), big, 2.6 * px);
    float cx = max(hb.x, vb.x);
    col = mix(col, vec3(0.08, 0.06, 0.09), vec3(max(cx, hb2.x), cx, cx) * 0.85);
    if (hasSubj > 0.5) {
      vec4 s = texture2D(tSubj, p / res);
      vec3 fill = mix(cTint, vec3(1.0), 0.5);
      float hatch = step(0.6, fract((p.x + p.y) / (4.5 * px))) * (0.35 + 0.65 * (1.0 - lum(s.rgb)));
      float hatch2 = step(0.7, fract((p.x - p.y) / (6.0 * px))) * (1.0 - lum(s.rgb));
      vec3 inner = fill * (1.0 - 0.32 * hatch - 0.25 * hatch2);
      col = mix(col, inner, s.a);
      float la = lineArt(tSubj, p, 0.85 * px);
      col = mix(col, vec3(0.1, 0.06, 0.12), la);
    }
    if (hasTool > 0.5) {
      float t1 = alphaAt(tTool, p + o);
      float t2 = alphaAt(tTool, p);
      float t3 = alphaAt(tTool, p - o);
      col = mix(col, vec3(0.06, 0.04, 0.07), vec3(t1, t2, t3));
    }
    col += grain * 0.03;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------------------------

type Mode = 'full' | 'single' | 'short' | 'dark' | 'subtle' | 'calm';

interface Frame { kind: Kind; start: number; end: number; zoom: number; roll: number; seed: number; over: boolean }

interface Crack { lines: number[][] } // polylines (CSS px, relative to the contact point)

interface Plan {
  opts: ImpactFrameOptions;
  intensity: number;
  palette: ImpactPalette;
  mode: Mode;
  frames: Frame[];
  start: number;
  /** End of the freeze (ms, performance.now()). */
  end: number;
  shake: number;
  point: THREE.Vector3;
  dir: THREE.Vector2;
  subjects: THREE.Object3D[];
  crack: Crack | null;
  crackUntil: number;
  word: string | null;
  ended: boolean;
}

/** Public record of the last frame (tests, debug overlay). */
export interface ImpactRecord {
  at: number;
  intensity: number;
  palette: ImpactPalette;
  mode: Mode;
  frames: number;
  /** The frame types, in the order they play, and when each starts (ms after `at`). */
  kinds: Kind[];
  times: number[];
  freezeMs: number;
  /** Brightness changes this one counted against the flash budget. */
  changes: number;
  word: string | null;
  crack: number;
}

/** What the HUD gets when a frame snaps back (its word, and where). */
export interface ImpactEnd { word: string | null; point: THREE.Vector3; intensity: number }

const clamp = THREE.MathUtils.clamp;

/** Small seeded random (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ImpactHost {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;
  readonly stage: StageCamera;
  readonly container: HTMLElement;
  viewport(): { width: number; height: number };
  /** The hand's overlay canvas (the held tool), traced into the frames like the creature. */
  toolCanvas?(): HTMLCanvasElement | null;
}

const box = new THREE.Box3();
const tmpBox = new THREE.Box3();
const corner = new THREE.Vector3();

export class ImpactFrames {
  private readonly host: ImpactHost;
  private plan: Plan | null = null;
  private level: ImpactFrameLevel = 'full';
  private readonly reducedMotion: boolean;
  /** Times (ms) of full-screen brightness changes, for the flash guard. */
  private changes: number[] = [];
  private frameIdx = -1;
  private seq = 0;
  private readonly endListeners = new Set<(e: ImpactEnd) => void>();
  last: ImpactRecord | null = null;
  count = 0;
  /** Debug / frame-stepped captures: stretch every duration by this factor (1 = normal). */
  timeScale = 1;

  // WebGL
  private rt: THREE.WebGLRenderTarget | null = null;
  private toolTex: THREE.CanvasTexture | null = null;
  private toolW = 0;
  private toolH = 0;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly matOver: THREE.ShaderMaterial;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly bufSize = new THREE.Vector2();
  private readonly clearCol = new THREE.Color();
  private readonly hidden: THREE.Object3D[] = [];
  private readonly subs = new Set<THREE.Object3D>();
  private readonly keep = new Set<THREE.Object3D>();

  // 2D overlay (the crack)
  private readonly overlay: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private ow = 0; private oh = 0; private odpr = 1;
  private drew = false;

  private readonly scr = new THREE.Vector2();

  constructor(host: ImpactHost) {
    this.host = host;
    this.reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const v3 = () => ({ value: new THREE.Vector3() });
    const v2 = () => ({ value: new THREE.Vector2() });
    const f = (v = 0) => ({ value: v });
    this.uniforms = {
      res: { value: new THREE.Vector2(1, 1) }, px: f(1), kind: f(0), over: f(0), seed: f(0),
      hitP: v2(), urcP: v2(), bdir: { value: new THREE.Vector2(1, 0) },
      tSubj: { value: null }, hasSubj: f(0), sBox: { value: new THREE.Vector4() },
      tTool: { value: null }, hasTool: f(0),
      cGlow: v3(), cRim: v3(), cTint: v3(), cStreak: v3(),
      uR: f(100), uL: f(200), uN: f(16), uSt: f(0.5),
      sec: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, nSec: f(0),
      shard: { value: [0, 1, 2].map(() => new THREE.Vector4()) }, nShard: f(0),
      rayN: f(10), rayL: f(100),
      hLen: f(300), vLen: f(200), beamW: f(3), flareR: f(20),
      blobR: f(200), bigW: f(40), caPx: f(2),
    };
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, depthTest: false, depthWrite: false });
    // calm / subtle: the line art is added over the normal picture
    this.matOver = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, depthTest: false, depthWrite: false,
      transparent: true, blending: THREE.AdditiveBlending,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.overlay = document.createElement('canvas');
    this.overlay.className = 'snapling-impact';
    Object.assign(this.overlay.style, {
      position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '2',
    } as Partial<CSSStyleDeclaration>);
    host.container.appendChild(this.overlay);
    this.g = this.overlay.getContext('2d')!;
  }

  /**
   * Compile everything an impact frame needs up front: both quad materials, and the scene's shaders in
   * their render-to-target variant. Draws one throwaway pass into the target and the quads onto one
   * pixel of the canvas, so the first real hit has nothing left to compile.
   */
  prewarm() {
    const { renderer, scene, camera } = this.host;
    const prevTarget = renderer.getRenderTarget();
    let scissorWas: boolean | null = null;
    try {
      this.syncOverlay();
      this.ensureTarget();
      renderer.setRenderTarget(this.rt);
      renderer.render(scene, camera);
      this.uniforms.tSubj.value = this.rt!.texture;
      this.uniforms.tTool.value = this.toolTexture() ?? this.rt!.texture;
      // the quads draw to the canvas itself: warm them there (the GPU driver may build a separate
      // shader per kind of target), on a single pixel that the next frame paints over
      renderer.setRenderTarget(null);
      scissorWas = renderer.getScissorTest();
      renderer.getScissor(this.scissor);
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 1, 1);
      for (const m of [this.mat, this.matOver]) {
        this.quad.material = m;
        renderer.render(this.quadScene, this.quadCam);
      }
    } catch {
      /* compiled on first use */
    } finally {
      this.quad.material = this.mat;
      if (scissorWas !== null) { renderer.setScissor(this.scissor); renderer.setScissorTest(scissorWas); }
      renderer.setRenderTarget(prevTarget);
    }
  }
  private readonly scissor = new THREE.Vector4();
  private knownPrograms = -1;
  private drawnKey = '';
  private overlayKey = '';

  /**
   * Off-screen rendering uses its own shader variants. Whenever new shaders appear on screen (a
   * creature is built, new props), warm their off-screen twins right away, so the first impact frame
   * never stalls on a compile.
   */
  private warmNewPrograms() {
    const n = this.host.renderer.info.programs?.length ?? 0;
    if (n === this.knownPrograms) return;
    this.prewarm();
    this.knownPrograms = this.host.renderer.info.programs?.length ?? 0;
  }

  private ensureTarget() {
    const { renderer } = this.host;
    renderer.getDrawingBufferSize(this.bufSize);
    const bw = Math.max(1, Math.floor(this.bufSize.x)), bh = Math.max(1, Math.floor(this.bufSize.y));
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(bw, bh, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false });
      // same output encoding as the canvas, so the creature's shaders are reused (no compile hitch)
      this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    } else if (this.rt.width !== bw || this.rt.height !== bh) this.rt.setSize(bw, bh);
    return { bw, bh };
  }

  private toolTexture(): THREE.CanvasTexture | null {
    const c = this.host.toolCanvas?.();
    if (!c) return null;
    // a resized canvas needs a fresh texture (the old storage has the old size)
    if (!this.toolTex || this.toolTex.image !== c || this.toolW !== c.width || this.toolH !== c.height) {
      this.toolTex?.dispose();
      this.toolW = c.width; this.toolH = c.height;
      this.toolTex = new THREE.CanvasTexture(c);
      this.toolTex.minFilter = THREE.LinearFilter;
      this.toolTex.magFilter = THREE.LinearFilter;
      this.toolTex.generateMipmaps = false;
    }
    return this.toolTex;
  }

  setLevel(level: ImpactFrameLevel) {
    this.level = level === 'calm' ? 'calm' : 'full';
  }
  get levelValue(): ImpactFrameLevel { return this.level; }

  /** True while time is frozen for the stylised frames. */
  freezing(now: number) {
    return !!this.plan && now < this.plan.end;
  }

  /** Whether an impact frame is on screen right now (frozen part). */
  get active() { return !!this.plan && performance.now() < this.plan.end; }

  /** While a full-screen frame is up the hand overlay hides (the tool is traced into the frame instead). */
  hidesTool(now = performance.now()): boolean {
    const p = this.plan;
    if (!p || now >= p.end || this.frameIdx < 0) return false;
    return !p.frames[this.frameIdx].over;
  }

  /** Called when a frame snaps back (with its word, if it had one). */
  onEnd(cb: (e: ImpactEnd) => void): () => void {
    this.endListeners.add(cb);
    return () => { this.endListeners.delete(cb); };
  }

  // -------------------------------------------------------------------------------------------
  // Trigger
  // -------------------------------------------------------------------------------------------

  trigger(opts: ImpactFrameOptions): boolean {
    const I = clamp(Number(opts.intensity) || 0, 0, 1.5);
    if (!(I > 0.01)) return false;
    const pt = opts.point;
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
    const now = performance.now();
    const cur = this.plan;
    if (cur && now < cur.end) {
      // one at a time: a bigger blow takes over, a smaller one adds its word if it had none
      if (I <= cur.intensity) {
        if (opts.word && !cur.word) cur.word = String(opts.word).slice(0, 18);
        return false;
      }
      this.finish(now, false);
    }
    const palette: ImpactPalette = opts.palette && TINTS[opts.palette] ? opts.palette : 'ink';
    const hold = clamp(opts.hold ?? 1, 0.3, 2) * Math.max(0.1, this.timeScale);
    let wanted: Kind[] = Array.isArray(opts.sequence)
      ? (opts.sequence as Kind[]).filter((k) => KINDS.includes(k)).slice(0, 8)
      : defaultSequence(opts.frames ?? (I < 0.6 ? 1 : I < 0.8 ? 2 : I < 1 ? 3 : 4));
    if (!wanted.length) wanted = ['lines'];

    // mode: the player's level, reduced motion, weak hits, then the flash budget
    let mode: Mode = this.level === 'calm' || this.reducedMotion ? 'calm' : I < SUBTLE_BELOW ? 'subtle' : 'full';
    let seq: Kind[] = ['lines'];
    if (mode === 'full') {
      this.changes = this.changes.filter((t) => t > now - 1000);
      const budget = MAX_CHANGES_PER_S - this.changes.length;
      const pick = chooseSequence(wanted, budget);
      seq = pick.seq; mode = pick.mode;
    }
    const over = mode === 'calm' || mode === 'subtle';

    const frames: Frame[] = [];
    const r = rng((now * 1000 + this.seq++ * 7919) | 0);
    const dirX = opts.direction && Number.isFinite(opts.direction.x) ? opts.direction.x : 1;
    const side = dirX < 0 ? -1 : 1;
    const Ic = Math.min(1, I);
    let t = now;
    if (over) {
      const ms = (40 + 60 * Ic) * hold * (this.level === 'calm' ? 0.8 : 1);
      frames.push({ kind: 'lines', start: t, end: t + ms, zoom: this.reducedMotion ? 1 : 1 + 0.025 * Ic, roll: 0, seed: r() * 100, over: true });
      t += ms;
    } else {
      const n = seq.length;
      // like the reference at real speed: a beat on the line art, then a cut every 2-3 screen frames
      const durs = frameDurations(n, I, hold / Math.max(0.1, this.timeScale)).map((d) => d * Math.max(0.1, this.timeScale));
      for (let k = 0; k < n; k++) {
        const ms = durs[k];
        const step = (k + 1) / n;
        frames.push({
          kind: seq[k], start: t, end: t + ms,
          // the camera punches in hard (anime close-up), a little further every frame
          zoom: 1 + (0.1 + 0.28 * Ic) * (0.65 + 0.35 * step) * (k % 2 === 1 ? 0.92 : 1),
          roll: (0.006 + 0.012 * Ic) * (k % 2 === 0 ? 1 : -1) * side,
          seed: r() * 100, over: false,
        });
        t += ms;
      }
    }
    // count the brightness changes at the times they happen
    let changes = 0;
    if (!over) {
      const lums = [ROOM_LUMINANCE, ...frames.map((f) => FRAME_LUMINANCE[f.kind]), ROOM_LUMINANCE];
      for (let k = 1; k < lums.length; k++) {
        if (isChange(lums[k - 1], lums[k])) { this.changes.push(k - 1 < frames.length ? frames[k - 1].start : t); changes++; }
      }
    }
    const end = t;
    const dir = new THREE.Vector2(opts.direction?.x ?? 1, opts.direction?.y ?? 0);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0);
    dir.normalize();

    const { width, height } = this.host.viewport();
    const minDim = Math.min(width, height), maxDim = Math.max(width, height);
    const subjects = (opts.subjects ?? []).filter((o): o is THREE.Object3D => !!o && (o as THREE.Object3D).isObject3D === true);
    const crackAmt = mode === 'calm' || mode === 'subtle' ? 0 : clamp(opts.crack ?? 0, 0, 1);
    const crack = crackAmt > 0 ? makeCrack(r, crackAmt, minDim, maxDim) : null;
    const word = opts.word ? String(opts.word).slice(0, 18) : null;

    const shake = over ? Math.min(0.6, 0.15 + 0.35 * I) : Math.min(1, 0.3 + 0.6 * I);
    this.plan = {
      opts, intensity: I, palette, mode, frames, start: now, end, shake,
      point: new THREE.Vector3(pt.x, pt.y, 0), dir, subjects,
      crack, crackUntil: end + (650 + 400 * crackAmt) * this.timeScale,
      word, ended: false,
    };
    this.frameIdx = -1;
    this.count++;
    this.last = { at: now, intensity: I, palette, mode, frames: frames.length, kinds: frames.map((f) => f.kind), times: frames.map((f) => f.start - now), freezeMs: end - now, changes, word, crack: crackAmt };
    return true;
  }

  // -------------------------------------------------------------------------------------------
  // Per frame
  // -------------------------------------------------------------------------------------------

  /** Advance the sequence (camera snaps per frame; the shake when it ends). Call before stage.update. */
  update(now: number) {
    const p = this.plan;
    if (!p) { this.warmNewPrograms(); return; }
    if (now < p.end) {
      let k = 0;
      while (k < p.frames.length - 1 && now >= p.frames[k].end) k++;
      if (k !== this.frameIdx) {
        this.frameIdx = k;
        const f = p.frames[k];
        // stylised frames don't show the room, so the view may centre on the action past the stage edges
        if (f.zoom > 1.001 || f.roll !== 0) this.host.stage.snap(p.point.x, p.point.y, f.zoom, f.over ? 0 : f.roll, f.over ? 0 : 0.75);
        this.host.stage.holdShake = !f.over;
      }
    } else if (!p.ended) {
      this.finish(now, true);
    }
    if (this.plan && now >= this.plan.end && now > this.plan.crackUntil) this.plan = null;
  }

  private finish(_now: number, natural: boolean) {
    const p = this.plan;
    this.host.stage.clearSnap();
    this.host.stage.holdShake = false;
    this.frameIdx = -1;
    if (!p) return;
    p.ended = true;
    if (natural) {
      this.host.stage.addTrauma(p.shake);
      const e: ImpactEnd = { word: p.word, point: p.point.clone(), intensity: p.intensity };
      for (const cb of [...this.endListeners]) { try { cb(e); } catch (err) { console.error('[impact] end listener failed', err); } }
    }
  }

  /**
   * Draw the stylised frame instead of the normal render. Returns false when the normal render
   * should run (no frame up).
   */
  render(now: number): boolean {
    const p = this.plan;
    if (!p || now >= p.end || this.frameIdx < 0) return false;
    const f = p.frames[this.frameIdx];
    const { renderer, scene, camera } = this.host;
    const { bw, bh } = this.ensureTarget();
    // time is frozen and the frame is a still: once drawn, the canvas already shows it
    // (skipping the draw leaves the last picture up), so only redraw when the frame changes
    const key = `${p.start}|${this.frameIdx}|${bw}x${bh}`;
    if (key === this.drawnKey) return true;
    this.drawnKey = key;

    const { width, height } = this.host.viewport();
    const pr = bw / Math.max(1, width);
    const needSubj = f.kind === 'lines' || f.kind === 'urchin' || f.kind === 'tint';

    // the subjects still on screen (and their ancestors, which stay visible so they render); the
    // first one (the creature) places the urchin
    const subs = this.subs;
    const keep = this.keep;
    subs.clear(); keep.clear();
    box.makeEmpty();
    // (line art traces every subject; the urchin cuts out only the first, so a machine doesn't bury it)
    const firstOnly = f.kind === 'urchin' || f.kind === 'tint';
    for (const o of p.subjects) {
      if (firstOnly && subs.size) break;
      let n: THREE.Object3D | null = o, shown = true;
      while (n && n !== scene) { if (!n.visible) shown = false; n = n.parent; }
      if (n !== scene || !shown) continue;
      subs.add(o);
      for (let a: THREE.Object3D | null = o; a; a = a.parent) keep.add(a);
      if (subs.size === 1) {
        try {
          // GPU-skinned meshes (the creature) give their real world box themselves
          const wb = o.userData?.worldBounds as ((b: THREE.Box3) => THREE.Box3) | undefined;
          if (typeof wb === 'function') wb(tmpBox); else tmpBox.setFromObject(o);
          if (!tmpBox.isEmpty()) box.copy(tmpBox);
        } catch { /* no geometry */ }
      }
    }
    const hasSubj = needSubj && subs.size > 0;
    const u = this.uniforms;
    this.host.stage.worldToScreen(p.point.x, p.point.y, width, height, this.scr);
    const hx = this.scr.x * pr, hy = bh - this.scr.y * pr;
    // subject box (buffer px, GL y-up)
    let x0 = hx, y0 = hy, x1 = hx, y1 = hy;
    const haveBox = subs.size > 0 && !box.isEmpty() && Number.isFinite(box.min.x);
    if (haveBox) {
      x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
      for (let k = 0; k < 4; k++) {
        corner.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, 0);
        this.host.stage.worldToScreen(corner.x, corner.y, width, height, this.scr);
        const sx = this.scr.x * pr, sy = bh - this.scr.y * pr;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
      }
      const padX = (x1 - x0) * 0.2, padY = (y1 - y0) * 0.2;
      x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
    }

    // 1) the subject alone into the target
    if (hasSubj) {
      const prevBg = scene.background;
      renderer.getClearColor(this.clearCol);
      const prevAlpha = renderer.getClearAlpha();
      const hidden = this.hidden;
      hidden.length = 0;
      try {
        const hideRest = (node: THREE.Object3D) => {
          for (const c of node.children) {
            if (!c.visible || subs.has(c)) continue;
            if (keep.has(c)) hideRest(c);
            else { c.visible = false; hidden.push(c); }
          }
        };
        hideRest(scene);
        scene.background = null;
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(this.rt);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);
      } finally {
        for (const c of hidden) c.visible = true;
        hidden.length = 0;
        scene.background = prevBg;
        renderer.setClearColor(this.clearCol, prevAlpha);
        renderer.setRenderTarget(null);
      }
    }
    const tool = needSubj ? this.toolTexture() : null;
    if (tool) tool.needsUpdate = true;

    // 2) the frame's parameters
    const I = p.intensity, Ic = Math.min(1, I);
    const minDim = Math.min(bw, bh), maxDim = Math.max(bw, bh);
    const r = rng(Math.floor(f.seed * 1000) + 17);
    const tint = TINTS[p.palette];
    (u.res.value as THREE.Vector2).set(bw, bh);
    u.px.value = pr;
    u.kind.value = KIND_ID[f.kind];
    u.over.value = f.over ? 1 : 0;
    u.seed.value = f.seed;
    (u.hitP.value as THREE.Vector2).set(hx, hy);
    (u.bdir.value as THREE.Vector2).copy(p.dir);
    u.tSubj.value = this.rt!.texture;
    u.hasSubj.value = hasSubj ? 1 : 0;
    (u.sBox.value as THREE.Vector4).set(x0, y0, x1, y1);
    u.tTool.value = tool ?? this.rt!.texture;
    u.hasTool.value = tool ? 1 : 0;
    rgb(tint.glow, u.cGlow.value); rgb(tint.rim, u.cRim.value); rgb(tint.tint, u.cTint.value); rgb(tint.streak, u.cStreak.value);
    // the urchin sits on the creature, its core just covering it
    const cx = haveBox ? (x0 + x1) / 2 : hx, cy = haveBox ? (y0 + y1) / 2 : hy;
    (u.urcP.value as THREE.Vector2).set(cx, cy);
    const subjR = haveBox ? (Math.max(x1 - x0, y1 - y0) * 0.5) / 1.4 : minDim * 0.12;
    const R = clamp(subjR * 1.1, minDim * 0.12, minDim * 0.3);
    const L = Math.min(maxDim * 0.8, Math.max(R * (2.2 + 0.7 * I), minDim * (0.36 + 0.12 * Ic)));
    u.uR.value = R; u.uL.value = L;
    u.uN.value = Math.round(20 + 10 * I);
    u.uSt.value = 0.5 + 0.55 * I;
    const nSec = f.kind === 'urchin' || f.kind === 'tint' ? (I < 0.7 ? 1 : I < 1 ? 2 : I < 1.25 ? 3 : 4) : 0;
    u.nSec.value = nSec;
    const secs = u.sec.value as THREE.Vector4[];
    for (let k = 0; k < 4; k++) {
      const a = (k / Math.max(1, nSec)) * Math.PI * 2 + r() * 1.4;
      const d = L * (0.75 + 0.45 * r());
      const s = R * (0.13 + 0.16 * r()) * (0.8 + 0.3 * Ic);
      secs[k].set(cx + Math.cos(a) * d, cy + Math.sin(a) * d, s, s * (2.2 + r()));
    }
    // cross flare
    u.hLen.value = maxDim * (0.3 + 0.12 * Ic) * (0.85 + 0.3 * r());
    u.vLen.value = minDim * (0.22 + 0.14 * Ic);
    // bold arms like the reference's cross flare: a few px at the core, tapering out
    u.beamW.value = Math.max((2.2 + 2.2 * I) * pr, minDim * (0.006 + 0.004 * I));
    u.flareR.value = minDim * (0.04 + 0.03 * I);
    const nShard = f.kind === 'cross' ? (I > 1.1 ? 3 : 2) : 0;
    u.nShard.value = nShard;
    const shards = u.shard.value as THREE.Vector4[];
    for (let k = 0; k < 3; k++) {
      const sx = (k % 2 === 0 ? 1 : -1) * (k === 0 ? (p.dir.x < 0 ? -1 : 1) : 1) * minDim * (0.1 + 0.16 * r());
      const len = minDim * (0.05 + 0.05 * r()) * (0.8 + 0.4 * Ic);
      shards[k].set(hx + sx, hy + (r() - 0.35) * minDim * 0.06, r() * Math.PI * 2, len);
    }
    // line art streaks
    u.rayN.value = Math.round(Math.min(20, 7 + 6 * I));
    u.rayL.value = minDim * (0.26 + 0.22 * Ic);
    // white-out
    // a near white-out: the blob and the beams cover most of the picture
    u.blobR.value = maxDim * (0.3 + 0.05 * I);
    u.bigW.value = minDim * (0.14 + 0.05 * I);
    u.caPx.value = (0.7 + 0.6 * Ic) * pr;

    // 3) draw (over the normal picture for calm / subtle frames)
    if (f.over) {
      renderer.render(scene, camera);
      const ac = renderer.autoClear;
      renderer.autoClear = false;
      this.quad.material = this.matOver;
      try { renderer.render(this.quadScene, this.quadCam); } finally { renderer.autoClear = ac; this.quad.material = this.mat; }
    } else {
      this.quad.material = this.mat;
      renderer.render(this.quadScene, this.quadCam);
    }
    return true;
  }

  // -------------------------------------------------------------------------------------------
  // 2D overlay: the crack
  // -------------------------------------------------------------------------------------------

  drawOverlay(now: number) {
    const p = this.plan;
    if (!p || !p.crack || now >= p.crackUntil) { this.clearOverlay(); return; }
    this.syncOverlay();
    const g = this.g;
    const dpr = this.odpr;
    const { width, height } = this.host.viewport();
    this.host.stage.worldToScreen(p.point.x, p.point.y, width, height, this.scr);
    const cx = this.scr.x, cy = this.scr.y;
    const frozen = now < p.end;
    const kind = frozen && this.frameIdx >= 0 && !p.frames[this.frameIdx].over ? p.frames[this.frameIdx].kind : null;
    const fade = frozen ? 1 : clamp((p.crackUntil - now) / (300 * this.timeScale), 0, 1);
    const key = `${p.start}|${kind}|${Math.round(cx)},${Math.round(cy)}|${width}x${height}@${dpr}|${Math.round(fade * 20)}`;
    if (key === this.overlayKey && this.drew) return;
    this.overlayKey = key;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drew = true;
    drawCrack(g, cx, cy, p.crack, fade, kind ? isLight(kind) : false, TINTS[p.palette].glow, kind === null);
  }

  private syncOverlay() {
    const { width, height } = this.host.viewport();
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    if (width === this.ow && height === this.oh && dpr === this.odpr) return;
    this.ow = width; this.oh = height; this.odpr = dpr;
    this.overlay.width = Math.max(1, Math.round(width * dpr));
    this.overlay.height = Math.max(1, Math.round(height * dpr));
  }

  private clearOverlay() {
    if (!this.drew) return;
    this.g.setTransform(1, 0, 0, 1, 0, 0);
    this.g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    this.drew = false;
  }

  dispose() {
    this.host.stage.clearSnap();
    this.host.stage.holdShake = false;
    this.rt?.dispose();
    this.toolTex?.dispose();
    this.mat.dispose();
    this.matOver.dispose();
    this.quad.geometry.dispose();
    this.overlay.remove();
    this.endListeners.clear();
  }
}

// ---------------------------------------------------------------------------------------------
// The crack
// ---------------------------------------------------------------------------------------------

/** Radial cracks with branches and a ring or two (spiderweb glass). */
function makeCrack(r: () => number, amt: number, minDim: number, maxDim: number): Crack {
  const lines: number[][] = [];
  const n = 5 + Math.round(5 * amt);
  const ends: { ang: number; pts: number[] }[] = [];
  for (let k = 0; k < n; k++) {
    let ang = (k / n) * Math.PI * 2 + (r() - 0.5) * 0.5;
    const len = (0.18 + 0.42 * amt) * maxDim * (0.5 + 0.5 * r());
    const pts = [0, 0];
    let x = 0, y = 0, d = 0;
    while (d < len) {
      const step = 12 + r() * 22;
      ang += (r() - 0.5) * 0.5;
      x += Math.cos(ang) * step; y += Math.sin(ang) * step; d += step;
      pts.push(x, y);
      if (r() < 0.22 && d > minDim * 0.05) {
        let ba = ang + (r() < 0.5 ? -1 : 1) * (0.4 + r() * 0.5), bx = x, by = y;
        const b = [bx, by];
        const bl = (len - d) * (0.25 + 0.3 * r());
        for (let bd = 0; bd < bl;) {
          const s = 10 + r() * 16;
          ba += (r() - 0.5) * 0.5;
          bx += Math.cos(ba) * s; by += Math.sin(ba) * s; bd += s;
          b.push(bx, by);
        }
        if (b.length > 2) lines.push(b);
      }
    }
    lines.push(pts);
    ends.push({ ang, pts });
  }
  const rings = amt > 0.45 ? 2 : 1;
  for (let ring = 0; ring < rings; ring++) {
    const rad = minDim * (0.07 + 0.08 * ring + 0.03 * amt);
    for (let k = 0; k < ends.length; k++) {
      if (r() < 0.25) continue;
      const a = pointAt(ends[k].pts, rad * (0.85 + 0.3 * r()));
      const b = pointAt(ends[(k + 1) % ends.length].pts, rad * (0.85 + 0.3 * r()));
      if (!a || !b) continue;
      const mx = (a[0] + b[0]) / 2 + (r() - 0.5) * 10, my = (a[1] + b[1]) / 2 + (r() - 0.5) * 10;
      lines.push([a[0], a[1], mx, my, b[0], b[1]]);
    }
  }
  return { lines };
}

function pointAt(pts: number[], dist: number): [number, number] | null {
  for (let k = 2; k < pts.length; k += 2) {
    if (Math.hypot(pts[k], pts[k + 1]) >= dist) return [pts[k], pts[k + 1]];
  }
  return null;
}

function strokePolys(g: CanvasRenderingContext2D, lines: number[][], dx = 0, dy = 0) {
  g.beginPath();
  for (const l of lines) {
    g.moveTo(l[0] + dx, l[1] + dy);
    for (let k = 2; k < l.length; k += 2) g.lineTo(l[k] + dx, l[k + 1] + dy);
  }
  g.stroke();
}

/**
 * Glowing white cracks with a red / cyan split (on light frames: dark cracks with the same fringe;
 * over the normal picture after the freeze: a dark under-stroke so they read on any room).
 */
function drawCrack(g: CanvasRenderingContext2D, cx: number, cy: number, c: Crack, alpha: number, light: boolean, glow: number, afterFreeze: boolean) {
  g.save();
  g.translate(cx, cy);
  g.globalAlpha = alpha;
  g.lineJoin = 'miter';
  g.lineCap = 'butt';
  const glowCss = `#${glow.toString(16).padStart(6, '0')}`;
  if (light) {
    g.strokeStyle = 'rgba(255,40,60,0.7)'; g.lineWidth = 1.6; strokePolys(g, c.lines, -1.2, 0);
    g.strokeStyle = 'rgba(0,200,255,0.7)'; strokePolys(g, c.lines, 1.2, 0);
    g.strokeStyle = '#0b0a10'; g.lineWidth = 1.8; strokePolys(g, c.lines);
  } else {
    if (afterFreeze) { g.strokeStyle = 'rgba(10,8,16,0.55)'; g.lineWidth = 3.4; strokePolys(g, c.lines); }
    g.globalCompositeOperation = afterFreeze ? 'source-over' : 'lighter';
    g.shadowColor = glowCss;
    g.shadowBlur = 8;
    g.strokeStyle = 'rgba(255,60,70,0.75)'; g.lineWidth = 1.4; strokePolys(g, c.lines, -1.2, 0);
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(40,210,255,0.75)'; strokePolys(g, c.lines, 1.2, 0);
    g.strokeStyle = '#ffffff'; g.lineWidth = 1.3; strokePolys(g, c.lines);
  }
  g.restore();
}
