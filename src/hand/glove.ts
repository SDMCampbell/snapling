/**
 * The 2D cartoon glove: drawn with Canvas2D paths into an offscreen sprite (redrawn only
 * when the pose or size changes), then composited by the hand overlay with rotation,
 * squash/stretch, a soft drop shadow and smear ghosts.
 *
 * Local glove space (units = `unit` px, y down): palm centre at (0, 0), fingers point to -y,
 * thumb on the left (a right hand seen from the back), cuff at +y.
 */
import { HAND } from './tuning';

export interface GlovePose {
  /** Per finger (index, middle, ring, pinky): 0 straight .. 1 curled into a fist. */
  curl: [number, number, number, number];
  /** Finger fan: 0 together .. 1 spread wide. */
  spread: number;
  /** Thumb: 0 out to the side .. 1 tucked across the knuckles. */
  thumb: number;
  /** Flat slapping hand: fingers together, a touch longer, palm narrower. */
  flat: number;
}

export const makePose = (curl: number[], spread: number, thumb: number, flat: number): GlovePose => ({
  curl: [curl[0], curl[1], curl[2], curl[3]], spread, thumb, flat,
});

export const POSES = {
  open: makePose([0.04, 0.02, 0.04, 0.08], 1, 0, 0),
  anticipate: makePose([0.24, 0.2, 0.24, 0.3], 0.55, 0.3, 0),
  grip: makePose([0.66, 0.62, 0.64, 0.7], 0.2, 0.7, 0),
  fist: makePose([1, 1, 1, 1], 0, 1, 0),
  flat: makePose([0, 0, 0, 0.02], 0.08, 0.12, 1),
  /** Wrapped around a tool handle. */
  hold: makePose([0.86, 0.84, 0.86, 0.9], 0, 0.82, 0),
} as const;

/** A glove-like sprite that is redrawn from a pose (the glove, the boxing mitt). */
export interface PoseSprite {
  render(pose: GlovePose, unitPx: number): void;
  /** The canvas with the palm centre as its origin. */
  readonly ref: { readonly canvas: HTMLCanvasElement; readonly ox: number; readonly oy: number };
}

export function copyPose(out: GlovePose, a: GlovePose): GlovePose {
  for (let i = 0; i < 4; i++) out.curl[i] = a.curl[i];
  out.spread = a.spread;
  out.thumb = a.thumb;
  out.flat = a.flat;
  return out;
}

export function mixPose(out: GlovePose, a: GlovePose, b: GlovePose, t: number): GlovePose {
  for (let i = 0; i < 4; i++) out.curl[i] = a.curl[i] + (b.curl[i] - a.curl[i]) * t;
  out.spread = a.spread + (b.spread - a.spread) * t;
  out.thumb = a.thumb + (b.thumb - a.thumb) * t;
  out.flat = a.flat + (b.flat - a.flat) * t;
  return out;
}

export function approachPose(cur: GlovePose, target: GlovePose, k: number) {
  mixPose(cur, cur, target, Math.min(1, Math.max(0, k)));
}

function poseDelta(a: GlovePose, b: GlovePose): number {
  let d = Math.abs(a.spread - b.spread) + Math.abs(a.thumb - b.thumb) + Math.abs(a.flat - b.flat);
  for (let i = 0; i < 4; i++) d += Math.abs(a.curl[i] - b.curl[i]);
  return d;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Sprite extent in glove units (half size); the glove spans about -0.62..+0.62. */
const HALF_EXTENT = 0.78;

interface Seg { x0: number; y0: number; x1: number; y1: number; r: number }

export class GloveSprite implements PoseSprite {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly last: GlovePose = makePose([9, 9, 9, 9], 9, 9, 9);
  private lastUnit = -1;
  /** Glove unit in device pixels of the last render. */
  unitPx = 1;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 2;
    this.ctx = this.canvas.getContext('2d')!;
  }

  /** Half the sprite's size in device px (draw it centred on the palm). */
  get halfPx() {
    return this.canvas.width / 2;
  }

  get ref() {
    const h = this.canvas.width / 2;
    return { canvas: this.canvas, ox: h, oy: h };
  }

  /** Redraw if the pose or size changed. unitPx = glove unit in device pixels. */
  render(pose: GlovePose, unitPx: number) {
    const u = Math.max(8, Math.round(unitPx * 4) / 4);
    if (u === this.lastUnit && poseDelta(pose, this.last) < 0.004) return;
    copyPose(this.last, pose);
    this.lastUnit = u;
    this.unitPx = u;
    const size = Math.ceil(u * HALF_EXTENT * 2);
    if (this.canvas.width !== size) {
      this.canvas.width = size;
      this.canvas.height = size;
    }
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, size, size);
    g.setTransform(u, 0, 0, u, size / 2, size / 2);
    drawGlove(g, pose, u);
  }
}

function capsule(g: CanvasRenderingContext2D, s: Seg, widen: number) {
  g.lineWidth = (s.r + widen) * 2;
  g.beginPath();
  g.moveTo(s.x0, s.y0);
  g.lineTo(s.x1 + (s.x1 === s.x0 && s.y1 === s.y0 ? 1e-4 : 0), s.y1);
  g.stroke();
}

function roundRectPath(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, r: number) {
  const rr = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
  g.beginPath();
  g.moveTo(x0 + rr, y0);
  g.arcTo(x1, y0, x1, y1, rr);
  g.arcTo(x1, y1, x0, y1, rr);
  g.arcTo(x0, y1, x0, y0, rr);
  g.arcTo(x0, y0, x1, y0, rr);
  g.closePath();
}

/** Cuff: flares toward the wrist. */
function cuffPath(g: CanvasRenderingContext2D, top: number, bottom: number, wTop: number, wBot: number, r: number) {
  g.beginPath();
  g.moveTo(-wTop / 2 + r, top);
  g.lineTo(wTop / 2 - r, top);
  g.quadraticCurveTo(wTop / 2, top, wTop / 2 + (wBot - wTop) * 0.12, top + r);
  g.lineTo(wBot / 2, bottom - r);
  g.quadraticCurveTo(wBot / 2, bottom, wBot / 2 - r, bottom);
  g.lineTo(-wBot / 2 + r, bottom);
  g.quadraticCurveTo(-wBot / 2, bottom, -wBot / 2, bottom - r);
  g.lineTo(-wTop / 2 - (wBot - wTop) * 0.12, top + r);
  g.quadraticCurveTo(-wTop / 2, top, -wTop / 2 + r, top);
  g.closePath();
}

const FINGER_X = [-0.19, -0.063, 0.063, 0.19];
const FINGER_LEN = [0.27, 0.32, 0.3, 0.24];
const FINGER_FAN = [-0.24, -0.08, 0.07, 0.22];
const FINGER_R = 0.074;

/** Draw the glove at the current transform (1 unit = glove unit). */
export function drawGlove(g: CanvasRenderingContext2D, p: GlovePose, unitPx: number) {
  const ow = Math.max(1.6 / unitPx, 0.034); // outline width (units), at least ~1.6 device px
  const OUT = hex(HAND.outlineColor);
  const flat = p.flat;
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // --- geometry -------------------------------------------------------------------------
  const palmHalfW = lerp(0.29, 0.255, flat);
  const palmTop = -0.2, palmBot = 0.34;
  const fingers: Seg[] = [];
  const tips: Array<{ x: number; y: number; dx: number; dy: number; len: number }> = [];
  for (let i = 0; i < 4; i++) {
    const c = Math.min(1, Math.max(0, p.curl[i]));
    const bx = FINGER_X[i] * lerp(1, 0.9, flat);
    const by = -0.1 + 0.02 * c;
    const fan = FINGER_FAN[i] * p.spread + (flat > 0 ? -FINGER_X[i] * 0.35 * flat : 0);
    // curled fingers stay as knuckle bumps poking over the palm
    const len = (FINGER_LEN[i] + 0.05 * flat) * (1 - c) + 0.1 * c;
    const dx = Math.sin(fan), dy = -Math.cos(fan);
    fingers.push({ x0: bx, y0: by + 0.1, x1: bx + dx * len, y1: by + dy * len, r: FINGER_R * lerp(1, 1.06, c) });
    tips.push({ x: bx + dx * len, y: by + dy * len, dx, dy, len });
  }
  // thumb: open (out to the left, pointing up-left) -> tucked (across the knuckles)
  const tAng = lerp(lerp(-2.3, -1.85, flat), -0.32, p.thumb);
  const tLen = lerp(0.24, 0.27, p.thumb);
  const tBase = { x: lerp(-0.25, -0.23, p.thumb), y: lerp(0.12, 0.04, p.thumb) };
  const thumb: Seg = {
    x0: tBase.x, y0: tBase.y,
    x1: tBase.x + Math.cos(tAng) * tLen, y1: tBase.y + Math.sin(tAng) * tLen,
    r: 0.078,
  };
  const thumbFront = p.thumb > 0.5;

  // gradient: light from the upper left
  const grad = g.createLinearGradient(-0.45, -0.55, 0.4, 0.45);
  grad.addColorStop(0, hex(HAND.gloveLight));
  grad.addColorStop(0.45, hex(HAND.gloveColor));
  grad.addColorStop(1, hex(HAND.gloveShade));

  const palm = () => roundRectPath(g, -palmHalfW, palmTop, palmHalfW, palmBot, 0.2);

  // --- back group: fingers + palm (+ thumb when it's out) ---------------------------------
  g.strokeStyle = OUT;
  g.fillStyle = OUT;
  for (const f of fingers) capsule(g, f, ow);
  if (!thumbFront) capsule(g, thumb, ow);
  palm();
  g.lineWidth = ow * 2;
  g.stroke();

  g.strokeStyle = grad;
  g.fillStyle = grad;
  for (const f of fingers) capsule(g, f, 0);
  if (!thumbFront) capsule(g, thumb, 0);
  palm();
  g.fill();

  // finger separations: a crease between neighbours, from the knuckle line up
  g.strokeStyle = hex(HAND.gloveCrease);
  g.lineWidth = ow * 0.75;
  for (let i = 0; i < 3; i++) {
    const a = tips[i], b = tips[i + 1];
    const fa = fingers[i], fb = fingers[i + 1];
    const mx0 = (fa.x0 + fb.x0) / 2, my0 = -0.1 + 0.02 * Math.max(p.curl[i], p.curl[i + 1]);
    const reach = Math.min(a.len, b.len) - FINGER_R * 0.6;
    if (reach <= 0.01) continue;
    const dx = (a.dx + b.dx) / 2, dy = (a.dy + b.dy) / 2;
    g.beginPath();
    g.moveTo(mx0, my0 + 0.02);
    g.lineTo(mx0 + dx * reach, my0 + dy * reach);
    g.stroke();
  }
  // knuckle folds when curled
  for (let i = 0; i < 4; i++) {
    const c = p.curl[i];
    if (c < 0.35) continue;
    const t = tips[i];
    g.globalAlpha = Math.min(1, (c - 0.35) * 2.5) * 0.8;
    g.beginPath();
    g.arc(t.x, t.y + 0.035, FINGER_R * 0.62, Math.PI * 1.15, Math.PI * 1.85);
    g.stroke();
    g.globalAlpha = 1;
  }
  // three stitch lines on the back of the hand
  g.strokeStyle = hex(HAND.gloveCrease);
  g.globalAlpha = 0.55;
  g.lineWidth = ow * 0.7;
  for (let k = -1; k <= 1; k++) {
    const x = k * 0.095 * lerp(1, 0.9, flat);
    g.beginPath();
    g.moveTo(x, 0.02);
    g.quadraticCurveTo(x + k * 0.012, 0.1, x + k * 0.02, 0.17);
    g.stroke();
  }
  g.globalAlpha = 1;

  // highlights
  g.strokeStyle = 'rgba(255,255,255,0.6)';
  g.lineWidth = 0.032;
  for (let i = 0; i < 4; i++) {
    const t = tips[i];
    if (t.len < 0.12) continue;
    const nx = -t.dy, ny = t.dx; // left side of the finger
    const ox = t.x - nx * FINGER_R * 0.45, oy = t.y - ny * FINGER_R * 0.45;
    g.beginPath();
    g.moveTo(ox - t.dx * 0.03, oy - t.dy * 0.03);
    g.lineTo(ox - t.dx * Math.min(0.1, t.len * 0.4), oy - t.dy * Math.min(0.1, t.len * 0.4));
    g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.45)';
  g.lineWidth = 0.04;
  g.beginPath();
  g.arc(-palmHalfW + 0.2, palmTop + 0.2, 0.13, Math.PI * 1.08, Math.PI * 1.42);
  g.stroke();

  // --- thumb in front (fist / grip) --------------------------------------------------------
  if (thumbFront) {
    g.strokeStyle = OUT;
    capsule(g, thumb, ow);
    g.strokeStyle = grad;
    capsule(g, thumb, 0);
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 0.03;
    const dx = thumb.x1 - thumb.x0, dy = thumb.y1 - thumb.y0;
    const l = Math.hypot(dx, dy) || 1;
    const nx = dy / l, ny = -dx / l;
    g.beginPath();
    g.moveTo(thumb.x0 + dx * 0.35 + nx * 0.035, thumb.y0 + dy * 0.35 + ny * 0.035);
    g.lineTo(thumb.x0 + dx * 0.8 + nx * 0.035, thumb.y0 + dy * 0.8 + ny * 0.035);
    g.stroke();
  }

  // --- cuff ------------------------------------------------------------------------------------
  const cTop = 0.27, cBot = 0.6;
  const wTop = palmHalfW * 2 + 0.02, wBot = palmHalfW * 2 + 0.13;
  cuffPath(g, cTop, cBot, wTop, wBot, 0.08);
  g.lineWidth = ow * 2;
  g.strokeStyle = OUT;
  g.stroke();
  const cg = g.createLinearGradient(-0.35, cTop, 0.35, cBot);
  cg.addColorStop(0, hex(HAND.cuffLight));
  cg.addColorStop(0.6, hex(HAND.cuffColor));
  cg.addColorStop(1, hex(HAND.cuffShade));
  g.fillStyle = cg;
  g.fill();
  g.save();
  cuffPath(g, cTop, cBot, wTop, wBot, 0.08);
  g.clip();
  // rolled rim + stripe
  g.fillStyle = hex(HAND.cuffStripe);
  g.fillRect(-0.5, 0.425, 1, 0.065);
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.fillRect(-0.5, cTop, 1, 0.035);
  g.fillStyle = 'rgba(120,60,70,0.12)';
  g.fillRect(-0.5, cTop + 0.07, 1, 0.022);
  g.restore();
  // re-stroke the cuff top over the palm for a clean seam
  g.beginPath();
  g.moveTo(-wTop / 2 + 0.06, cTop);
  g.lineTo(wTop / 2 - 0.06, cTop);
  g.lineWidth = ow * 1.6;
  g.strokeStyle = OUT;
  g.stroke();
}
