/**
 * Every feel/tuning knob of the living 2D creature lives here.
 * Units: meters, seconds, kg. Compliance is Jolt's (inverse stiffness, m/N); larger = softer.
 */
import type { Archetype } from '../core/contracts';

export interface BodyTuning {
  /** Total mass of the creature (kg). */
  mass: number;
  /** Jolt edge compliance per kind. */
  structuralCompliance: number;
  shearCompliance: number;
  bendCompliance: number;
  /** Per-cell area preservation (fraction of the area error corrected per step, 0..1). */
  areaStiffness: number;
  /** Shape-matching pull toward the (animated) rest shape, 1/s^2. The "muscle tone". */
  shapeStiffness: number;
  /** Damping of motion relative to the rigid frame, 1/s. Kills jitter, keeps jiggle readable. */
  shapeDamping: number;
  /** Upright recovery stiffness multiplier. */
  uprightGain: number;
  /** How the creature moves around. */
  gait: 'hop' | 'waddle';
}

const BASE: BodyTuning = {
  mass: 3,
  structuralCompliance: 2.5e-4,
  shearCompliance: 5e-4,
  bendCompliance: 1.5e-3,
  areaStiffness: 0.35,
  shapeStiffness: 55,
  shapeDamping: 2.4,
  uprightGain: 1,
  gait: 'hop',
};

export function bodyTuning(arch: Archetype): BodyTuning {
  switch (arch) {
    case 'biped': return { ...BASE, structuralCompliance: 1.8e-4, shapeStiffness: 68, uprightGain: 1.3, gait: 'waddle' };
    case 'quadruped': return { ...BASE, structuralCompliance: 2e-4, shapeStiffness: 62, gait: 'waddle' };
    case 'object': return { ...BASE, structuralCompliance: 1e-4, shearCompliance: 2e-4, bendCompliance: 1e-3, shapeStiffness: 90, shapeDamping: 3 };
    default: return { ...BASE };
  }
}

export const SIM = {
  /** Jolt soft-body solver iterations per step. */
  iterations: 10,
  linearDamping: 0.15,
  friction: 0.9,
  restitution: 0,
  /** Collision radius of each lattice vertex (m). */
  vertexRadius: 0.006,
  /** Jolt per-vertex max speed (m/s). */
  maxLinearVelocity: 30,
  /** Our own per-vertex speed clamp (m/s), and relative-to-frame clamp. */
  maxSpeed: 16,
  maxRelSpeed: 7,
  /** ...and at most this many lattice cells per second relative to the rigid motion (no folding). */
  maxRelCellsPerSecond: 40,
  /** Lattice vertex budget (mobile). Coarser cells fold less and converge faster. */
  maxVertices: 140,
} as const;

/** Look of the pixel creature. */
export const LOOK = {
  /** Outline color (sRGB) and width (pixels). */
  outline: 0x2b1e33,
  outlineWidth: 0.6,
  /** Baked shading: top-to-bottom light and edge bevel strengths. */
  topLight: 0.14,
  bevel: 0.13,
  /** Floor shadow opacity. */
  shadow: 0.22,
  /**
   * Bruise palette (sRGB), per age [fresh, aging, old] x tier [light, mid, dark], and the bruise
   * amounts (0..1) where each tier starts. Tinting is quantised per pixel (crisp pixel art).
   */
  bruisePalette: [
    [0xe0525e, 0xb3263f, 0x7a1436],
    [0xc2508a, 0x8e2c6e, 0x5a1650],
    [0x8a63a8, 0x5e3a86, 0x34204f],
  ],
  bruiseTiers: [0.14, 0.4, 0.72],
  /** Angry flush color (sRGB). */
  flush: 0xd8231a,
  /** Tool looks (sRGB): wet glint, rag welt [hot, fading], soot tiers [light, mid, dark], ember,
   *  crawling spark pixels, the taser's x-ray flash. */
  wetGlint: 0xe6f7ff,
  welt: [0xff3b5c, 0xe0525e],
  soot: [0x4a3f44, 0x33292d, 0x1c1719],
  ember: 0xff8a2a,
  spark: 0xfff27a,
  xray: 0xc8f4ff,
} as const;

export const MOTION = {
  /** Hop: crouch time, launch speeds. */
  crouchTime: 0.17,
  hopUp: 2.4,
  hopForward: 1.2,
  bigHopUp: 3.7,
  /** Squash spring (target squash scalar, 1 = rest; area-preserving: x scales by 1/s). */
  squashK: 260,
  squashD: 14,
  crouchSquash: 0.72,
  airStretch: 1.12,
  landKick: -3.4,
  /** After an own hop lands: time with feet gripping + upright control, and braking (1/s). */
  landTime: 0.3,
  landBrake: 9,
  /** Landing from a fall / throw: rebound speed as a fraction of the impact speed (min), over this window. */
  bounce: 0.22,
  /** Room guard: a vertex may overshoot a wall plane by at most this much in one step (m). */
  wallGuard: 0.012,
  absorbMinBounce: 0.35,
  absorbTime: 0.35,
  /** Breathing. */
  breathPeriod: 3.2,
  breathAmp: 0.025,
  /** Leaning into motion / toward what it looks at (rad). */
  lean: 0.12,
  /** Waddle: rocking frequency (Hz), rock angle (rad), walking speed (m/s). */
  waddleFreq: 2.6,
  waddleRoll: 0.16,
  waddleSpeed: 0.6,
  /** Upright recovery: max lead angle (rad) of the goal toward upright, effort wobble. */
  uprightLead: 0.55,
  effortWobble: 0.12,
  /** Grab spring (1/s) and velocity mix per step. */
  grabK: 14,
  grabMix: 0.45,
  /** Grab patch radius as a fraction of the body's half-size (gaussian falloff). */
  grabRadius: 0.75,
  /** Attitude lead (rad) toward upright while dangling. */
  grabAttitudeLead: 0.15,
  grabMaxSpeed: 14,
  releaseCarry: 0.75,
  maxReleaseSpeed: 14,
  /** Poke. */
  pokeSpeed: 2.6,
  pokeRadius: 0.22,
  /** Folded cells: if any quad's area stays below this fraction of rest (flipped), snap back to shape. */
  foldArea: 0.02,
  foldTime: 0.1,
  /** Pop (snap back to the rest shape): duration and blend per step. */
  popTime: 0.3,
  popRate: 0.3,
  /** Seconds lying tilted and still before the watchdog pops it upright. */
  stuckPopAfter: 2.2,
  /** Rolling resistance on the floor (1/s). */
  rollDamping: 6,
  /** Body spin cap (rad/s) and in-air spin damping (1/s). */
  maxSpin: 10,
  airSpinDamping: 0.6,
} as const;

export const BRAIN = {
  sleepAfter: 30,
  curiousRadius: 1.8,
  approachDistance: 0.55,
  dizzySpeed: 5.5,
  dizzySpin: 9,
  dizzyTime: 4.5,
  happyTime: 4,
  scaredShake: 9,
  scaredLinger: 2,
  wanderRadius: 1.8,
} as const;

/** Hits: how a punch / slap / smash moves the jelly (velocities in m/s at strength 1). */
export const HIT = {
  /** Whole-body shove (big punches knock it across the room). */
  global: 2.6,
  /** Extra local dent velocity at the contact point (gaussian falloff). */
  local: 3.6,
  /** Upward pop per hit so a flurry juggles it. */
  lift: 1.9,
  /** Minimum upward component of a punch direction (2D rule: punches juggle). */
  minLift: 0.15,
  /** Local falloff radius as a fraction of the body's half size. */
  radius: 0.6,
  /** Squash kick (squash spring velocity) per unit strength. */
  squashKick: -5,
  /** Smash detection: collision-only COM velocity change (m/s) to count as a slam, and full-strength speed. */
  smashMinSpeed: 4.6,
  smashFullSpeed: 12,
  smashCooldown: 0.25,
  /** No smashes for this long after spawn / placeAt / heal (being dropped in never hurts). */
  smashGrace: 1.5,
} as const;

/** Damage model. damage runs 0 (fresh) .. 1 (KO). */
export const DAMAGE = {
  /**
   * Damage per hit at strength 1. Hand hits scale as per * (handFloor + (1 - handFloor) * strength):
   * a plain click (strength ~0.45) is ~43 to KO, hard punches (0.85-1) ~25-28; knock-on smashes add up.
   */
  punch: 0.04,
  slap: 0.03,
  handFloor: 0.25,
  smash: 0.055,
  /** Hits weaker than this deal no damage (but still react). */
  minStrength: 0.06,
  /** Knocked-off pixels: thresholds, count range, search radius (pixels), global / per-cell limits. */
  knockStrength: 0.65,
  knockDamage: 0.25,
  knockMin: 2,
  knockMax: 6,
  knockRadius: 3.5,
  maxRemovedFrac: 0.12,
  cellKeepFrac: 0.4,
  /** Never knock off pixels this close (pixels) to an eye anchor, beyond the eye radius. */
  eyeGuard: 1.5,
  /** Bruises (per pixel, 0..1): radius range (pixels), amount per strength-1 hit, fade. */
  bruiseRadiusMin: 2.2,
  bruiseRadiusMax: 4.5,
  bruiseAmount: 1.4,
  /** Fraction of a pixel's peak bruise that never fades (until heal). */
  bruiseFloor: 0.6,
  bruiseFade: 0.025,
  /** Seconds for a fresh red bruise to age to purple. */
  bruiseAge: 14,
  /** Dents (visual lattice offsets, body-local): min strength, depth per strength-1 hit and cap, in cells. */
  dentStrength: 0.4,
  dentDepth: 0.16,
  dentMax: 0.4,
  dentRadius: 1.25,
  /** Debris: lifetime (s), fade-out (s), max alive, launch speed (m/s). */
  debrisLife: 7,
  debrisFade: 1,
  debrisMax: 60,
  debrisSpeed: 3.4,
  /** Muscle tone while knocked out (limp). */
  koTone: 0.16,
} as const;

export const MOODS = {
  /** 'hurt' after a hit (s, scaled up by strength). */
  hurtTime: 0.55,
  /** Hits within angryWindow seconds that make it angry, and how long anger lasts after the last hit. */
  angryHits: 4,
  angryWindow: 3,
  angryTime: 5,
  /** No 'happy' for this long after being hit, nor ever above this damage (until healed). */
  sulkTime: 20,
  sulkDamage: 0.3,
  /** Angry puff (visual inflation) and red flush. */
  angryPuff: 0.07,
  angryFlush: 0.6,
  /** 'shocked' lasts this long after the last taser tick. */
  shockedLinger: 0.35,
} as const;

/**
 * Fighting back: while angry, the creature sometimes winds up (crouch, red flush, a "!" over its
 * head) and then lunges at the glass. A hit during the wind-up is a COUNTER: bonus damage and a
 * dizzy spell.
 */
export const FIGHT = {
  /** Wind-up length (s): the window for a counter (long enough to switch from a punch to a slap or a tool). */
  windup: 1.3,
  /** First wind-up no sooner than this after getting angry, then a cooldown between wind-ups (s). */
  firstDelay: 1.2,
  cooldownMin: 4.5,
  cooldownMax: 7,
  /** Counter hit: damage multiplier and dizzy time. */
  counterDamage: 2.5,
  counterDizzy: 1.8,
  /** Lunge hop (multipliers on MOTION.hopUp / hopForward). */
  lungeUp: 1.35,
  lungeForward: 1.2,
  /** No wind-ups once this beaten up (it's too wobbly to fight). */
  maxDamage: 0.85,
  /** Once a wind-up is this overdue (s), it squares up even mid-air (a masher keeps it airborne). */
  overdue: 0.8,
  /** Its guard is up during the wind-up: a plain punch bounces off (knockback fraction, no damage). */
  blockKnock: 0.12,
} as const;

/**
 * The toolbox: how each tool's hits hurt and how the creature reacts. Damage numbers are per hit at
 * strength 1 (scaled like hand hits: per * (floor + (1 - floor) * strength)), except the taser,
 * which is per second of contact (ticks are integrated over the time since the previous tick).
 * Budget targets: mallet ~12 solid hits to KO, taser ~15 s dry / ~6 s wet, feather never.
 */
export const TOOLS = {
  /**
   * Boxing gloves: every punch lands at strength 0.7 (a bare tap is about 0.5) and knocks it twice as far. The
   * multiplier trims that so a glove flurry (K.O. in about 7 s at five taps a second) sits with the bat and the
   * mallet, not ahead of every 'way too much' tool (it was 1.15: K.O. in 5.9 s, the fastest thing in the toolbox).
   */
  boxingDamage: 0.95,
  boxingKnock: 2,
  /** Overkill Fist: punches hit harder still and send it flying (the impact frames are the real show). */
  overkillDamage: 1.3,
  overkillKnock: 2.4,
  /** Slingshot balls: a punch from afar, a good deal harder than a bare-hand punch (an aimed shot should pay: K.O. about 16 s), a modest knock. */
  slingDamage: 1.8,
  slingKnock: 1.3,
  /** Whacks. */
  malletDamage: 0.085,
  /** Sky Anvil: a landing anvil squashes like the mallet and hurts a lot (~7-8 drops to K.O., about as fast as the Overkill Fist). */
  anvilDamage: 0.14,
  /** Pocket Black Hole: the spit is a punch that hurts like a heavy blow, then the far wall finishes the job. */
  blackholeDamage: 2.6,
  /** Bubble Wand: the pop's sting (a slap) is worth this many slaps; it scales with how high the float got. */
  bubblePopDamage: 1.8,
  blackholeKnock: 1.2,
  /** Banana peel: the slip is a slap worth this many; its feet go out and it flips backward (spin, rad/s at strength 1), then lands on its back. */
  peelDamage: 1.2,
  /** The shove is nearly the same for every slip (push + pushSpeed x strength, times knock): up to about its own height. */
  peelPush: 0.5,
  peelPushSpeed: 0.2,
  peelKnock: 1.35,
  peelSpin: 7,
  /** ...and sees stars for this long (s) after a wipeout (a slip at strength >= 0.8). */
  peelDizzy: 1.4,
  /** Gravity Switch: a slam into the ceiling or back into the floor while gravity is the switch's counts this many smashes. */
  gravitySmash: 2.6,
  /** Doodle Express: being hit by the train (a whack; it sees spirals after, like the pan's bonk), then the ride and the wall. */
  expressDamage: 0.13,
  batDamage: 0.07,
  panDamage: 0.075,
  whackFloor: 0.3,
  /** Mallet: squash depth at flattened = 1 (fraction of height lost), widening cap. */
  flatDepth: 0.68,
  flatMaxWide: 1.9,
  /** Flattened: hold, then spring back (exponential, tau), total ~3.5 s; a wobble kick on release. */
  flatHold: 0.8,
  /** How fast the pancake squashes in (flattened per second). */
  flatRise: 12,
  /** Mallet: downward slam speed (m/s) at full strength. */
  malletSlam: 1.5,
  flatTau: 0.8,
  flatPopKick: 7,
  /** Bat: launch multiplier on the hit shove, spin kick (rad/s), "home run": a wall/ceiling smash at least
   *  this hard (collision dv, m/s) within batWindow seconds of the swing. */
  batLaunch: 5,
  batSpin: 13,
  batWindow: 2.5,
  homeRunSpeed: 5.5,
  /** Pan: dizzy time and dent strength. */
  panDizzy: 3.2,
  panDent: 1.6,
  /** Taser: damage per second of contact (dry), wet multiplier and threshold, charge per second. */
  zapDps: 1 / 15,
  zapWetMult: 2.5,
  zapWetMin: 0.2,
  zapMaxTick: 0.15,
  chargeRate: 1.4,
  /** Short circuit (wet + zap): cooldown, how much it dries. */
  shortCooldown: 1.5,
  shortDry: 0.08,
  /** Charge decay per second, sparks crawl above this charge. */
  chargeDecay: 0.55,
  sparkCharge: 0.5,
  /** Rigid jitter speed (m/s) at full charge while zapped / lingering. */
  zapJitter: 0.9,
  /** Scorch: seconds of contact before soot starts, soot per second, radius (pixels). */
  scorchAfter: 1.2,
  scorchRate: 0.9,
  scorchRadius: 3.4,
  /** Water: wet per splash tick at strength 1 (plus a floor), drying per second (~20 s from soaked). */
  splashWet: 0.1,
  splashWetFloor: 0.04,
  dryRate: 0.05,
  /** Wet: hop strength lost when soaked, soggy mood above this wetness. */
  wetHopLoss: 0.35,
  soggyWet: 0.55,
  /** Rag whip: damage, wet added, welt radius (pixels), welt fade (s), yelp (upward shove strength). */
  whipDamage: 0.03,
  whipWet: 0.06,
  weltRadius: 1.8,
  weltFade: 3,
  whipYelp: 0.3,
  /** Feather: giggle time per tick, how much anger each tickle melts (s). */
  giggleTime: 1.4,
  tickleCalm: 0.6,
  /** Scorched status decays very slowly (soot pixels stay until heal()). */
  scorchDecay: 0.004,
} as const;
