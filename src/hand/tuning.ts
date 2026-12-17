/** All hand / gesture tuning in one place. Units: meters, seconds, CSS pixels. */
export const HAND = {
  // --- look -------------------------------------------------------------------
  /** Overall hand scale (1 = ~0.2 m from wrist to middle fingertip). */
  scale: 1.6,
  gloveColor: 0xff6b5e,
  gloveShade: 0xe85448, // finger tips / thumb slightly deeper
  cuffColor: 0xfff6ea,
  cuffStripe: 0x5fc8d8,
  outlineColor: 0x3b2430,
  outlineWidth: 0.0032, // world m per unit scale

  // --- placement -----------------------------------------------------------------
  /** Hand floats this far in front of the focus plane (toward the camera). */
  pull: 0.4,
  /** Keep the hand this far from walls / floor / ceiling. */
  wallMargin: 0.18,
  floorMargin: 0.13,
  /** Touch: the hand is drawn this many CSS px above the finger (the hit point stays under the finger). */
  touchOffsetPx: 46,
  /** Follow spring (rad/s natural frequency, damping ratio). Slight underdamping = weight. */
  followOmega: 30,
  followZeta: 0.72,
  gripFollowOmega: 42,

  // --- gestures (input) ---------------------------------------------------------------
  tapMaxPx: 8,
  tapMaxMs: 300,
  holdToGrabMs: 260,

  // --- punch ------------------------------------------------------------------------
  punchWindup: 0.045,
  punchStrike: 0.055,
  punchRecoil: 0.14,
  punchReturn: 0.16,
  /** How far the fist cocks back toward the camera (m). */
  punchCock: 0.1,
  /** Side offset for alternating hooks (m) and roll (rad). */
  hookSide: 0.075,
  hookRoll: 0.35,
  punchBaseStrength: 0.45,
  /** Extra strength per consecutive punch in a combo, capped. */
  punchComboStep: 0.035,
  punchComboMax: 0.17,
  /** Punches closer together than this keep the combo going (s). */
  comboWindow: 0.55,
  /** Downward tilt added to the punch direction. */
  punchDown: 0.18,
  maxQueuedPunches: 2,

  // --- slap / swipe ---------------------------------------------------------------------
  /** Hand speed (m/s) -> slap strength: slapMinSpeed -> slapMinStrength, slapMaxSpeed -> 1. */
  slapMinSpeed: 2,
  slapMinStrength: 0.15,
  slapMaxSpeed: 12,
  /** Below this speed passing over the creature is just a brush (no hit). */
  slapThresholdSpeed: 1.1,
  /** Sweep sample spacing along the swipe (CSS px). */
  sweepStepPx: 10,
  /** The pointer must be off the entity this long before it can be slapped again (s). */
  slapExitTime: 0.06,
  slapMinInterval: 0.12,
  /** 'swing' event (whoosh) when hand speed rises above this, re-armed below swingRearm. */
  swingSpeed: 4.5,
  swingRearm: 2.5,
  swingMinInterval: 0.3,

  // --- grab / throw ----------------------------------------------------------------------
  /** Release faster than this (m/s) counts as a throw. */
  throwSpeed: 3,

  // --- juice --------------------------------------------------------------------------------
  /** shake = shakeBase + strength * shakeScale */
  shakeBase: 0.08,
  shakeScale: 0.55,
  /** hitStop ms = hitStopBase + strength * hitStopScale (engine clamps to 120). */
  hitStopBase: 25,
  hitStopScale: 85,
  /** Hits at least this strong also throw debris. */
  debrisStrength: 0.55,
} as const;

/** Slap strength from hand speed (m/s). */
export function slapStrength(speed: number): number {
  const t = (speed - HAND.slapMinSpeed) / (HAND.slapMaxSpeed - HAND.slapMinSpeed);
  const c = Math.min(1, Math.max(0, t));
  return speed < HAND.slapMinSpeed
    ? HAND.slapMinStrength * Math.max(0, speed / HAND.slapMinSpeed)
    : HAND.slapMinStrength + (1 - HAND.slapMinStrength) * c;
}

/** Punch strength for the n-th punch in a combo (n = 0 for the first). */
export function punchStrength(comboIndex: number): number {
  return HAND.punchBaseStrength + Math.min(HAND.punchComboMax, comboIndex * HAND.punchComboStep);
}
