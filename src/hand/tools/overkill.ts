/**
 * The Overkill Fist: a huge crimson-and-steel gauntlet with glowing knuckle studs and a flickering
 * aura. It punches like the boxing gloves (tap = a homing haymaker, swipe = an uppercut, hold = grab),
 * but EVERY hit that lands plays the full impact-frame sequence, escalating with the chain: more
 * frames, more spikes and flung bursts, a stronger beam, a longer hold, glowing screen cracks from the
 * third hit, and a big sound word right after each frame (see overkillImpact in impact-tuning.ts).
 * A short cooldown (OVERKILL_TIMING) keeps it to one super punch per half second; the cursor and the
 * belt icon show a sweep until it's ready.
 */
import type { GlovePose, PoseSprite } from '../glove';
import { HAND } from '../tuning';
import {
  OUTLINE, SpriteCache, clamp01, crease, ellipse, hex, iconFit, inkFill, linear, outlineW, rrect, shine,
  type Box, type SpriteRef,
} from './art';
import { GloveTool, type GloveStyle } from './glove-tool';
import { OVERKILL_TIMING, overkillImpact } from './impact-tuning';
import type { ToolDef } from './types';

const C = {
  red: 0xff5148,
  redLight: 0xff8a7a,
  redShade: 0xa8192e,
  steel: 0xf1eeff,
  steelMid: 0xc4bddf,
  steelShade: 0x8a80ad,
  bracer: 0x4b3f78,
  bracerLight: 0x6e61a3,
  bracerShade: 0x2a2148,
  gold: 0xffc93c,
  goldShade: 0xd18a1a,
  gem: 0x3df0ff,
  gemShade: 0x1690c4,
};

const BOX: Box = { x0: -0.62, y0: -0.78, x1: 0.62, y1: 0.86 };

/** The gauntlet as a fist seen from the back: knuckles up (-y), bracer down (+y), palm centre at the origin. */
export function drawGauntlet(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // --- bracer: a flared armoured cuff with gold fins
  const fin = (s: number) => {
    g.beginPath();
    g.moveTo(s * 0.3, 0.36);
    g.lineTo(s * 0.58, 0.2);
    g.lineTo(s * 0.46, 0.46);
    g.lineTo(s * 0.34, 0.6);
    g.closePath();
  };
  fin(-1); inkFill(g, linear(g, -0.6, 0.2, -0.3, 0.6, [[0, C.gold], [1, C.goldShade]]), ow);
  fin(1); inkFill(g, linear(g, 0.3, 0.2, 0.6, 0.6, [[0, C.gold], [1, C.goldShade]]), ow);
  const bracer = () => {
    g.beginPath();
    g.moveTo(-0.31, 0.2);
    g.lineTo(0.31, 0.2);
    g.lineTo(0.4, 0.8);
    g.quadraticCurveTo(0, 0.86, -0.4, 0.8);
    g.closePath();
  };
  bracer();
  inkFill(g, linear(g, -0.4, 0.2, 0.4, 0.8, [[0, C.bracerLight], [0.5, C.bracer], [1, C.bracerShade]]), ow);
  g.save();
  bracer();
  g.clip();
  // gold bands
  g.fillStyle = linear(g, 0, 0.27, 0, 0.35, [[0, C.gold], [1, C.goldShade]]);
  g.fillRect(-0.5, 0.27, 1, 0.08);
  g.fillStyle = linear(g, 0, 0.7, 0, 0.78, [[0, C.gold], [1, C.goldShade]]);
  g.fillRect(-0.5, 0.7, 1, 0.08);
  g.strokeStyle = OUTLINE;
  g.lineWidth = ow * 0.9;
  g.beginPath();
  g.moveTo(-0.5, 0.27); g.lineTo(0.5, 0.27); g.moveTo(-0.5, 0.35); g.lineTo(0.5, 0.35);
  g.moveTo(-0.5, 0.7); g.lineTo(0.5, 0.7); g.moveTo(-0.5, 0.78); g.lineTo(0.5, 0.78);
  g.stroke();
  g.restore();
  // the gem
  g.beginPath();
  g.moveTo(0, 0.42); g.lineTo(0.1, 0.525); g.lineTo(0, 0.63); g.lineTo(-0.1, 0.525); g.closePath();
  inkFill(g, linear(g, -0.1, 0.42, 0.1, 0.63, [[0, 0xffffff], [0.35, C.gem], [1, C.gemShade]]), ow * 0.8);
  shine(g, 0.025, 0.9, () => { g.moveTo(-0.03, 0.47); g.lineTo(-0.055, 0.51); });

  // --- back of the hand: crimson plate
  const back = () => {
    g.beginPath();
    g.moveTo(-0.37, -0.22);
    g.lineTo(0.39, -0.22);
    g.lineTo(0.37, 0.16);
    g.quadraticCurveTo(0.36, 0.3, 0.22, 0.3);
    g.lineTo(-0.22, 0.3);
    g.quadraticCurveTo(-0.36, 0.3, -0.36, 0.16);
    g.closePath();
  };
  back();
  inkFill(g, linear(g, -0.4, -0.25, 0.4, 0.3, [[0, C.redLight], [0.45, C.red], [1, C.redShade]]), ow);
  // a raised chevron ridge
  crease(g, C.redShade, ow * 0.9, 0.9, () => { g.moveTo(-0.22, 0.2); g.lineTo(0.01, -0.06); g.lineTo(0.24, 0.2); });
  shine(g, 0.035, 0.5, () => { g.moveTo(-0.2, 0.12); g.lineTo(-0.02, -0.08); });

  // --- knuckle plates (fingers curled: the top of the fist), each with a glowing stud
  const xs = [-0.37, -0.18, 0.01, 0.2, 0.39];
  for (let i = 0; i < 4; i++) {
    const x0 = xs[i] + 0.008, x1 = xs[i + 1] - 0.008;
    const top = i === 1 || i === 2 ? -0.66 : -0.6;
    rrect(g, x0, top, x1, -0.16, 0.08);
    inkFill(g, linear(g, x0, top, x1, -0.16, [[0, C.steel], [0.55, C.steelMid], [1, C.steelShade]]), ow);
    shine(g, 0.03, 0.75, () => { g.moveTo(x0 + 0.04, top + 0.09); g.lineTo(x0 + 0.04, top + 0.24); });
    const cx = (x0 + x1) / 2, cy = top + 0.1;
    ellipse(g, cx, cy, 0.045, 0.045);
    inkFill(g, hex(C.gem), ow * 0.6);
    ellipse(g, cx - 0.012, cy - 0.012, 0.014, 0.014);
    g.fillStyle = '#ffffff';
    g.fill();
  }
  // --- the thumb plate across the front
  ellipse(g, -0.38, -0.04, 0.14, 0.22, -0.2);
  inkFill(g, linear(g, -0.52, -0.25, -0.24, 0.18, [[0, C.redLight], [0.5, C.red], [1, C.redShade]]), ow);
  shine(g, 0.03, 0.55, () => { g.moveTo(-0.44, -0.16); g.quadraticCurveTo(-0.47, -0.06, -0.44, 0.04); });
}

class GauntletSprite implements PoseSprite {
  private readonly cache = new SpriteCache(4);
  private last: SpriteRef | null = null;
  render(_pose: GlovePose, unitPx: number) {
    this.last = this.cache.get('gauntlet', unitPx, BOX, (g, u) => drawGauntlet(g, u));
  }
  get ref(): SpriteRef {
    return this.last ?? this.cache.get('gauntlet', 64, BOX, (g, u) => drawGauntlet(g, u));
  }
}

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The aura: flame tongues licking up around the fist (bigger while it winds up). */
function drawAura(g: CanvasRenderingContext2D, x: number, y: number, unit: number, _dpr: number, time: number, charge: number) {
  const t = reducedMotion ? 0 : time;
  const R = unit * 0.5;
  const n = 9;
  g.save();
  g.translate(x, y);
  g.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    g.beginPath();
    for (let i = 0; i < n; i++) {
      // tongues cluster upward (flames rise)
      const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.5;
      const flick = 0.75 + 0.25 * Math.sin(t * 11 + i * 2.1) + 0.12 * Math.sin(t * 23 + i * 5.3);
      const up = 1 - Math.abs(i - (n - 1) / 2) / n;
      const len = unit * (0.22 + 0.38 * up) * flick * (1 + 0.7 * charge) * (pass ? 0.55 : 1);
      const base = R * (pass ? 0.75 : 0.85);
      const w = 0.2;
      const bx0 = Math.cos(a - w) * base, by0 = Math.sin(a - w) * base;
      const bx1 = Math.cos(a + w) * base, by1 = Math.sin(a + w) * base;
      const sway = Math.sin(t * 7 + i) * 0.15;
      const tx = Math.cos(a + sway) * (base + len), ty = Math.sin(a + sway) * (base + len) - len * 0.25;
      g.moveTo(bx0, by0);
      g.quadraticCurveTo(Math.cos(a - w * 0.3) * (base + len * 0.6), Math.sin(a - w * 0.3) * (base + len * 0.6), tx, ty);
      g.quadraticCurveTo(Math.cos(a + w * 0.3) * (base + len * 0.6), Math.sin(a + w * 0.3) * (base + len * 0.6), bx1, by1);
      g.closePath();
    }
    if (pass === 0) {
      g.lineWidth = Math.max(2, unit * 0.04);
      g.strokeStyle = OUTLINE;
      g.stroke();
      g.fillStyle = '#ff6a2a';
    } else {
      g.fillStyle = '#ffe14d';
    }
    g.fill();
  }
  g.restore();
}

export const OVERKILL = {
  size: 1.3,
  punchStrength: 0.84,
  comboStep: 0.03,
  comboMax: 0.14,
};

export const OVERKILL_STYLE: GloveStyle = {
  id: 'overkill',
  size: OVERKILL.size,
  pair: false,
  windup: 0.12,
  strike: 0.06,
  recoil: 0.16,
  ret: 0.2,
  cock: 0.26,
  reach: 0.34,
  punchStrength: (combo) => OVERKILL.punchStrength + Math.min(OVERKILL.comboMax, combo * OVERKILL.comboStep),
  juice: 1.3,
  swipeKind: 'punch',
  swipeThreshold: HAND.slapThresholdSpeed + 0.3,
  swipeStrength: (speed) => 0.62 + 0.33 * clamp01((speed - 1.5) / 8),
  swipeFist: true,
  makeSprite: () => new GauntletSprite(),
  impact: (_s, chain) => overkillImpact(chain),
  // the freeze itself takes a while: keep the chain going across it (and well past the cooldown)
  chainWindow: OVERKILL_TIMING.chainWindow,
  // one super punch every half second: a press before it's ready does nothing
  cooldown: OVERKILL_TIMING.cooldown,
  drawBehind: drawAura,
};

export const overkillTool: ToolDef = {
  info: {
    id: 'overkill',
    group: 'over',
    name: 'Overkill Fist',
    blurb: 'Every. Single. Hit. Is the season finale.',
    howTo: {
      mouse: 'Click for a dramatic haymaker · drag across for an uppercut · keep hitting to escalate · hold to grab',
      touch: 'Tap for a dramatic haymaker · swipe across for an uppercut · keep hitting to escalate · hold to grab',
    },
  },
  create: (host) => new GloveTool(host, OVERKILL_STYLE),
  drawIcon(g, size) {
    iconFit(g, size, BOX, 0.18, (gg, u) => drawGauntlet(gg, u));
  },
};
