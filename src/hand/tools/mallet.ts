/** A giant cartoon rubber mallet: overhead slam (squash it flat), sideways whacks. */
import { clamp01, crease, ellipse, iconFit, inkCapsule, inkFill, linear, outlineW, rrect, shine, type Box } from './art';
import { StrikeTool, type StrikeSpec } from './strike';
import type { ToolDef } from './types';
import { IMPACT } from './impact-tuning';

const L = 1.5;
const HX = 0.6;
const HH = 0.38;

const C = {
  head: 0xff8a3d,
  headLight: 0xffbd7f,
  headShade: 0xe25f2b,
  cap: 0xd9532c,
  capLight: 0xf0703a,
  band: 0xfff0d2,
  bandShade: 0xf2d9b0,
  crease: 0xa73a1f,
  wood: 0xd9a066,
  woodLight: 0xf3cb92,
  woodShade: 0xa8703f,
  grain: 0x8f5a2f,
};

const BOX: Box = { x0: -0.92, y0: -L - HH * 1.25 - 0.06, x1: 0.92, y1: 0.42 };
const ICON_BOX: Box = { x0: -HX - 0.06, y0: -L - HH - 0.06, x1: HX + 0.06, y1: 0.4 };

/** Mallet art: grip at the origin, handle up, head centre (0, -L); `sq` squashes the head along its axis. */
export function drawMallet(g: CanvasRenderingContext2D, unitPx: number, sq = 1) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // handle + knob
  const wood = linear(g, -0.07, 0, 0.07, 0, [[0, C.woodLight], [0.45, C.wood], [1, C.woodShade]]);
  inkCapsule(g, 0, 0.22, 0, -L + HH * 0.5, 0.075, wood, ow);
  crease(g, C.grain, 0.012, 0.5, () => {
    g.moveTo(0.02, -0.2); g.lineTo(0.022, -0.55);
    g.moveTo(-0.01, -0.75); g.lineTo(-0.012, -1.05);
  });
  shine(g, 0.02, 0.55, () => { g.moveTo(-0.03, -0.3); g.lineTo(-0.03, -L + HH + 0.12); });
  ellipse(g, 0, 0.27, 0.105, 0.09);
  inkFill(g, linear(g, -0.1, 0.18, 0.1, 0.36, [[0, C.woodLight], [0.5, C.wood], [1, C.woodShade]]), ow);
  shine(g, 0.022, 0.6, () => g.arc(0, 0.27, 0.06, Math.PI * 1.1, Math.PI * 1.5));
  // collar where the handle enters the head
  rrect(g, -0.11, -L + HH - 0.02, 0.11, -L + HH + 0.07, 0.03);
  inkFill(g, linear(g, -0.11, 0, 0.11, 0, [[0, C.capLight], [1, C.cap]]), ow * 0.8);

  // head (squashed about its centre along its axis)
  g.save();
  g.translate(0, -L);
  g.scale(sq, 1 / Math.sqrt(sq));
  const head = () => rrect(g, -HX, -HH, HX, HH, 0.17);
  head();
  inkFill(g, linear(g, 0, -HH, 0, HH, [[0, C.headLight], [0.38, C.head], [1, C.headShade]]), ow / Math.sqrt(sq));
  g.save();
  head();
  g.clip();
  // rubber end caps
  const capGrad = linear(g, 0, -HH, 0, HH, [[0, C.capLight], [1, C.cap]]);
  g.fillStyle = capGrad;
  g.fillRect(-HX - 0.1, -HH - 0.1, 0.22, HH * 2 + 0.2);
  g.fillRect(HX - 0.12, -HH - 0.1, 0.22, HH * 2 + 0.2);
  // cream bands
  g.fillStyle = linear(g, 0, -HH, 0, HH, [[0, C.band], [1, C.bandShade]]);
  g.fillRect(-HX + 0.2, -HH - 0.1, 0.09, HH * 2 + 0.2);
  g.fillRect(HX - 0.29, -HH - 0.1, 0.09, HH * 2 + 0.2);
  g.restore();
  crease(g, C.crease, ow * 0.9, 0.9, () => {
    for (const x of [-HX + 0.12, -HX + 0.2, -HX + 0.29, HX - 0.12, HX - 0.2, HX - 0.29]) {
      g.moveTo(x, -HH + 0.03); g.lineTo(x, HH - 0.03);
    }
  });
  // glossy highlights
  shine(g, 0.055, 0.6, () => { g.moveTo(-HX + 0.34, -HH + 0.09); g.lineTo(HX - 0.36, -HH + 0.09); });
  shine(g, 0.04, 0.75, () => { g.moveTo(-HX + 0.06, -HH + 0.12); g.lineTo(-HX + 0.06, -HH + 0.2); });
  shine(g, 0.04, 0.75, () => { g.moveTo(HX - 0.06, -HH + 0.12); g.lineTo(HX - 0.06, -HH + 0.2); });
  g.restore();
}

export const MALLET: StrikeSpec = {
  id: 'mallet',
  L,
  face: HX,
  box: BOX,
  rotIdle: -1.15,
  rotWindup: 0.5,
  rotStrike: -Math.PI / 2,
  windup: 0.2,
  strike: 0.085,
  recoil: 0.16,
  ret: 0.2,
  bounce: 0.38,
  slamStrength: 0.8,
  slamDir: [-0.12, -1],
  slamJuice: { shake: 0.45, hitStop: 1, burstIfIgnored: true, impact: (r) => IMPACT.malletSlam(r.strength) },
  swipeThreshold: 1.4,
  swipeStrength: (speed) => 0.3 + 0.55 * clamp01((speed - 1.5) / 9),
  swipeLift: 0.3,
  swipeJuice: { shake: 0.55, hitStop: 1, burstIfIgnored: true, impact: (r) => IMPACT.malletSwipe(r.strength) },
  squash: true,
  vibrate: false,
  draw: drawMallet,
};

export const malletTool: ToolDef = {
  info: {
    id: 'mallet',
    name: 'Mallet',
    blurb: 'A giant rubber mallet. Squash it flat!',
    howTo: {
      mouse: 'Click to wind up and SLAM down · drag across for a sideways whack · hold to grab',
      touch: 'Tap to wind up and SLAM down · swipe across for a sideways whack · hold to grab',
    },
  },
  create: (host) => new StrikeTool(host, MALLET),
  drawIcon(g, size) {
    iconFit(g, size, ICON_BOX, 0.72, (gg, u) => drawMallet(gg, u, 1));
  },
};
