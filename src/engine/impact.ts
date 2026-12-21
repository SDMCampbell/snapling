/**
 * Impact frames: the anime / manga freeze-frame on a big hit.
 *
 * On trigger, time stops (the engine freezes physics, entities and the hand) for a short sequence of
 * stylised frames. Each frame replaces the room with a flat two-tone picture drawn by one fullscreen
 * shader pass: a solid ground, focus lines converging on the contact point, a jagged burst behind it,
 * and the subject (the creature hit) as a hard-edged silhouette or a negative, with a thick outline.
 * The held tool is recoloured to match (the hand overlay asks weaponInk()). A 2D overlay on top adds
 * lightning-shaped flashes on the first frame, an optional hand-lettered onomatopoeia and an optional
 * screen crack. Every frame snaps the camera in a little further with a Dutch tilt; at the end it all
 * snaps back to the normal picture with a heavy shake.
 *
 * Nothing is blurred: every edge is a hard step, so it reads like ink on paper and stays cheap.
 *
 * Comfort and safety:
 *   - Flash guard: every change of the full-screen ground's brightness is counted; a sequence never
 *     pushes the trailing second over 6 changes (3 flashes, the WCAG general flash limit). If the full
 *     sequence doesn't fit, it plays 'steady' (one ground colour, no flips); if that doesn't fit either,
 *     it plays 'calm'.
 *   - 'calm' (prefers-reduced-motion, the "Calmer hits" setting, or an exhausted flash budget): the
 *     normal picture freezes (shorter) and thin focus lines are drawn over it, then fade out. No ground
 *     change, no lightning, no camera tilt (reduced motion: no camera push either).
 */
import * as THREE from 'three';
import type { ImpactFrameLevel, ImpactFrameOptions, ImpactPalette } from '../core/contracts';
import type { StageCamera } from './camera';

// ---------------------------------------------------------------------------------------------
// Colours and frame styles
// ---------------------------------------------------------------------------------------------

const INK = 0x1b1424;
const PAPER = 0xfff8ec;
const RED = 0xe5352b;
const GOLD = 0xffc629;
const ELEC = 0x2552ff;
const CYAN = 0xa4f4ff;
const SKY = 0xc4efff;
const BLUE = 0x2a8fd6;
const YELLOW = 0xffe14d;

const css = (h: number) => `#${h.toString(16).padStart(6, '0')}`;
/** sRGB 0..1 components (the shader writes them straight to the sRGB canvas). */
const rgb = (h: number, out: THREE.Vector3) => out.set(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255);
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** WCAG relative luminance of an sRGB colour. */
export function relLuminance(h: number): number {
  return 0.2126 * lin(((h >> 16) & 255) / 255) + 0.7152 * lin(((h >> 8) & 255) / 255) + 0.0722 * lin((h & 255) / 255);
}

interface FrameStyle {
  /** Ground, focus lines, burst fill and its rim. */
  bg: number; lines: number; burst: number; burstRim: number;
  /** Subject two-tone: linear luminance above `thr` -> light, else dark. */
  light: number; dark: number; thr: number;
  /** Outline around the subject. */
  rim: number;
  /** The held tool's flat colour. */
  weapon: number;
  /** Lightning bolts and the onomatopoeia. */
  bolt: number; boltRim: number; word: number; wordRim: number;
}

/** Negative: ink ground, white figure with ink details, red burst. */
const NEG: FrameStyle = { bg: INK, lines: PAPER, burst: RED, burstRim: PAPER, light: PAPER, dark: INK, thr: 0.05, rim: INK, weapon: RED, bolt: YELLOW, boltRim: INK, word: YELLOW, wordRim: INK };
/** Positive: paper ground, ink silhouette (white eyes) with a paper outline over an ink burst. */
const POS: FrameStyle = { bg: PAPER, lines: INK, burst: INK, burstRim: INK, light: PAPER, dark: INK, thr: 0.8, rim: PAPER, weapon: RED, bolt: INK, boltRim: PAPER, word: RED, wordRim: INK };
const RED_A: FrameStyle = { bg: RED, lines: INK, burst: PAPER, burstRim: INK, light: PAPER, dark: INK, thr: 0.8, rim: PAPER, weapon: PAPER, bolt: PAPER, boltRim: INK, word: PAPER, wordRim: INK };
const RED_B: FrameStyle = { bg: RED, lines: PAPER, burst: INK, burstRim: PAPER, light: PAPER, dark: INK, thr: 0.05, rim: INK, weapon: INK, bolt: YELLOW, boltRim: INK, word: YELLOW, wordRim: INK };
const GOLD_A: FrameStyle = { bg: GOLD, lines: INK, burst: PAPER, burstRim: INK, light: PAPER, dark: INK, thr: 0.8, rim: PAPER, weapon: PAPER, bolt: PAPER, boltRim: INK, word: RED, wordRim: INK };
const ELEC_A: FrameStyle = { bg: ELEC, lines: CYAN, burst: CYAN, burstRim: PAPER, light: PAPER, dark: INK, thr: 0.05, rim: INK, weapon: INK, bolt: CYAN, boltRim: INK, word: CYAN, wordRim: INK };
const ELEC_B: FrameStyle = { bg: ELEC, lines: PAPER, burst: PAPER, burstRim: CYAN, light: PAPER, dark: INK, thr: 0.8, rim: CYAN, weapon: PAPER, bolt: PAPER, boltRim: INK, word: PAPER, wordRim: INK };
const WATER_A: FrameStyle = { bg: SKY, lines: BLUE, burst: PAPER, burstRim: BLUE, light: PAPER, dark: INK, thr: 0.8, rim: PAPER, weapon: PAPER, bolt: PAPER, boltRim: BLUE, word: BLUE, wordRim: INK };

/** Per palette: the full sequence (ground flips allowed) and the steady one (one ground colour). */
const PALETTES: Record<ImpactPalette, { full: FrameStyle[]; steady: FrameStyle[] }> = {
  ink: { full: [NEG, POS], steady: [NEG] },
  red: { full: [RED_A, NEG, RED_B, POS], steady: [RED_A, RED_B] },
  gold: { full: [GOLD_A, NEG], steady: [GOLD_A] },
  electric: { full: [ELEC_A, NEG, ELEC_B], steady: [ELEC_A, ELEC_B] },
  water: { full: [WATER_A], steady: [WATER_A] },
};

/** The room's ground, roughly (day/sunset/night all sit around here); used for the flash count. */
const ROOM_LUMINANCE = 0.42;
/** Brightness changes in any rolling second: 6 changes = 3 flashes (WCAG 2.3.1 general flash limit). */
const MAX_CHANGES_PER_S = 6;
const FLASH_DELTA = 0.1;

// ---------------------------------------------------------------------------------------------
// Shader: ground + focus lines + burst + subject silhouette, all hard-edged
// ---------------------------------------------------------------------------------------------

const VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSubj;
uniform vec2 res;
uniform vec2 center;
uniform float useAlpha;
uniform vec3 cBg, cLines, cBurst, cBurstRim, cLight, cDark, cRim;
uniform float thr;
uniform float nLines, clearR, lineW, seed;
uniform float burstR, spikes, burstRim, burstRot, stretch, rimPx;
uniform vec2 dir;

float hash(float n) { return fract(sin(n * 12.9898 + seed * 78.233) * 43758.5453); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// distance from the centre to a straight edge (a -> b) along direction d
float edgeT(vec2 a, vec2 b, vec2 d) {
  vec2 e = b - a;
  float den = d.x * e.y - d.y * e.x;
  return (a.x * e.y - a.y * e.x) / (abs(den) < 1e-5 ? 1e-5 : den);
}

void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec4 s = texture2D(tSubj, uv);
  vec2 p = gl_FragCoord.xy - center;
  float r = length(p);
  float a = atan(p.y, p.x);
  vec3 col = cBg;

  if (useAlpha < 0.5) {
    // no subject: the whole picture in two-tone, focus lines around the edges
    col = luma(s.rgb) > thr ? cLight : cDark;
  }

  // focus lines: wedges, thin near the middle, fat at the edges
  float f = (a / 6.2831853 + 0.5) * nLines;
  float i = floor(f);
  float t = fract(f);
  float h1 = hash(i), h2 = hash(i + 17.0);
  float r0 = clearR * (0.7 + 0.75 * h2);
  float rmax = length(res) * 0.5;
  float w = lineW * (0.25 + h1) * clamp((r - r0) / rmax, 0.0, 1.0);
  if (h1 > 0.22 && abs(t - 0.5) < w) col = cLines;

  if (useAlpha > 0.5) {
    // burst: a jagged star stretched along the blow, straight edges between tips and valleys
    vec2 q = vec2(dot(p, dir), dot(p, vec2(-dir.y, dir.x)));
    q.x /= stretch;
    float qa = atan(q.y, q.x) + burstRot;
    float qr = length(q);
    float seg = 6.2831853 / spikes;
    float fb = qa / seg;
    float j = floor(fb);
    float jt = fract(fb);
    float jn = mod(j + 1.0, spikes);
    float jj = mod(j, spikes);
    float aS = j * seg, aM = (j + 0.5) * seg, aE = (j + 1.0) * seg;
    float rIn0 = burstR * (0.42 + 0.16 * hash(jj + 50.0));
    float rIn1 = burstR * (0.42 + 0.16 * hash(jn + 50.0));
    float rOut = burstR * (0.72 + 0.55 * hash(jj + 31.0));
    vec2 vS = rIn0 * vec2(cos(aS), sin(aS));
    vec2 vM = rOut * vec2(cos(aM), sin(aM));
    vec2 vE = rIn1 * vec2(cos(aE), sin(aE));
    vec2 d = vec2(cos(qa), sin(qa));
    float edge = jt < 0.5 ? edgeT(vS, vM, d) : edgeT(vM, vE, d);
    if (qr < edge) col = qr > edge - burstRim ? cBurstRim : cBurst;

    // the subject: two-tone, with a thick outline
    if (s.a > 0.5) {
      col = luma(s.rgb) > thr ? cLight : cDark;
    } else {
      float hit = 0.0;
      for (int k = 0; k < 12; k++) {
        float ang = float(k) * 0.5235988;
        vec2 o = vec2(cos(ang), sin(ang)) * rimPx / res;
        hit = max(hit, texture2D(tSubj, uv + o).a);
      }
      if (hit > 0.5) col = cRim;
    }
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------------------------

type Mode = 'full' | 'steady' | 'calm';

interface Frame { style: FrameStyle; start: number; end: number; zoom: number; roll: number; seed: number }

interface Bolt { pts: number[] } // x0, y0, x1, y1 ... (CSS px, relative to the contact point), a closed polygon
interface Crack { lines: number[][] } // polylines (CSS px, relative to the contact point)

interface Plan {
  opts: ImpactFrameOptions;
  intensity: number;
  mode: Mode;
  frames: Frame[];
  start: number;
  /** End of the freeze (ms, performance.now()). */
  end: number;
  shake: number;
  point: THREE.Vector3;
  dir: THREE.Vector2;
  subjects: THREE.Object3D[];
  bolts: Bolt[];
  crack: Crack | null;
  crackUntil: number;
  word: string | null;
  wordStyle: FrameStyle;
  wordUntil: number;
  /** Calm focus lines (angle, inner radius factor, width factor). */
  calmLines: number[];
  calmFadeUntil: number;
}

/** Public record of the last frame (tests, debug overlay). */
export interface ImpactRecord {
  at: number;
  intensity: number;
  palette: ImpactPalette;
  mode: Mode;
  frames: number;
  freezeMs: number;
  word: string | null;
  crack: number;
}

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
  /** The part of the canvas not covered by HUD (CSS px): lettering stays inside it. */
  safeArea?(): { left: number; top: number; right: number; bottom: number };
}

export class ImpactFrames {
  private readonly host: ImpactHost;
  private plan: Plan | null = null;
  private level: ImpactFrameLevel = 'full';
  private readonly reducedMotion: boolean;
  /** Times (ms) of full-screen brightness changes, for the flash guard. */
  private changes: number[] = [];
  private frameIdx = -1;
  private seq = 0;
  last: ImpactRecord | null = null;
  count = 0;
  /** Debug / frame-stepped captures: stretch every duration by this factor (1 = normal). */
  timeScale = 1;

  // WebGL
  private rt: THREE.WebGLRenderTarget | null = null;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mat: THREE.ShaderMaterial;
  private readonly bufSize = new THREE.Vector2();
  private readonly clearCol = new THREE.Color();
  private readonly hidden: THREE.Object3D[] = [];

  // 2D overlay
  private readonly overlay: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private ow = 0; private oh = 0; private odpr = 1;
  private drew = false;

  private readonly scr = new THREE.Vector2();

  constructor(host: ImpactHost) {
    this.host = host;
    this.reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const v3 = () => ({ value: new THREE.Vector3() });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tSubj: { value: null },
        res: { value: new THREE.Vector2(1, 1) },
        center: { value: new THREE.Vector2() },
        useAlpha: { value: 1 },
        cBg: v3(), cLines: v3(), cBurst: v3(), cBurstRim: v3(), cLight: v3(), cDark: v3(), cRim: v3(),
        thr: { value: 0.5 },
        nLines: { value: 120 }, clearR: { value: 100 }, lineW: { value: 0.3 }, seed: { value: 0 },
        burstR: { value: 100 }, spikes: { value: 14 }, burstRim: { value: 4 }, burstRot: { value: 0 },
        stretch: { value: 1.2 }, rimPx: { value: 4 },
        dir: { value: new THREE.Vector2(1, 0) },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);

    this.overlay = document.createElement('canvas');
    this.overlay.className = 'snapling-impact';
    Object.assign(this.overlay.style, {
      position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '2',
    } as Partial<CSSStyleDeclaration>);
    host.container.appendChild(this.overlay);
    this.g = this.overlay.getContext('2d')!;
  }

  /** Compile the shader up front so the first big hit doesn't hitch. */
  /**
   * Compile everything an impact frame needs up front: the quad shader, and the scene's shaders in
   * their render-to-target variant (tone mapping etc. differ off-screen). Draws one throwaway pass into
   * the target and the quad into a 1x1 target, so the first real hit has nothing left to compile.
   */
  prewarm() {
    const { renderer, scene, camera } = this.host;
    const prevTarget = renderer.getRenderTarget();
    try {
      this.syncOverlay();
      renderer.getDrawingBufferSize(this.bufSize);
      const bw = Math.max(1, Math.floor(this.bufSize.x)), bh = Math.max(1, Math.floor(this.bufSize.y));
      if (!this.rt) {
        this.rt = new THREE.WebGLRenderTarget(bw, bh, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false });
        this.rt.texture.colorSpace = THREE.SRGBColorSpace;
      } else if (this.rt.width !== bw || this.rt.height !== bh) this.rt.setSize(bw, bh);
      renderer.setRenderTarget(this.rt);
      renderer.render(scene, camera);
      const tiny = this.warmTarget ??= new THREE.WebGLRenderTarget(1, 1);
      this.mat.uniforms.tSubj.value = this.rt.texture;
      renderer.setRenderTarget(tiny);
      renderer.render(this.quadScene, this.quadCam);
    } catch {
      /* compiled on first use */
    } finally {
      renderer.setRenderTarget(prevTarget);
    }
  }
  private warmTarget: THREE.WebGLRenderTarget | null = null;
  private knownPrograms = -1;
  private drawnKey = '';
  private overlayKey = '';

  /**
   * Off-screen rendering uses its own shader variants (three.js renders targets in linear space).
   * Whenever new shaders appear on screen (a creature is built, new props), warm their off-screen
   * twins right away, so the first impact frame never stalls on a compile.
   */
  private warmNewPrograms() {
    const n = this.host.renderer.info.programs?.length ?? 0;
    if (n === this.knownPrograms) return;
    this.prewarm();
    this.knownPrograms = this.host.renderer.info.programs?.length ?? 0;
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
      // one at a time: a bigger blow takes over, a smaller one adds its word / crack if it had none
      if (I <= cur.intensity) {
        if (opts.word && !cur.word) { cur.word = opts.word; cur.wordUntil = cur.end + 450; }
        return false;
      }
      this.finish(now, false);
    }
    const palette: ImpactPalette = opts.palette && PALETTES[opts.palette] ? opts.palette : 'ink';
    const nFrames = clamp(Math.round(opts.frames ?? (I < 0.35 ? 1 : I < 0.7 ? 2 : I < 1 ? 3 : 4)), 1, 6);
    const hold = clamp(opts.hold ?? 1, 0.3, 2) * Math.max(0.1, this.timeScale);

    // mode: the player's level, reduced motion, then the flash budget
    let mode: Mode = this.level === 'calm' || this.reducedMotion ? 'calm' : 'full';
    const pal = PALETTES[palette];
    let styles: FrameStyle[] = [];
    const pick = (list: FrameStyle[]) => Array.from({ length: nFrames }, (_, k) => list[k % list.length]);
    if (mode === 'full') {
      this.changes = this.changes.filter((t) => t > now - 1000);
      const budget = MAX_CHANGES_PER_S - this.changes.length;
      const full = pick(pal.full), steady = pick(pal.steady);
      if (countChanges(full) <= budget) styles = full;
      else if (countChanges(steady) <= budget) { styles = steady; mode = 'steady'; }
      else mode = 'calm';
    }
    const calm = mode === 'calm';

    // timing: the first frame holds longest; calm freezes are shorter
    const frames: Frame[] = [];
    const r = rng((now * 1000 + this.seq++ * 7919) | 0);
    const dirX = opts.direction && Number.isFinite(opts.direction.x) ? opts.direction.x : 1;
    const side = dirX < 0 ? -1 : 1;
    let t = now;
    if (calm) {
      const ms = (30 + 70 * I) * hold * (this.level === 'calm' ? 0.7 : 1);
      frames.push({ style: NEG, start: t, end: t + ms, zoom: this.reducedMotion ? 1 : 1 + 0.03 * I, roll: 0, seed: r() * 100 });
      t += ms;
    } else {
      for (let k = 0; k < nFrames; k++) {
        const ms = Math.max(34, (k === 0 ? 50 + 45 * I : 30 + 30 * I) * hold);
        const step = (k + 1) / nFrames;
        frames.push({
          style: styles[k],
          start: t,
          end: t + ms,
          zoom: 1 + (0.04 + 0.11 * I) * (0.55 + 0.45 * step),
          roll: (0.012 + 0.03 * I) * (k % 2 === 0 ? 1 : -1) * side,
          seed: r() * 100,
        });
        t += ms;
      }
      // count the ground changes at the times they happen
      const lums = [ROOM_LUMINANCE, ...frames.map((f) => relLuminance(f.style.bg)), ROOM_LUMINANCE];
      for (let k = 1; k < lums.length; k++) {
        if (isChange(lums[k - 1], lums[k])) this.changes.push(k - 1 < frames.length ? frames[k - 1].start : t);
      }
    }
    const end = t;
    const dir = new THREE.Vector2(opts.direction?.x ?? 1, opts.direction?.y ?? 0);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0);
    dir.normalize();

    const { width, height } = this.host.viewport();
    const minDim = Math.min(width, height), maxDim = Math.max(width, height);
    const subjects = (opts.subjects ?? []).filter((o): o is THREE.Object3D => !!o && (o as THREE.Object3D).isObject3D === true);

    // lightning (first frame) and the crack, in CSS px around the contact point
    const bolts: Bolt[] = [];
    if (!calm) {
      const n = Math.round(2 + 3 * Math.min(1, I));
      const burstR = minDim * (0.17 + 0.1 * Math.min(1.5, I));
      for (let b = 0; b < n; b++) bolts.push(makeBolt(r, (b / n) * Math.PI * 2 + r() * 0.9, burstR, minDim));
    }
    const crackAmt = clamp(opts.crack ?? 0, 0, 1);
    const crack = crackAmt > 0 ? makeCrack(r, crackAmt, minDim, maxDim) : null;
    const word = opts.word ? String(opts.word).slice(0, 18) : null;
    const calmLines: number[] = [];
    if (calm) {
      const n = Math.round(36 + 40 * I);
      for (let k = 0; k < n; k++) calmLines.push((k / n) * Math.PI * 2 + (r() - 0.5) * 0.08, 0.75 + r() * 0.6, 0.4 + r());
    }

    const shake = calm ? Math.min(0.6, 0.15 + 0.35 * I) : Math.min(1, 0.3 + 0.6 * I);
    this.plan = {
      opts, intensity: I, mode, frames, start: now, end, shake,
      point: new THREE.Vector3(pt.x, pt.y, 0), dir, subjects,
      bolts, crack, crackUntil: end + (650 + 400 * crackAmt) * this.timeScale,
      word, wordStyle: frames[0].style === NEG && calm ? RED_A : frames[0].style, wordUntil: end + 420 * this.timeScale,
      calmLines, calmFadeUntil: end + 160 * this.timeScale,
    };
    this.frameIdx = -1;
    this.count++;
    this.last = { at: now, intensity: I, palette, mode, frames: calm ? 1 : nFrames, freezeMs: end - now, word, crack: crackAmt };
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
        if (f.zoom > 1.001 || f.roll !== 0) this.host.stage.snap(p.point.x, p.point.y, f.zoom, p.mode === 'calm' ? 0 : f.roll);
        this.host.stage.holdShake = p.mode !== 'calm';
      }
    } else if (this.frameIdx >= 0) {
      this.finish(now, true);
    }
    if (this.plan && now >= this.plan.end && now > this.plan.crackUntil && now > this.plan.wordUntil && now > this.plan.calmFadeUntil) this.plan = null;
  }

  private finish(_now: number, shake: boolean) {
    const p = this.plan;
    this.host.stage.clearSnap();
    this.host.stage.holdShake = false;
    this.frameIdx = -1;
    if (p && shake) this.host.stage.addTrauma(p.shake);
  }

  /** The style on screen now (stylised modes only), else null. */
  private styleNow(now: number): FrameStyle | null {
    const p = this.plan;
    if (!p || p.mode === 'calm' || now >= p.end) return null;
    for (const f of p.frames) if (now < f.end) return f.style;
    return null;
  }

  /** The held tool's flat colour and outline while a stylised frame is up (the hand overlay recolours itself). */
  weaponInk(now = performance.now()): { fill: string; rim: string } | null {
    const s = this.styleNow(now);
    return s ? { fill: css(s.weapon), rim: css(s.weapon === INK ? (s.bg === INK ? RED : PAPER) : INK) } : null;
  }

  /**
   * Draw the stylised frame instead of the normal render. Returns false when the normal render
   * should run (no frame, or a calm one).
   */
  render(now: number): boolean {
    const p = this.plan;
    if (!p || p.mode === 'calm' || now >= p.end || this.frameIdx < 0) return false;
    const f = p.frames[this.frameIdx];
    const { renderer, scene, camera } = this.host;
    renderer.getDrawingBufferSize(this.bufSize);
    const bw = Math.max(1, Math.floor(this.bufSize.x)), bh = Math.max(1, Math.floor(this.bufSize.y));
    // time is frozen and the frame is a still: once drawn, the canvas already shows it
    // (skipping the draw leaves the last picture up), so only redraw when the frame changes
    const key = `${p.start}|${this.frameIdx}|${bw}x${bh}`;
    if (key === this.drawnKey) return true;
    this.drawnKey = key;
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(bw, bh, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false });
      // same output encoding as the canvas, so the creature's shaders are reused (no compile hitch)
      this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    } else if (this.rt.width !== bw || this.rt.height !== bh) this.rt.setSize(bw, bh);

    // which top-level objects hold a subject (still in the scene)
    const roots = new Set<THREE.Object3D>();
    for (const o of p.subjects) {
      let n: THREE.Object3D | null = o;
      while (n && n.parent && n.parent !== scene) n = n.parent;
      if (n && n.parent === scene && o.visible) roots.add(n);
    }
    const useAlpha = roots.size > 0;

    // 1) the subject alone (or the whole scene) into the target
    const prevBg = scene.background;
    renderer.getClearColor(this.clearCol);
    const prevAlpha = renderer.getClearAlpha();
    const hidden = this.hidden;
    hidden.length = 0;
    try {
      if (useAlpha) {
        for (const c of scene.children) if (c.visible && !roots.has(c)) { c.visible = false; hidden.push(c); }
        scene.background = null;
        renderer.setClearColor(0x000000, 0);
      }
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

    // 2) the stylised frame
    const u = this.mat.uniforms;
    const { width, height } = this.host.viewport();
    const pr = bw / Math.max(1, width);
    this.host.stage.worldToScreen(p.point.x, p.point.y, width, height, this.scr);
    const minDim = Math.min(bw, bh);
    const I = p.intensity;
    const st = f.style;
    u.tSubj.value = this.rt.texture;
    (u.res.value as THREE.Vector2).set(bw, bh);
    (u.center.value as THREE.Vector2).set(this.scr.x * pr, bh - this.scr.y * pr);
    u.useAlpha.value = useAlpha ? 1 : 0;
    rgb(st.bg, u.cBg.value); rgb(st.lines, u.cLines.value); rgb(st.burst, u.cBurst.value); rgb(st.burstRim, u.cBurstRim.value);
    rgb(st.light, u.cLight.value); rgb(st.dark, u.cDark.value); rgb(st.rim, u.cRim.value);
    u.thr.value = useAlpha ? st.thr : (st.bg === INK || st.thr < 0.5 ? 0.06 : 0.25);
    u.nLines.value = Math.round(70 + 90 * Math.min(1.5, I));
    u.clearR.value = minDim * (0.3 - 0.06 * Math.min(1.5, I));
    u.lineW.value = 0.22 + 0.16 * Math.min(1.5, I);
    u.seed.value = f.seed;
    const burstR = minDim * (0.19 + 0.11 * Math.min(1.5, I)) * (0.9 + 0.25 * (this.frameIdx / Math.max(1, p.frames.length - 1)));
    u.burstR.value = burstR;
    u.spikes.value = Math.round(11 + 5 * Math.min(1.5, I));
    u.burstRim.value = Math.max(2, 3.5 * pr);
    u.burstRot.value = f.seed;
    u.stretch.value = 1.25 + 0.15 * I;
    u.rimPx.value = Math.max(2, (2.5 + 1.5 * I) * pr);
    // the burst stretches along the blow (screen space: y flips)
    (u.dir.value as THREE.Vector2).set(p.dir.x, p.dir.y).normalize();
    renderer.render(this.quadScene, this.quadCam);
    return true;
  }

  // -------------------------------------------------------------------------------------------
  // 2D overlay: lightning, word, crack, calm lines
  // -------------------------------------------------------------------------------------------

  drawOverlay(now: number) {
    const p = this.plan;
    if (!p) { this.clearOverlay(); return; }
    this.syncOverlay();
    const g = this.g;
    const dpr = this.odpr;
    const { width, height } = this.host.viewport();
    this.host.stage.worldToScreen(p.point.x, p.point.y, width, height, this.scr);
    const cx = this.scr.x, cy = this.scr.y;
    const frozen = now < p.end;
    const style = this.styleNow(now);
    // everything here is a still between a few changes (frame cuts, pop-in, fades): only redraw
    // when what would be drawn changes; an untouched canvas keeps showing the last drawing
    const q = (v: number) => Math.round(v * 20);
    const calmA = p.mode === 'calm' && now < p.calmFadeUntil ? (frozen ? 1 : clamp((p.calmFadeUntil - now) / (p.calmFadeUntil - p.end), 0, 1)) : 0;
    const age = (now - p.start) / this.timeScale;
    const wordOut = p.word && now < p.wordUntil ? clamp((p.wordUntil - now) / (120 * this.timeScale), 0, 1) : 0;
    const crackFade = p.crack && now < p.crackUntil ? clamp((p.crackUntil - now) / (300 * this.timeScale), 0, 1) : 0;
    const key = `${p.start}|${this.frameIdx}|${style ? 1 : 0}|${Math.round(cx)},${Math.round(cy)}|${width}x${height}@${dpr}|${q(calmA)}|${age < 70 ? Math.round(age / 10) : 'in'}|${q(wordOut)}|${q(crackFade)}`;
    if (key === this.overlayKey && this.drew) return;
    this.overlayKey = key;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drew = true;

    // calm: thin focus lines over the normal picture, fading out after the freeze
    if (p.mode === 'calm' && now < p.calmFadeUntil) {
      const a = frozen ? 1 : clamp((p.calmFadeUntil - now) / (p.calmFadeUntil - p.end), 0, 1);
      drawCalmLines(g, cx, cy, width, height, p.calmLines, p.intensity, a);
    }
    // lightning: first frame only
    if (style && this.frameIdx === 0 && p.bolts.length) {
      g.save();
      g.translate(cx, cy);
      g.lineJoin = 'miter';
      for (const b of p.bolts) {
        g.beginPath();
        for (let k = 0; k < b.pts.length; k += 2) (k ? g.lineTo : g.moveTo).call(g, b.pts[k], b.pts[k + 1]);
        g.closePath();
        g.fillStyle = css(style.bolt);
        g.strokeStyle = css(style.boltRim);
        g.lineWidth = 3;
        g.stroke();
        g.fill();
      }
      g.restore();
    }
    // the crack in the glass
    if (p.crack && now < p.crackUntil) {
      const fade = clamp((p.crackUntil - now) / (300 * this.timeScale), 0, 1);
      drawCrack(g, cx, cy, p.crack, fade, style);
    }
    // the onomatopoeia
    if (p.word && now < p.wordUntil) {
      const age = (now - p.start) / this.timeScale;
      const out = clamp((p.wordUntil - now) / (120 * this.timeScale), 0, 1);
      const pop = age < 70 ? 1.35 - 0.35 * (age / 70) : 1;
      const safe = this.host.safeArea?.() ?? { left: 0, top: 0, right: width, bottom: height };
      drawWord(g, p.word, cx, cy, safe, style ?? p.wordStyle, p.intensity, pop * (0.85 + 0.15 * out), out, p.dir.x < 0 ? -1 : 1, dpr);
    }
  }

  private syncOverlay() {
    const { width, height } = this.host.viewport();
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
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
    this.warmTarget?.dispose();
    this.mat.dispose();
    (this.quadScene.children[0] as THREE.Mesh).geometry.dispose();
    this.overlay.remove();
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function isChange(a: number, b: number) {
  return Math.abs(a - b) >= FLASH_DELTA && Math.min(a, b) < 0.8;
}

/** Brightness changes a sequence causes: room -> frames -> room. */
function countChanges(styles: FrameStyle[]): number {
  const l = [ROOM_LUMINANCE, ...styles.map((s) => relLuminance(s.bg)), ROOM_LUMINANCE];
  let n = 0;
  for (let k = 1; k < l.length; k++) if (isChange(l[k - 1], l[k])) n++;
  return n;
}

/** A jagged lightning bolt polygon along angle `ang`, from inside the burst outward. */
function makeBolt(r: () => number, ang: number, burstR: number, minDim: number): Bolt {
  const r0 = burstR * (0.55 + 0.2 * r());
  const r1 = burstR * (1.9 + 0.9 * r());
  const n = 4 + Math.floor(r() * 3);
  const w0 = minDim * (0.022 + 0.012 * r());
  const left: number[] = [], right: number[] = [];
  const ca = Math.cos(ang), sa = Math.sin(ang);
  let off = 0;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const rr = r0 + (r1 - r0) * t;
    off = k === 0 || k === n ? 0 : (k % 2 ? 1 : -1) * minDim * (0.02 + 0.025 * r());
    const w = w0 * (1 - t) + 0.5;
    // along + across the bolt
    const x = ca * rr - sa * off, y = sa * rr + ca * off;
    left.push(x - sa * w, y + ca * w);
    right.unshift(x + sa * w, y - ca * w);
  }
  // swap pairs back to x,y order for the reversed side
  const rev: number[] = [];
  for (let k = 0; k < right.length; k += 2) rev.push(right[k], right[k + 1]);
  return { pts: [...left, ...rev] };
}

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
        // a branch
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
  // rings: join neighbouring cracks at about the same distance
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

function strokePolys(g: CanvasRenderingContext2D, lines: number[][]) {
  g.beginPath();
  for (const l of lines) {
    g.moveTo(l[0], l[1]);
    for (let k = 2; k < l.length; k += 2) g.lineTo(l[k], l[k + 1]);
  }
  g.stroke();
}

function drawCrack(g: CanvasRenderingContext2D, cx: number, cy: number, c: Crack, alpha: number, style: FrameStyle | null) {
  g.save();
  g.translate(cx, cy);
  g.globalAlpha = alpha;
  g.lineJoin = 'miter';
  g.lineCap = 'butt';
  const dark = style ? css(style.bg === INK ? PAPER : INK) : 'rgba(27,20,36,0.85)';
  const light = style ? css(style.bg === INK ? INK : PAPER) : '#ffffff';
  g.strokeStyle = dark;
  g.lineWidth = 3.2;
  strokePolys(g, c.lines);
  g.strokeStyle = light;
  g.lineWidth = 1.4;
  strokePolys(g, c.lines);
  g.restore();
}

function drawCalmLines(g: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, lines: number[], I: number, alpha: number) {
  const far = Math.hypot(w, h);
  const r0 = Math.min(w, h) * (0.32 - 0.05 * Math.min(1.5, I));
  g.save();
  g.globalAlpha = 0.7 * alpha;
  g.fillStyle = css(INK);
  g.beginPath();
  for (let k = 0; k < lines.length; k += 3) {
    const a = lines[k], rin = r0 * lines[k + 1], wid = (0.006 + 0.006 * I) * lines[k + 2];
    const ca = Math.cos(a), sa = Math.sin(a);
    g.moveTo(cx + ca * rin, cy + sa * rin);
    g.lineTo(cx + Math.cos(a - wid) * far, cy + Math.sin(a - wid) * far);
    g.lineTo(cx + Math.cos(a + wid) * far, cy + Math.sin(a + wid) * far);
    g.closePath();
  }
  g.fill();
  g.restore();
}

const WORD_FONT = "'Fredoka', ui-rounded, 'Segoe UI', system-ui, sans-serif";

/** Lettering is drawn once per word/size/colours into a sprite, then blitted with the pop transform. */
type WordSprite = { canvas: HTMLCanvasElement; total: number; size: number; w: number; h: number };
const wordSprites = new Map<string, WordSprite>();
let measureCtx: CanvasRenderingContext2D | null = null;
try { document.fonts?.addEventListener?.('loadingdone', () => wordSprites.clear()); } catch { /* no font events */ }

function wordSprite(word: string, baseSize: number, maxW: number, style: FrameStyle, dpr: number): WordSprite | null {
  const key = `${word}|${baseSize.toFixed(0)}|${maxW.toFixed(0)}|${style.word}|${style.wordRim}|${dpr}`;
  const hit = wordSprites.get(key);
  if (hit) return hit;
  measureCtx ??= document.createElement('canvas').getContext('2d');
  const m = measureCtx;
  if (!m) return null;
  let size = baseSize;
  m.font = `700 ${size.toFixed(0)}px ${WORD_FONT}`;
  const chars = [...word];
  const widths = chars.map((ch) => m.measureText(ch).width * 0.92);
  let total = widths.reduce((a, b) => a + b, 0);
  if (total > maxW) { const k = maxW / total; size *= k; for (let i = 0; i < widths.length; i++) widths[i] *= k; total = maxW; }
  const pad = size * 0.55;
  const w = total + pad * 2, h = size * 1.9;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * dpr));
  canvas.height = Math.max(1, Math.ceil(h * dpr));
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.translate(w / 2, h / 2);
  g.font = `700 ${size.toFixed(0)}px ${WORD_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  // stable per-word jitter
  let seed = 0;
  for (const ch of word) seed = (seed * 31 + ch.charCodeAt(0)) | 0;
  const r = rng(seed);
  let px = -total / 2;
  const glyphs = chars.map((ch, i) => {
    const gw = widths[i];
    const gx = px + gw / 2;
    px += gw;
    return { ch, x: gx, y: (r() - 0.5) * size * 0.16, rot: (r() - 0.5) * 0.32, s: 0.9 + r() * 0.25 };
  });
  const pass = (fn: (gl: typeof glyphs[number]) => void) => {
    for (const gl of glyphs) {
      g.save();
      g.translate(gl.x, gl.y);
      g.rotate(gl.rot);
      g.scale(gl.s, gl.s);
      fn(gl);
      g.restore();
    }
  };
  const ink = css(style.wordRim);
  // block shadow, then the outline, then the fill
  pass((gl) => { g.fillStyle = ink; g.fillText(gl.ch, size * 0.07, size * 0.09); g.strokeStyle = ink; g.lineWidth = size * 0.2; g.strokeText(gl.ch, size * 0.07, size * 0.09); });
  pass((gl) => { g.strokeStyle = ink; g.lineWidth = size * 0.2; g.strokeText(gl.ch, 0, 0); });
  pass((gl) => { g.fillStyle = css(style.word); g.fillText(gl.ch, 0, 0); });
  if (wordSprites.size > 24) wordSprites.clear();
  const sprite = { canvas, total, size, w, h };
  wordSprites.set(key, sprite);
  return sprite;
}

/** A hand-lettered onomatopoeia: each letter its own size and tilt, thick ink outline, block shadow. */
function drawWord(g: CanvasRenderingContext2D, word: string, cx: number, cy: number,
  safe: { left: number; top: number; right: number; bottom: number },
  style: FrameStyle, I: number, scale: number, alpha: number, side: number, dpr: number) {
  const w = Math.max(40, safe.right - safe.left), h = Math.max(40, safe.bottom - safe.top);
  const minDim = Math.min(w, h);
  const sp = wordSprite(word, minDim * (0.12 + 0.05 * Math.min(1.5, I)), w * 0.7, style, dpr);
  if (!sp) return;
  const { size } = sp;
  // the drawn word (padding, lean, tilt and pop included) always fits inside the safe area
  const halfW = (sp.w / 2) * 0.9 + sp.h * 0.18;
  if (2 * halfW * scale > w - 12) scale = (w - 12) / (2 * halfW);
  // sit above the contact (below it when there's no room above), toward the side the blow goes,
  // inside the part of the screen the HUD doesn't cover
  let x = cx + side * minDim * 0.08;
  const above = cy - minDim * 0.2;
  let y = above - size * 0.6 < safe.top ? cy + minDim * 0.24 : above;
  x = clamp(x, safe.left + halfW * scale + 6, safe.right - halfW * scale - 6);
  y = clamp(y, safe.top + size * 1.0, safe.bottom - size * 0.9);
  g.save();
  g.translate(x, y);
  g.rotate(-0.12 * side);
  g.scale(scale, scale);
  g.transform(1, 0, -0.18, 1, 0, 0); // italic lean
  g.globalAlpha = alpha;
  g.drawImage(sp.canvas, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
  g.restore();
}
