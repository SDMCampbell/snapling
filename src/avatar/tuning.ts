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
  stuckPopAfter: 4.5,
  /** Rolling resistance on the floor (1/s). */
  rollDamping: 6,
  /** Yaw spin friction on the floor (1/s); suspended while an own spin is playing. */
  spinDamping: 1.5,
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
