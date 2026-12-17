/**
 * The avatar's brain: a small mood state machine with utility-style priorities.
 *
 *   ko      (damage reached 1: limp, X eyes; until healed)       highest
 *   hurt    (just got hit: squeezed eyes, flinch)
 *   angry   (several hits in a short window: glares at the hand, puffs up, stomps, hops at it)
 *   scared  (grabbed and shaken; lingers after release)
 *   dizzy   (hard landing after a fling, or a fast spin in the air)
 *   happy   (gentle pokes: bounces + sparkles; not while sulking after a beating)
 *   sleepy  (30 s without input; tap/grab wakes it)
 *   curious (finger nearby: turn, approach, stare)
 *   idle    (wander, look around, little bounces)                lowest
 *
 * The brain never touches physics directly: it sets Motor commands (heading, hops, waddle target,
 * tone, wobble, shiver) and the eye mode, and asks the game for particle bursts.
 */
import * as THREE from 'three';
import type { Game, Mood } from '../core/contracts';
import type { EyeMode } from './eyes';
import type { Motor } from './motor';
import { BRAIN, DAMAGE, MOODS, MOTION } from './tuning';

const ROOM_SAFE = 2.3;

export class Brain {
  mood: Mood = 'idle';
  eyeMode: EyeMode = 'normal';
  /** Where the eyes should look (null = straight ahead). */
  readonly look = new THREE.Vector3();
  hasLook = true;
  sleeping = false;

  private t = 0;
  private lastInput = 0;
  private lastPointerMove = -100;
  private readonly lastPointer = new THREE.Vector3(1e9, 0, 0);
  private scaredUntil = -1;
  private dizzyUntil = -1;
  private happyUntil = -1;
  private waveUntil = -1;
  private shake = 0;
  private decideT = 1.5;
  private wanderTarget: THREE.Vector3 | null = null;
  private lookAround: THREE.Vector3 | null = null;
  private fxT = 0;
  private hopCooldown = 0;
  private sleepFaced = false;
  private hurtUntil = -1;
  private angryUntil = -1;
  private sulkUntil = -1;
  private hitTimes: number[] = [];
  private stompT = 0;
  /** Knocked out (set by the avatar when damage reaches 1, cleared by heal). */
  ko = false;
  /** Current damage 0..1 (set by the avatar). */
  damage = 0;
  /** Visual outputs: inflation (fraction) and red flush (0..1), smoothed. */
  puff = 0;
  flush = 0;
  private readonly listeners = new Set<(m: Mood) => void>();
  private readonly tmp = new THREE.Vector3();

  private readonly game: Game;
  private readonly motor: Motor;
  private readonly head: () => THREE.Vector3;

  constructor(game: Game, motor: Motor, head: () => THREE.Vector3) {
    this.game = game;
    this.motor = motor;
    this.head = head;
  }

  onMoodChange(cb: (m: Mood) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private setMood(m: Mood): void {
    if (m === this.mood) return;
    this.mood = m;
    for (const cb of this.listeners) {
      try { cb(m); } catch (err) { console.error('[avatar] mood listener failed', err); }
    }
  }

  // ------------------------------------------------------------- stimuli
  noteInput(): void {
    this.lastInput = this.t;
    if (this.sleeping) this.wake();
  }
  notePoke(at: THREE.Vector3): void {
    const wasAsleep = this.sleeping;
    this.noteInput();
    if (wasAsleep) return;
    if (this.t > this.dizzyUntil && this.t > this.scaredUntil && !this.sulking()) {
      this.happyUntil = this.t + BRAIN.happyTime;
      this.game.burst('sparkle', at);
    }
  }
  noteGrab(): void { this.noteInput(); this.shake = 0; }
  noteDrag(fingerAccel: number): void {
    this.lastInput = this.t;
    // leaky integrator of how violently the finger moves
    this.shake = this.shake * 0.9 + fingerAccel * 0.1;
  }
  noteRelease(speed: number): void {
    this.lastInput = this.t;
    if (this.mood === 'scared') this.scaredUntil = this.t + BRAIN.scaredLinger;
    if (speed > BRAIN.dizzySpeed) this.dizzyUntil = Math.max(this.dizzyUntil, this.t + 0.5); // primed; confirmed on landing
  }
  noteLand(speed: number, at: THREE.Vector3, own: boolean): void {
    if (speed > 0.9 || own) this.game.burst('dust', at);
    const spin = this.motor.lastFlightSpin;
    if (!own && (speed > BRAIN.dizzySpeed || spin > BRAIN.dizzySpin)) {
      this.dizzyUntil = this.t + BRAIN.dizzyTime;
      this.happyUntil = -1;
      this.game.burst('stars', this.head());
    } else if (this.mood === 'happy') {
      this.game.burst('sparkle', this.head());
    }
  }
  /** A hand hit (or a smash) landed. */
  noteHit(strength: number): void {
    const t = this.t;
    this.lastInput = t;
    if (this.sleeping) { this.sleeping = false; }
    this.happyUntil = -1;
    this.sulkUntil = t + MOODS.sulkTime;
    this.hitTimes.push(t);
    while (this.hitTimes.length > 0 && t - this.hitTimes[0] > MOODS.angryWindow) this.hitTimes.shift();
    if (this.hitTimes.length >= MOODS.angryHits) this.angryUntil = t + MOODS.angryTime;
    // while angry, hits just make it madder (no hurt interruption)
    if (t >= this.angryUntil) this.hurtUntil = Math.max(this.hurtUntil, t + MOODS.hurtTime * (0.6 + strength));
  }
  setKO(on: boolean): void {
    this.ko = on;
    if (on) { this.sleeping = false; this.angryUntil = this.hurtUntil = this.happyUntil = this.dizzyUntil = this.scaredUntil = -1; }
  }
  /** Fresh start (heal). */
  reset(): void {
    this.setKO(false);
    this.angryUntil = this.hurtUntil = this.happyUntil = this.dizzyUntil = this.scaredUntil = -1;
    this.sulkUntil = -1;
    this.hitTimes.length = 0;
    this.damage = 0;
    this.lastInput = this.t;
  }
  private sulking(): boolean { return this.t < this.sulkUntil || this.damage >= MOODS.sulkDamage; }

  wake(): void {
    if (!this.sleeping) return;
    this.sleeping = false;
    this.lastInput = this.t;
    // startled little hop
    this.motor.hop(0, 0, MOTION.hopUp * 0.9, 0);
  }
  forceSleep(): void {
    this.sleeping = true;
    this.happyUntil = this.dizzyUntil = this.scaredUntil = -1;
  }
  waved(): void { this.waveUntil = this.t + 1.6; this.lastInput = this.t; this.faceCamera(); }

  // ------------------------------------------------------------- per frame
  update(dt: number): void {
    this.t += dt;
    const t = this.t;
    const m = this.motor;
    const c = m.com;
    const pw = this.game.pointerWorld;

    if (pw && !this.sleeping) {
      if (pw.distanceToSquared(this.lastPointer) > 0.0025) { this.lastPointerMove = t; this.lastInput = t; this.lastPointer.copy(pw); }
    }
    const pointerNear = !!pw && t - this.lastPointerMove < 4 &&
      Math.hypot(pw.x - c[0], pw.z - c[2]) < BRAIN.curiousRadius;

    // --- mood resolution ---
    if (m.grabbed && this.shake > BRAIN.scaredShake) this.scaredUntil = t + BRAIN.scaredLinger;
    if (this.sleeping && m.grabbed) this.wake();
    let next: Mood;
    if (this.ko) next = 'ko';
    else if (t < this.hurtUntil) next = 'hurt';
    else if (t < this.angryUntil) next = 'angry';
    else if (t < this.scaredUntil) next = 'scared';
    else if (t < this.dizzyUntil && !m.grabbed) next = 'dizzy';
    else if (t < this.happyUntil) next = 'happy';
    else if (this.sleeping) next = 'sleepy';
    else if (t - this.lastInput > BRAIN.sleepAfter && !m.grabbed) { this.sleeping = true; next = 'sleepy'; }
    else if (pointerNear || m.grabbed) next = 'curious';
    else next = 'idle';
    this.setMood(next);

    // --- defaults ---
    m.tone = 1; m.shiver = 0; m.wobble = 0; m.squashBias = 0;
    m.breathAmp = MOTION.breathAmp; m.breathPeriod = MOTION.breathPeriod;
    m.walking = false; m.faceHeading = true;
    this.eyeMode = t < this.waveUntil ? 'happy' : 'normal';
    this.hasLook = true;
    this.look.copy(this.game.camera.position);
    this.hopCooldown -= dt;
    this.fxT -= dt;
    const busy = m.grabbed || m.hopPhase !== 'none' || !m.grounded || m.recovering || m.tilt > 0.3;
    m.limp = this.ko;
    let puff = 0, flush = 0;
    this.stompT -= dt;

    switch (next) {
      case 'ko':
        this.eyeMode = 'ko';
        this.hasLook = false;
        m.tone = DAMAGE.koTone;
        m.faceHeading = false;
        m.breathAmp = 0;
        break;
      case 'hurt':
        this.eyeMode = 'hurt';
        m.shiver = 0.25;
        m.tone = 0.85;
        m.faceHeading = false;
        break;
      case 'angry': {
        this.eyeMode = 'angry';
        puff = MOODS.angryPuff; flush = MOODS.angryFlush * (0.75 + 0.25 * Math.sin(t * 9));
        m.breathAmp = 0.05; m.breathPeriod = 0.7; // huffing
        const target = pw ?? this.game.camera.position;
        this.look.copy(target);
        const dx = target.x - c[0], dz = target.z - c[2];
        const d = Math.hypot(dx, dz);
        if (d > 0.05) m.heading = Math.atan2(dx, dz);
        if (!busy && this.stompT <= 0 && m.groundedTime > 0.2) {
          // defiant: hop toward the hand if it's far, else stomp in place (never onto the hand)
          const facing = Math.cos(Math.atan2(dx, dz) - m.yaw);
          if (pw && d > BRAIN.approachDistance * 1.6 && facing > 0.8) m.hop(dx, dz, MOTION.hopUp * 0.9, Math.min(MOTION.hopForward, (d - BRAIN.approachDistance * 1.3) * 1.2));
          else m.hop(0, 0, MOTION.hopUp * 0.55, 0);
          this.stompT = 0.75 + Math.random() * 0.35;
        }
        break;
      }
      case 'scared':
        this.eyeMode = 'scared';
        m.shiver = m.grabbed ? 0.6 : 1;
        if (!m.grabbed && !busy && this.hopCooldown <= 0 && pw) {
          // hop away from the finger
          this.hopAway(pw);
        }
        break;
      case 'dizzy':
        this.eyeMode = 'dizzy';
        m.wobble = 0.1 * Math.min(1, (this.dizzyUntil - t) / 1.5);
        m.faceHeading = false;
        if (this.fxT <= 0) { this.fxT = 0.9; this.game.burst('stars', this.head()); }
        break;
      case 'happy':
        this.eyeMode = 'happy';
        this.faceCamera();
        if (!busy && this.hopCooldown <= 0 && m.groundedTime > 0.25) {
          m.hop(0, 0, MOTION.hopUp * 0.75, 0);
          this.hopCooldown = 0.55;
        }
        break;
      case 'sleepy':
        if (!this.sleepFaced) { this.sleepFaced = true; this.faceCamera(); }
        this.eyeMode = 'sleep';
        this.hasLook = false;
        m.tone = 0.7; m.squashBias = -0.07; m.breathAmp = 0.045; m.breathPeriod = 4.6;
        m.faceHeading = m.tilt > 0.05 || Math.abs(m.yaw - m.heading) > 0.2; // finish turning, then rest
        break;
      case 'curious': {
        if (pw) {
          this.look.copy(pw);
          const dx = pw.x - c[0], dz = pw.z - c[2];
          const d = Math.hypot(dx, dz);
          // Finger right on top of us (e.g. while poking): look at the player, not the floor behind.
          if (d < BRAIN.approachDistance * 0.8) { this.faceCamera(); this.look.copy(this.game.camera.position); }
          else if (d > 0.05) m.heading = Math.atan2(dx, dz);
          if (!m.grabbed && d > BRAIN.approachDistance) this.moveToward(pw, d - BRAIN.approachDistance * 0.8);
        } else if (m.grabbed) {
          this.look.copy(this.game.camera.position);
        }
        break;
      }
      default: {
        // idle: wander / look around / tiny bounce
        this.decideT -= dt;
        if (this.wanderTarget) {
          this.look.copy(this.wanderTarget).setY(0.3);
          const dx = this.wanderTarget.x - c[0], dz = this.wanderTarget.z - c[2];
          const d = Math.hypot(dx, dz);
          if (d < 0.22 || this.decideT < -8) { this.wanderTarget = null; this.decideT = 1.5 + Math.random() * 3; }
          else { m.heading = Math.atan2(dx, dz); this.moveToward(this.wanderTarget, d); }
        } else if (this.lookAround) {
          this.look.copy(this.lookAround);
          if (this.decideT <= 0) { this.lookAround = null; this.decideT = 1 + Math.random() * 2; }
        } else if (this.decideT <= 0 && !busy) {
          const r = Math.random();
          if (r < 0.5) {
            const a = Math.random() * Math.PI * 2, rad = 0.5 + Math.random() * BRAIN.wanderRadius;
            this.wanderTarget = new THREE.Vector3(
              THREE.MathUtils.clamp(c[0] + Math.sin(a) * rad, -ROOM_SAFE, ROOM_SAFE), 0,
              THREE.MathUtils.clamp(c[2] + Math.cos(a) * rad, -ROOM_SAFE, ROOM_SAFE));
            this.decideT = 0;
          } else if (r < 0.8) {
            const a = m.yaw + (Math.random() - 0.5) * 2.4;
            this.lookAround = new THREE.Vector3(c[0] + Math.sin(a) * 2, 0.2 + Math.random() * 1.2, c[2] + Math.cos(a) * 2);
            m.heading = a;
            this.decideT = 1.5 + Math.random() * 2;
          } else {
            m.hop(0, 0, MOTION.hopUp * 0.6, 0);
            this.faceCamera();
            this.decideT = 2 + Math.random() * 3;
          }
        } else if (!this.lookAround && this.decideT > 0) {
          this.faceCamera(0.6);
        }
      }
    }
    // While waving or dangling from the finger: face the player.
    if ((t < this.waveUntil || m.grabbed) && next !== 'ko' && next !== 'angry') this.faceCamera();
    this.puff += (puff - this.puff) * Math.min(1, dt * 6);
    this.flush += (flush - this.flush) * Math.min(1, dt * 6);
    if (next !== 'idle') { this.wanderTarget = null; this.lookAround = null; }
    if (next !== 'sleepy') this.sleepFaced = false;
  }

  faceCamera(weight = 1): void {
    const cam = this.game.camera.position, c = this.motor.com;
    const target = Math.atan2(cam.x - c[0], cam.z - c[2]);
    const d = Math.atan2(Math.sin(target - this.motor.heading), Math.cos(target - this.motor.heading));
    if (Math.abs(d) > 0.35) this.motor.heading += d * weight;
  }

  private moveToward(target: THREE.Vector3, dist: number): void {
    const m = this.motor;
    if (m.tuning.gait === 'waddle') {
      m.walking = true;
      m.moveTarget = this.tmp.copy(target);
      return;
    }
    if (m.grabbed || m.hopPhase !== 'none' || !m.grounded || m.recovering || m.groundedTime < 0.3 || this.hopCooldown > 0) return;
    const c = m.com;
    const dx = target.x - c[0], dz = target.z - c[2];
    const facing = Math.cos(Math.atan2(dx, dz) - m.yaw);
    if (facing < 0.75) return; // turn first
    const fwd = Math.min(MOTION.hopForward, 0.35 + dist * 1.2);
    m.hop(dx, dz, MOTION.hopUp * (0.8 + Math.min(0.25, dist * 0.2)), fwd);
    this.hopCooldown = 0.15;
  }

  private hopAway(from: THREE.Vector3): void {
    const m = this.motor, c = m.com;
    let dx = c[0] - from.x, dz = c[2] - from.z;
    if (Math.abs(c[0] + dx) > ROOM_SAFE) dx = -dx;
    if (Math.abs(c[2] + dz) > ROOM_SAFE) dz = -dz;
    m.heading = Math.atan2(-dx, -dz); // keep looking at the threat
    m.hop(dx, dz, MOTION.hopUp, MOTION.hopForward * 0.8);
    this.hopCooldown = 1.2;
  }
}
