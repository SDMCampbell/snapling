/**
 * Every feel/tuning knob of the living avatar lives here.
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
  /** Tetrahedral volume compliance. */
  volumeCompliance: number;
  /** Jolt soft-body pressure (n·R·T), 0 = off. */
  pressure: number;
  /** Shape-matching pull toward the (animated) rest shape, 1/s^2. The "muscle tone". */
  shapeStiffness: number;
  /** Damping of motion relative to the rigid frame, 1/s. Kills jitter, keeps jiggle readable. */
  shapeDamping: number;
  /** Upright recovery stiffness multiplier (applied on top of shapeStiffness). */
  uprightGain: number;
  /** How the creature moves around. */
  gait: 'hop' | 'waddle';
}

const BASE: BodyTuning = {
  mass: 3,
  structuralCompliance: 2.0e-4,
  shearCompliance: 4.0e-4,
  bendCompliance: 2.0e-3,
  volumeCompliance: 2.0e-5,
  pressure: 0,
  shapeStiffness: 55,
  shapeDamping: 2.2,
  uprightGain: 1.0,
  gait: 'hop',
};

export function bodyTuning(arch: Archetype): BodyTuning {
  switch (arch) {
    case 'biped': return { ...BASE, structuralCompliance: 1.4e-4, shearCompliance: 3e-4, shapeStiffness: 70, uprightGain: 1.3, gait: 'waddle' };
    case 'quadruped': return { ...BASE, structuralCompliance: 1.6e-4, shapeStiffness: 65, gait: 'waddle' };
    case 'object': return { ...BASE, structuralCompliance: 0.8e-4, shearCompliance: 1.6e-4, bendCompliance: 8e-4, shapeStiffness: 90, shapeDamping: 3 };
    default: return { ...BASE };
  }
}

export const SIM = {
  /** Jolt soft-body solver iterations per step. */
  iterations: 8,
  linearDamping: 0.15,
  friction: 0.9,
  restitution: 0.0,
  /** Collision radius of each lattice vertex (m). */
  vertexRadius: 0.004,
  /** Jolt per-vertex max speed (m/s). */
  maxLinearVelocity: 30,
  /** Our own per-vertex speed clamp (m/s), and relative-to-frame clamp. */
  maxSpeed: 16,
  maxRelSpeed: 7,
  /** Lattice vertex budget (mobile). */
  maxVertices: 240,
} as const;

export const MOTION = {
  /** Hop: crouch time, launch speeds. */
  crouchTime: 0.17,
  hopUp: 2.3,
  hopForward: 1.15,
  bigHopUp: 3.6,
  /** Squash spring (target squash scalar, 1 = rest). */
  squashK: 260,
  squashD: 14,
  crouchSquash: 0.72,
  airStretch: 1.12,
  landKick: -3.2,
  /** After an own hop lands: time with feet gripping + upright control, and braking (1/s). */
  landTime: 0.3,
  landBrake: 9,
  /** Breathing. */
  breathPeriod: 3.2,
  breathAmp: 0.022,
  /** Turning: max goal lead angle (rad) and turn speed (rad/s). */
  turnLead: 0.5,
  /** Waddle. */
  waddleFreq: 2.6,
  waddleRoll: 0.2,
  waddleSpeed: 0.55,
  /** Upright recovery: max lead angle (rad) of the goal toward upright, effort wobble. */
  uprightLead: 0.55,
  effortWobble: 0.12,
  /** Grab spring (1/s) and velocity mix per step. */
  grabK: 14,
  grabMix: 0.45,
  /** Grab patch radius as a fraction of the body's half-size (gaussian falloff). */
  grabRadius: 0.75,
  /** Attitude lead (rad) toward upright + facing the player while dangling. */
  grabAttitudeLead: 0.22,
  grabMaxSpeed: 14,
  releaseCarry: 0.75,
  maxReleaseSpeed: 14,
  /** Poke. */
  pokeSpeed: 2.6,
  pokeRadius: 0.22,
  /** Tangle recovery: normalized shape error threshold, boost duration and stiffness multiplier. */
  tangleError: 0.06,
  untangleTime: 0.8,
  untangleBoost: 5,
  /** Above this error the body is inside-out: blend positions back over popTime at popRate/step. */
  popError: 0.15,
  popTime: 0.3,
  popRate: 0.3,
  /** Seconds lying tilted on the ground before the watchdog pops it upright. */
  stuckPopAfter: 2.2,
  /** Rolling resistance on the floor (1/s). */
  rollDamping: 6,
  /** Yaw spin friction on the floor (1/s); suspended while an own spin is playing. */
  spinDamping: 4,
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
  wanderRadius: 2.0,
} as const;

/** Hits: how a punch / slap / smash moves the jelly (velocities in m/s at strength 1). */
export const HIT = {
  /** Whole-body shove (big punches knock it across the room). */
  global: 5.2,
  /** Extra local dent velocity at the contact point (gaussian falloff). */
  local: 3.6,
  /** Upward pop per hit so a flurry juggles it. */
  lift: 1.9,
  /** Local falloff radius as a fraction of the body's half size. */
  radius: 0.6,
  /** Squash kick (squash spring velocity) per unit strength. */
  squashKick: -5,
  /** Smash detection: COM velocity change (m/s, collision only) to count as a slam, and full-strength speed. */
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
  /** Knocked-off voxels: thresholds, count range, search radius (voxels), global / per-cell limits. */
  knockStrength: 0.65,
  knockDamage: 0.25,
  knockMin: 3,
  knockMax: 9,
  knockRadius: 4.5,
  maxRemovedFrac: 0.14,
  cellKeepFrac: 0.35,
  /** Never knock off voxels this close (voxels) to an eye anchor, beyond the eye radius. */
  eyeGuard: 1.5,
  /** Bruises (per voxel, 0..1): radius range (voxels), amount per strength-1 hit, fade. */
  bruiseRadiusMin: 3,
  bruiseRadiusMax: 6.5,
  bruiseAmount: 1.5,
  /** Fraction of a voxel's peak bruise that never fades (until heal). */
  bruiseFloor: 0.6,
  bruiseFade: 0.025,
  /** Seconds for a fresh red bruise to age to purple. */
  bruiseAge: 14,
  /** Dents (visual lattice offsets, body-local): min strength, depth per strength-1 hit and cap, in cells. */
  dentStrength: 0.4,
  dentDepth: 0.16,
  dentMax: 0.42,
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
