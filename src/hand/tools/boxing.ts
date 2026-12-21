/** Big red boxing gloves: slow, heavy haymakers (alternating left / right), hooks on swipe. */
import type { GlovePose, PoseSprite } from '../glove';
import { HAND } from '../tuning';
import {
  OUTLINE, SpriteCache, clamp01, crease, ellipse, hex, iconFit, inkFill, linear, mixHex, outlineW, shine,
  type Box, type SpriteRef,
} from './art';
import { GloveTool, type GloveStyle } from './glove-tool';
import { IMPACT } from './impact-tuning';
import type { ToolDef } from './types';

const C = {
  light: 0xff8f7f,
  base: 0xff4d4d,
  shade: 0xcf2c3b,
  crease: 0x96202f,
  cuff: 0xe23b3f,
  cuffShade: 0xb72636,
  band: 0xfff6ea,
  bandShade: 0xeadccb,
  lace: 0xb72636,
};
/** The off glove is a touch darker. */
const BACK_TINT = 0x6d2440;

const BOX: Box = { x0: -0.56, y0: -0.7, x1: 0.46, y1: 0.72 };

/** The mitt in glove space: palm centre at the origin, fingers up (-y), cuff down (+y). */
export function drawMitt(g: CanvasRenderingContext2D, unitPx: number, tone = 0) {
  const ow = outlineW(unitPx);
  const c = (n: number) => (tone > 0 ? mixHex(n, BACK_TINT, 0.25 * tone) : n);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const body = () => {
    g.beginPath();
    g.moveTo(-0.33, 0.12);
    g.lineTo(-0.35, -0.18);
    g.bezierCurveTo(-0.37, -0.66, 0.38, -0.7, 0.37, -0.2);
    g.lineTo(0.34, 0.18);
    g.quadraticCurveTo(0.33, 0.31, 0.2, 0.31);
    g.lineTo(-0.2, 0.31);
    g.quadraticCurveTo(-0.32, 0.3, -0.33, 0.12);
    g.closePath();
  };
  const cuff = () => {
    g.beginPath();
    g.moveTo(-0.27, 0.24);
    g.lineTo(0.28, 0.24);
    g.lineTo(0.31, 0.6);
    g.quadraticCurveTo(0.31, 0.68, 0.23, 0.68);
    g.lineTo(-0.23, 0.68);
    g.quadraticCurveTo(-0.31, 0.68, -0.31, 0.6);
    g.closePath();
  };
  const thumb = () => ellipse(g, -0.37, -0.01, 0.13, 0.21, -0.22);

  // cuff (behind the mitt)
  cuff();
  inkFill(g, linear(g, -0.3, 0.24, 0.3, 0.68, [[0, c(C.base)], [0.6, c(C.cuff)], [1, c(C.cuffShade)]]), ow);
  g.save();
  cuff();
  g.clip();
  g.fillStyle = linear(g, 0, 0.37, 0, 0.53, [[0, c(C.band)], [1, c(C.bandShade)]]);
  g.fillRect(-0.4, 0.37, 0.8, 0.16);
  g.strokeStyle = OUTLINE;
  g.lineWidth = ow * 0.9;
  g.beginPath();
  g.moveTo(-0.4, 0.37); g.lineTo(0.4, 0.37);
  g.moveTo(-0.4, 0.53); g.lineTo(0.4, 0.53);
  g.stroke();
  // laces
  g.strokeStyle = hex(c(C.lace));
  g.lineWidth = 0.028;
  for (let k = -1; k <= 1; k++) {
    const x = k * 0.13;
    g.beginPath();
    g.moveTo(x - 0.04, 0.4); g.lineTo(x + 0.04, 0.5);
    g.moveTo(x + 0.04, 0.4); g.lineTo(x - 0.04, 0.5);
    g.stroke();
  }
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fillRect(-0.4, 0.6, 0.8, 0.03);
  g.restore();

  // mitt body
  const grad = linear(g, -0.42, -0.62, 0.4, 0.34, [[0, c(C.light)], [0.42, c(C.base)], [1, c(C.shade)]]);
  body();
  inkFill(g, grad, ow);
  // the knuckle roll seam across the front
  crease(g, c(C.crease), ow * 0.9, 0.85, () => {
    g.moveTo(-0.24, -0.04);
    g.quadraticCurveTo(0.04, -0.24, 0.35, -0.09);
  });
  shine(g, 0.03, 0.35, () => {
    g.moveTo(-0.2, 0.0);
    g.quadraticCurveTo(0.04, -0.16, 0.3, -0.04);
  });
  // stitching down the back
  g.save();
  g.setLineDash([0.035, 0.035]);
  crease(g, c(C.crease), ow * 0.6, 0.55, () => {
    g.moveTo(0.06, 0.02);
    g.quadraticCurveTo(0.12, 0.14, 0.1, 0.26);
  });
  g.restore();
  // glossy leather highlights
  shine(g, 0.075, 0.55, () => g.arc(-0.02, -0.2, 0.27, Math.PI * 1.08, Math.PI * 1.45));
  shine(g, 0.045, 0.8, () => { g.moveTo(0.14, -0.47); g.lineTo(0.2, -0.45); });

  // thumb on top
  thumb();
  inkFill(g, linear(g, -0.5, -0.2, -0.25, 0.2, [[0, c(C.light)], [0.5, c(C.base)], [1, c(C.shade)]]), ow);
  shine(g, 0.035, 0.5, () => { g.moveTo(-0.43, -0.12); g.quadraticCurveTo(-0.45, -0.02, -0.42, 0.06); });
}

class MittSprite implements PoseSprite {
  private readonly cache = new SpriteCache(4);
  private last: SpriteRef | null = null;
  private readonly tone: number;
  constructor(tone: number) { this.tone = tone; }
  render(_pose: GlovePose, unitPx: number) {
    this.last = this.cache.get('mitt', unitPx, BOX, (g, u) => drawMitt(g, u, this.tone));
  }
  get ref(): SpriteRef {
    return this.last ?? this.cache.get('mitt', 64, BOX, (g, u) => drawMitt(g, u, this.tone));
  }
}

export const BOXING = {
  size: 1.14,
  punchStrength: 0.7,
  comboStep: 0.03,
  comboMax: 0.1,
};

export const BOXING_STYLE: GloveStyle = {
  id: 'boxing',
  size: BOXING.size,
  pair: true,
  windup: 0.1,
  strike: 0.07,
  recoil: 0.15,
  ret: 0.17,
  cock: 0.2,
  reach: 0.3,
  punchStrength: (combo) => BOXING.punchStrength + Math.min(BOXING.comboMax, combo * BOXING.comboStep),
  juice: 1.25,
  swipeKind: 'punch',
  swipeThreshold: HAND.slapThresholdSpeed + 0.2,
  swipeStrength: (speed) => 0.3 + 0.6 * clamp01((speed - 1.5) / 9),
  swipeFist: true,
  makeSprite: () => new MittSprite(0),
  makeBackSprite: () => new MittSprite(1),
  impact: IMPACT.boxing,
  chainWindow: 0.8,
};

export const boxingTool: ToolDef = {
  info: {
    id: 'boxing',
    name: 'Boxing gloves',
    blurb: 'Big, bouncy haymakers',
    howTo: {
      mouse: 'Click for a haymaker (left, right, left…) · drag across for a hook · hold to grab',
      touch: 'Tap for a haymaker (left, right, left…) · swipe across for a hook · hold to grab',
    },
  },
  create: (host) => new GloveTool(host, BOXING_STYLE),
  drawIcon(g, size) {
    iconFit(g, size, { x0: -0.95, y0: -0.72, x1: 0.5, y1: 0.78 }, 0.12, (gg, u) => {
      gg.save();
      gg.translate(-0.42, 0.08);
      gg.rotate(-0.28);
      gg.scale(-0.9, 0.9);
      drawMitt(gg, u * 0.9, 1);
      gg.restore();
      gg.save();
      gg.rotate(0.16);
      drawMitt(gg, u, 0);
      gg.restore();
    });
  },
};
