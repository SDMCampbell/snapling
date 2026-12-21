/** The bare cartoon glove: jab on tap, slap on swipe, grab & throw on hold. */
import { GloveSprite, POSES, drawGlove } from '../glove';
import { HAND, punchStrength, slapStrength } from '../tuning';
import { iconFit } from './art';
import { GloveTool, type GloveStyle } from './glove-tool';
import { IMPACT } from './impact-tuning';
import type { ToolDef } from './types';

export const HAND_STYLE: GloveStyle = {
  id: 'hand',
  size: 1,
  pair: false,
  windup: HAND.punchWindup,
  strike: HAND.punchStrike,
  recoil: HAND.punchRecoil,
  ret: HAND.punchReturn,
  cock: HAND.punchCock,
  reach: HAND.knuckleReach,
  punchStrength,
  juice: 1,
  swipeKind: 'slap',
  swipeThreshold: HAND.slapThresholdSpeed,
  swipeStrength: slapStrength,
  swipeFist: false,
  makeSprite: () => new GloveSprite(),
  impact: IMPACT.hand,
};

export const handTool: ToolDef = {
  info: {
    id: 'hand',
    name: 'Bare hand',
    blurb: 'Jabs, slaps and a good old throw',
    howTo: {
      mouse: 'Click to jab · drag across to slap · hold on it to grab, fling to throw',
      touch: 'Tap to jab · swipe across to slap · hold on it to grab, flick to throw',
    },
  },
  create: (host) => new GloveTool(host, HAND_STYLE),
  drawIcon(g, size) {
    iconFit(g, size, { x0: -0.5, y0: -0.6, x1: 0.42, y1: 0.66 }, 0.22, (gg, u) => drawGlove(gg, POSES.open, u));
  },
};
