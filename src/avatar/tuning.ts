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
  global: 5.2,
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
} as const;
