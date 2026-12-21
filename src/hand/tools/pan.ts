/** A frying pan: BONK on click (flat face, rings like a bell), pan slaps on swipe. */
import { clamp01, crease, ellipse, iconFit, inkCapsule, inkFill, linear, outlineW, shine, type Box } from './art';
import { StrikeTool, type StrikeSpec } from './strike';
import type { ToolDef } from './types';
import { IMPACT } from './impact-tuning';

const L = 1.5;
const R = 0.5;

const C = {
  rim: 0x8a93a6,
  rimLight: 0xc9d0dd,
  rimShade: 0x5b6375,
  inside: 0x434a5b,
  insideDark: 0x2f3442,
  neck: 0x737c8f,
  wood: 0xc98b52,
  woodLight: 0xe8b47a,
  woodShade: 0x9a6334,
};

const BOX: Box = { x0: -R - 0.08, y0: -L - R - 0.08, x1: R + 0.08, y1: 0.4 };

/** Pan art: grip at the origin, handle up, pan centre (0, -L). */
export function drawPan(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // metal neck, then the wooden handle with a hanging hole
  inkCapsule(g, 0, -L + R * 0.7, 0, -L + R + 0.34, 0.052, linear(g, -0.05, 0, 0.05, 0, [[0, C.rimLight], [1, C.neck]]), ow);
  const wood = linear(g, -0.08, 0, 0.08, 0, [[0, C.woodLight], [0.45, C.wood], [1, C.woodShade]]);
  inkCapsule(g, 0, 0.24, 0, -L + R + 0.3, 0.078, wood, ow);
  ellipse(g, 0, 0.17, 0.032, 0.045);
  g.fillStyle = '#4a2c3a';
  g.fill();
  shine(g, 0.022, 0.55, () => { g.moveTo(-0.035, 0.02); g.lineTo(-0.035, -L + R + 0.38); });
  // ferrule
  inkCapsule(g, 0, -L + R + 0.3, 0, -L + R + 0.36, 0.085, linear(g, -0.08, 0, 0.08, 0, [[0, C.rimLight], [1, C.rimShade]]), ow * 0.8);

  // the pan
  ellipse(g, 0, -L, R, R);
  inkFill(g, linear(g, -R, -L - R, R, -L + R, [[0, C.rimLight], [0.45, C.rim], [1, C.rimShade]]), ow);
  ellipse(g, 0.015, -L + 0.015, R * 0.8, R * 0.8);
  const gr = g.createRadialGradient(-0.12, -L - 0.14, 0.02, 0, -L, R * 0.8);
  gr.addColorStop(0, '#5a6274');
  gr.addColorStop(0.6, `#${C.inside.toString(16)}`);
  gr.addColorStop(1, `#${C.insideDark.toString(16)}`);
  g.fillStyle = gr;
  g.fill();
  crease(g, 0x2a2533, ow * 0.9, 0.8, () => g.arc(0.015, -L + 0.015, R * 0.8, 0, Math.PI * 2));
  // brushed rings
  g.save();
  g.strokeStyle = 'rgba(255,255,255,0.07)';
  g.lineWidth = 0.02;
  for (const k of [0.6, 0.42, 0.24]) {
    g.beginPath();
    g.arc(0.015, -L + 0.015, R * k, 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
  // highlights: the rim, a glint on the cooking surface
  shine(g, 0.055, 0.75, () => g.arc(0, -L, R * 0.9, Math.PI * 1.05, Math.PI * 1.42));
  shine(g, 0.035, 0.3, () => g.arc(0.015, -L + 0.015, R * 0.62, Math.PI * 0.08, Math.PI * 0.36));
  shine(g, 0.04, 0.9, () => { g.moveTo(-R * 0.5, -L - R * 0.56); g.lineTo(-R * 0.46, -L - R * 0.6); });
  // rivet
  ellipse(g, 0, -L + R * 0.88, 0.04, 0.04);
  inkFill(g, linear(g, -0.04, 0, 0.04, 0, [[0, C.rimLight], [1, C.rimShade]]), ow * 0.6);
}

export const PAN: StrikeSpec = {
  id: 'pan',
  L,
  face: R,
  box: BOX,
  rotIdle: -1.1,
  rotWindup: 0.3,
  rotStrike: -Math.PI / 2 + 0.08,
  windup: 0.12,
  strike: 0.065,
  recoil: 0.13,
  ret: 0.16,
  bounce: 0.26,
  slamStrength: 0.55,
  slamDir: [-0.25, -1],
  slamJuice: { shake: 0.4, hitStop: 1, burstIfIgnored: true, impact: (r) => IMPACT.panSlam(r.strength) },
  swipeThreshold: 1.4,
  swipeStrength: (speed) => 0.25 + 0.45 * clamp01((speed - 1.5) / 9),
  swipeLift: 0.3,
  swipeJuice: { shake: 0.5, hitStop: 1, burstIfIgnored: true, impact: (r) => IMPACT.panSwipe(r.strength) },
  squash: false,
  vibrate: true,
  draw: (g, u) => drawPan(g, u),
};

export const panTool: ToolDef = {
  info: {
    id: 'pan',
    name: 'Frying pan',
    blurb: 'BONK. Classic.',
    howTo: {
      mouse: 'Click to BONK it on the head · drag across for a pan slap · hold to grab',
      touch: 'Tap to BONK it on the head · swipe across for a pan slap · hold to grab',
    },
  },
  create: (host) => new StrikeTool(host, PAN),
  drawIcon(g, size) {
    iconFit(g, size, BOX, 0.72, (gg, u) => drawPan(gg, u));
  },
};
