/** All hand / gesture tuning in one place. Units: meters, seconds, CSS pixels. */
export const HAND = {
  // --- look -------------------------------------------------------------------
  /** Glove unit in world meters (palm ~0.58 units wide, whole glove ~1.2 units tall). */
  gloveSize: 0.4,
  /** ...clamped to this many CSS px so it stays usable on tiny / huge screens. */
  gloveMinPx: 56,
  gloveMaxPx: 128,
  gloveColor: 0xff6b5e,
  gloveLight: 0xff9a8a,
  gloveShade: 0xdc4a44,
  gloveCrease: 0xa8333a,
  cuffColor: 0xfff4e6,
  cuffLight: 0xffffff,
  cuffShade: 0xeadbc8,
  cuffStripe: 0x5fc8d8,
  outlineColor: 0x4a2c3a,
  /** Drop shadow (CSS px at 100 px glove unit; scaled with the glove). */
  shadowOffset: [5, 8] as const,
  shadowBlur: 7,
  shadowColor: 'rgba(90, 38, 56, 0.3)',
  /** Idle lean (rad, + = fingers tilt right) and how much motion leans it. */
  idleLean: 0.16,
  leanPerSpeed: 0.045,
  maxLean: 0.55,
  /** Touch: draw the glove this many glove units above the finger (hits stay under the finger). */
  touchLift: 0.42,
  /** Stretch along the motion: 1 + speed * k, capped. */
  stretchPerSpeed: 0.02,
  maxStretch: 1.22,

  // --- gestures (input) ---------------------------------------------------------------
  tapMaxPx: 8,
  tapMaxMs: 300,
  holdToGrabMs: 260,

  // --- punch ------------------------------------------------------------------------
  punchWindup: 0.05,
  punchStrike: 0.05,
  punchRecoil: 0.12,
  punchReturn: 0.14,
  /** Wind-up pull-back distance (m) and the fist's reach from palm centre to knuckles (glove units). */
  punchCock: 0.13,
  knuckleReach: 0.24,
  /** Squash of the fist on impact (along the punch) and how fast it recovers (1/s). */
  impactSquash: 0.34,
  impactRecover: 7,
  /** Hand faster than this (m/s) punches along its motion; otherwise away from the hand's side. */
  punchMoveSpeed: 1.2,
  /** Upward lift added to the punch direction (so punches juggle). */
  punchLift: 0.38,
  punchBaseStrength: 0.45,
  /** Extra strength per consecutive punch in a combo, capped. */
  punchComboStep: 0.035,
  punchComboMax: 0.17,
  /** Punches closer together than this keep the combo going (s). */
  comboWindow: 0.55,
  maxQueuedPunches: 2,
  /** If the target moved before the fist arrived, it still lands within this distance (m). */
  punchHomingReach: 0.3,

  // --- slap / swipe ---------------------------------------------------------------------
  /** Hand speed (m/s) -> slap strength: slapMinSpeed -> slapMinStrength, slapMaxSpeed -> 1. */
  slapMinSpeed: 2,
  slapMinStrength: 0.15,
  slapMaxSpeed: 12,
  /** Below this speed passing over the creature is just a brush (no hit). */
  slapThresholdSpeed: 1.1,
  /** Sweep sample spacing along the swipe (CSS px). */
  sweepStepPx: 6,
  /** Floor for the time between swept finger samples (s), so bunched events don't read as infinitely fast. */
  sweepMinDt: 0.008,
  /** The pointer must be off the entity this long before it can be slapped again (s). */
  slapExitTime: 0.06,
  slapMinInterval: 0.12,
  /** Smear ghosts appear above this hand speed (m/s). */
  smearSpeed: 3,
  /** 'swing' event (whoosh) when hand speed rises above this, re-armed below swingRearm. */
  swingSpeed: 4.5,
  swingRearm: 2.5,
  swingMinInterval: 0.3,

  // --- grab / throw ----------------------------------------------------------------------
  /** Release faster than this (m/s) counts as a throw. */
  throwSpeed: 2.4,
  /** Keep grab targets this far inside the room (m). */
  grabMargin: 0.12,

  // --- juice --------------------------------------------------------------------------------
  /** shake = shakeBase + strength * shakeScale */
  shakeBase: 0.08,
  shakeScale: 0.55,
  /** hitStop ms = hitStopBase + strength * hitStopScale (engine clamps to 120). */
  hitStopBase: 25,
  hitStopScale: 85,
  /** Hits at least this strong also throw debris (only when the target didn't report a result). */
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
