/**
 * The avatar's brain (2D): a small mood state machine with utility-style priorities.
 *
 *   ko      (damage reached 1: limp, X eyes; until healed)       highest
 *   shocked (being tased: rigid jitter, wide spinning eyes; a moment after the last zap)
 *   hurt    (just got hit: squeezed eyes, flinch)
 *   angry   (several hits in a short window: glares at the hand, puffs up, stomps, hops at it)
 *   scared  (grabbed and shaken; lingers after release)
 *   dizzy   (hard landing after a fling, a fast spin in the air, or a frying-pan BONK: spiral eyes)
 *   giggly  (tickled with the feather: ^^ eyes, squirms, little hops; melts anger)
 *   soggy   (soaking wet: droopy eyes, slumped, shivering)
 *   happy   (gentle pokes: bounces + sparkles; not while sulking after a beating)
 *   sleepy  (30 s without input; tap/grab wakes it)
 *   curious (finger nearby: lean toward it, approach, stare)
 *   idle    (wander left/right, look around, little bounces)     lowest
 *
 * The brain never touches physics directly: it sets Motor commands (lean, hops, waddle target,
 * tone, wobble, shiver) and the eye mode, and asks the game for particle bursts.
 */
import * as THREE from 'three';
import type { FightPhase, Game, HitKind, Mood, ToolId } from '../core/contracts';
import type { EyeMode } from './eyes';
import type { Motor } from './motor';
import type { RoomBounds } from './room';
import { BRAIN, DAMAGE, FIGHT, MOODS, MOTION, TOOLS } from './tuning';
import { TEMPERS, type TemperInfo } from '../core/temper';

export type { FightPhase };
import type { StatusFx } from './status';

export class Brain {
  mood: Mood = 'idle';
  eyeMode: EyeMode = 'normal';
  /** Where the eyes should look (world point), if hasLook. */
  readonly look = new THREE.Vector3();
  hasLook = false;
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
  private wanderX: number | null = null;
  private lookAround: THREE.Vector3 | null = null;
  private fxT = 0;
  private hopCooldown = 0;
  private hurtUntil = -1;
  private angryUntil = -1;
  private sulkUntil = -1;
  private hitTimes: number[] = [];
  private stompT = 0;
  private shockedUntil = -1;
  private giggleUntil = -1;
  private spiralUntil = -1;
  private giggleHopT = 0;
  /** Lingering tool effects (set by the avatar). */
  status: StatusFx | null = null;
  /** Knocked out (set by the avatar when damage reaches 1, cleared by heal). */
  ko = false;
  /** Current damage 0..1 (set by the avatar). */
  damage = 0;
  /** Visual outputs: inflation (fraction) and red flush (0..1), smoothed. */
  puff = 0;
  flush = 0;
  private readonly listeners = new Set<(m: Mood) => void>();
  private readonly fightListeners = new Set<(p: FightPhase) => void>();
  private windupUntil = -1;
  private chargeAt = -1;
  private countered = false;
  /** The creature's temper (from its photo): how fast it gets angry and fights back. */
  temper: TemperInfo = TEMPERS.cheeky;
  private cooldown(): number { const [a, b] = this.temper.cooldown; return a + Math.random() * (b - a); }

  private readonly game: Game;
  private readonly motor: Motor;
  private readonly head: () => THREE.Vector3;
  private readonly bounds: () => RoomBounds;

  constructor(game: Game, motor: Motor, head: () => THREE.Vector3, bounds: () => RoomBounds) {
    this.game = game;
    this.motor = motor;
    this.head = head;
    this.bounds = bounds;
  }

  onMoodChange(cb: (m: Mood) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Fighting back: wind-up (telegraph), counter (hit during the wind-up), lunge (wind-up ran out). */
  onFight(cb: (p: FightPhase) => void): () => void {
    this.fightListeners.add(cb);
    return () => this.fightListeners.delete(cb);
  }
  private fight(p: FightPhase): void {
    for (const cb of this.fightListeners) {
      try { cb(p); } catch (err) { console.error('[avatar] fight listener failed', err); }
    }
  }
  /** True while winding up (the counter window). */
  get windingUp(): boolean { return this.t < this.windupUntil; }
  /** True once after a hit landed during the wind-up (the avatar multiplies that hit's damage). */
  takeCounter(): boolean { const c = this.countered; this.countered = false; return c; }
  /**
   * A hit is about to land while it winds up: its guard is up, so a plain punch bounces off
   * ('block': no damage). A slap, any tool (boxing gloves, the Overkill Fist) or a zap breaks the guard: COUNTER.
   */
  guardHit(kind: HitKind, tool: ToolId): 'block' | 'none' {
    if (this.ko || this.t >= this.windupUntil) return 'none';
    if (kind === 'punch' && tool !== 'boxing' && tool !== 'overkill' && tool !== 'slingshot') { this.fight('block'); return 'block'; }
    return 'none';
  }

  private setMood(m: Mood): void {
    if (m === this.mood) return;
    this.mood = m;
    for (const cb of this.listeners) {
      try { cb(m); } catch (err) { console.error('[avatar] mood listener failed', err); }
    }
  }

  private burst(kind: Parameters<Game['burst']>[0], at: THREE.Vector3): void {
    try { this.game.burst(kind, at); } catch (err) { console.error('[avatar] burst failed', err); }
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
    if (this.t > this.dizzyUntil && this.t > this.scaredUntil && !this.sulking() && !this.ko) {
      this.happyUntil = this.t + BRAIN.happyTime;
      this.burst('sparkle', at);
    }
  }
  noteGrab(): void { this.noteInput(); this.shake = 0; }
  noteDrag(fingerAccel: number): void {
    this.lastInput = this.t;
    this.shake = this.shake * 0.9 + fingerAccel * 0.1;
  }
  noteRelease(speed: number): void {
    this.lastInput = this.t;
    if (this.mood === 'scared') this.scaredUntil = this.t + BRAIN.scaredLinger;
    if (speed > BRAIN.dizzySpeed) this.dizzyUntil = Math.max(this.dizzyUntil, this.t + 0.5);
  }
  noteLand(speed: number, at: THREE.Vector3, own: boolean): void {
    if (speed > 0.9 || own) this.burst('dust', at);
    const spin = this.motor.lastFlightSpin;
    if (!own && !this.ko && (speed > BRAIN.dizzySpeed || spin > BRAIN.dizzySpin)) {
      this.dizzyUntil = this.t + BRAIN.dizzyTime;
      this.happyUntil = -1;
      this.burst('stars', this.head());
    } else if (this.mood === 'happy') {
      this.burst('sparkle', this.head());
    }
  }
  /** A hand hit (or a smash) landed. */
  noteHit(strength: number, kind?: HitKind): void {
    const t = this.t;
    this.lastInput = t;
    this.sleeping = false;
    this.happyUntil = -1;
    this.sulkUntil = t + MOODS.sulkTime;
    // (a smash from being knocked into the wall is not a counter: only a blow you land yourself)
    if (t < this.windupUntil && !this.ko && kind !== 'smash') {
      // COUNTER: caught mid wind-up. It deflates into a dizzy heap.
      this.windupUntil = -1;
      this.countered = true;
      this.angryUntil = -1;
      this.hitTimes.length = 0;
      this.spiralUntil = this.dizzyUntil = t + FIGHT.counterDizzy;
      this.chargeAt = t + this.cooldown();
      this.fight('counter');
      return;
    }
    this.hitTimes.push(t);
    while (this.hitTimes.length > 0 && t - this.hitTimes[0] > MOODS.angryWindow) this.hitTimes.shift();
    if (this.hitTimes.length >= this.temper.angryHits) {
      if (t >= this.angryUntil && this.chargeAt < t) this.chargeAt = t + this.temper.firstDelay;
      this.angryUntil = t + MOODS.angryTime;
    }
    // while angry, hits just make it madder (no hurt interruption)
    if (t >= this.angryUntil) this.hurtUntil = Math.max(this.hurtUntil, t + MOODS.hurtTime * this.temper.hurtScale * (0.6 + strength));
  }
  /** A taser tick: shocked for a moment (refreshed by every tick). */
  noteZap(): void {
    this.lastInput = this.t;
    this.sleeping = false;
    this.happyUntil = this.giggleUntil = -1;
    this.shockedUntil = this.t + MOODS.shockedLinger;
  }
  /** A feather tickle: giggles, and melts anger a little (no damage, not a "hit"). */
  noteTickle(): void {
    const wasAsleep = this.sleeping;
    this.noteInput();
    if (wasAsleep || this.ko) return;
    this.giggleUntil = this.t + TOOLS.giggleTime;
    if (this.angryUntil > this.t) this.angryUntil -= TOOLS.tickleCalm;
    this.hitTimes.shift();
    this.hurtUntil = Math.min(this.hurtUntil, this.t);
  }
  /** Frying pan BONK: spiral-eyed dizziness. */
  noteBonk(): void {
    this.hurtUntil = Math.min(this.hurtUntil, this.t); // straight to the spirals
    this.spiralUntil = this.t + TOOLS.panDizzy;
    this.dizzyUntil = Math.max(this.dizzyUntil, this.t + TOOLS.panDizzy);
  }
  /** Spun round and round by a room gadget (the washer): spiral eyes for `seconds`. */
  noteSpin(seconds: number): void {
    if (this.ko) return;
    this.sleeping = false;
    this.hurtUntil = Math.min(this.hurtUntil, this.t);
    this.spiralUntil = Math.max(this.spiralUntil, this.t + seconds);
    this.dizzyUntil = Math.max(this.dizzyUntil, this.t + seconds);
  }
  /** Bait on the floor at x: if it's idle it wanders over for a look (ignored while it has anything else on its mind). */
  noteLure(x: number): void {
    if (this.ko || this.sleeping || this.mood !== 'idle' || !Number.isFinite(x)) return;
    const B = this.bounds();
    const lim = this.motor.restRadius * 0.5;
    this.wanderX = THREE.MathUtils.clamp(x, B.left + lim, B.right - lim);
    this.lookAround = null;
    this.decideT = 0;
  }
  /** Mallet pancake: skip the squeezed 'hurt' eyes (squished googly eyes read better). */
  noteSquash(): void { this.hurtUntil = Math.min(this.hurtUntil, this.t); }
  setKO(on: boolean): void {
    this.ko = on;
    this.windupUntil = -1;
    if (on) {
      this.sleeping = false;
      this.angryUntil = this.hurtUntil = this.happyUntil = this.dizzyUntil = this.scaredUntil = -1;
      this.shockedUntil = this.giggleUntil = this.spiralUntil = -1;
    }
  }
  /** Fresh start (heal). */
  reset(): void {
    this.setKO(false);
    this.angryUntil = this.hurtUntil = this.happyUntil = this.dizzyUntil = this.scaredUntil = -1;
    this.shockedUntil = this.giggleUntil = this.spiralUntil = -1;
    this.sulkUntil = -1;
    this.windupUntil = this.chargeAt = -1;
    this.countered = false;
    this.hitTimes.length = 0;
    this.damage = 0;
    this.lastInput = this.t;
  }
  private sulking(): boolean { return this.t < this.sulkUntil || this.damage >= MOODS.sulkDamage; }

  wake(): void {
    if (!this.sleeping) return;
    this.sleeping = false;
    this.lastInput = this.t;
    this.motor.hop(0, MOTION.hopUp * 0.9, 0); // startled little hop
  }
  forceSleep(): void {
    this.sleeping = true;
    this.happyUntil = this.dizzyUntil = this.scaredUntil = -1;
  }
  waved(): void { this.waveUntil = this.t + 1.6; this.lastInput = this.t; }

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
    const pointerNear = !!pw && t - this.lastPointerMove < 4 && Math.hypot(pw.x - c[0], pw.y - c[1]) < BRAIN.curiousRadius;

    // --- mood resolution ---
    if (m.grabbed && this.shake > BRAIN.scaredShake) this.scaredUntil = t + BRAIN.scaredLinger;
    if (this.sleeping && m.grabbed) this.wake();
    const wet = this.status?.wet ?? 0;
    let next: Mood;
    if (this.ko) next = 'ko';
    else if (t < this.shockedUntil) next = 'shocked';
    else if (t < this.hurtUntil) next = 'hurt';
    else if (t < this.angryUntil) next = 'angry';
    else if (t < this.scaredUntil) next = 'scared';
    else if (t < this.dizzyUntil && !m.grabbed) next = 'dizzy';
    else if (t < this.giggleUntil) next = 'giggly';
    else if (wet >= TOOLS.soggyWet && !m.grabbed) next = 'soggy';
    else if (t < this.happyUntil) next = 'happy';
    else if (this.sleeping) next = 'sleepy';
    else if (t - this.lastInput > BRAIN.sleepAfter && !m.grabbed) { this.sleeping = true; next = 'sleepy'; }
    else if (pointerNear || m.grabbed) next = 'curious';
    else next = 'idle';
    this.setMood(next);
    // Something else took over (a zap, a grab, a K.O.): the wind-up fizzles.
    if (this.windupUntil > 0 && next !== 'angry') { this.windupUntil = -1; this.fight('cancel'); }

    // --- defaults ---
    m.tone = 1; m.shiver = 0; m.wobble = 0; m.squashBias = 0; m.lean = 0;
    m.breathAmp = MOTION.breathAmp; m.breathPeriod = MOTION.breathPeriod;
    m.walking = false;
    m.rigid = 0;
    this.eyeMode = t < this.waveUntil ? 'happy' : 'normal';
    this.hasLook = false;
    this.hopCooldown -= dt;
    this.fxT -= dt;
    const busy = m.grabbed || m.hopPhase !== 'none' || !m.grounded || m.recovering || m.tilt > 0.3;
    m.limp = this.ko;
    let puff = 0, flush = 0;
    this.stompT -= dt;

    switch (next) {
      case 'ko':
        this.eyeMode = 'ko';
        m.tone = DAMAGE.koTone;
        m.breathAmp = 0;
        break;
      case 'shocked':
        this.eyeMode = 'shocked';
        m.rigid = 1;
        m.breathAmp = 0;
        puff = 0.04 * (0.5 + 0.5 * Math.sin(t * 47)); // hair on end
        break;
      case 'giggly':
        this.eyeMode = 'giggle';
        m.wobble = 0.09; m.shiver = 0.35; // squirming
        m.breathAmp = 0.05; m.breathPeriod = 0.35; // tee-hee-hee
        this.giggleHopT -= dt;
        if (!busy && this.giggleHopT <= 0 && m.groundedTime > 0.15) {
          m.hop((Math.random() - 0.5) * 0.6, MOTION.hopUp * 0.5, 0.2);
          this.giggleHopT = 0.45 + Math.random() * 0.3;
        }
        break;
      case 'soggy':
        this.eyeMode = 'soggy';
        m.squashBias = -0.06; m.tone = 0.85;
        m.breathAmp = 0.02; m.breathPeriod = 3.2;
        m.lean = 0;
        break;
      case 'hurt':
        this.eyeMode = 'hurt';
        m.shiver = 0.25;
        m.tone = 0.85;
        break;
      case 'angry': {
        this.eyeMode = 'angry';
        puff = MOODS.angryPuff; flush = MOODS.angryFlush * (0.75 + 0.25 * Math.sin(t * 9));
        m.breathAmp = 0.05; m.breathPeriod = 0.7; // huffing
        if (pw) { this.look.copy(pw); this.hasLook = true; }
        const dx = pw ? pw.x - c[0] : 0;
        // Fighting back: crouch and shake with rage, then lunge at the glass (unless countered).
        if (this.windupUntil > 0) {
          if (t < this.windupUntil) {
            m.squashBias = -0.16 * Math.min(1, (t - (this.windupUntil - FIGHT.windup)) / 0.25);
            m.shiver = 0.6; m.lean = Math.sign(dx) * MOTION.lean * 0.8; // rears back
            puff = MOODS.angryPuff * 1.6; flush = 1;
            this.angryUntil = Math.max(this.angryUntil, this.windupUntil + 0.6);
            break;
          }
          this.windupUntil = -1;
          this.chargeAt = t + this.cooldown();
          // at the finger (or where it last was), else straight up at the glass
          const tx = pw ? pw.x : this.lastPointer.x < 1e8 ? this.lastPointer.x : c[0];
          const ldx = tx - c[0];
          m.hop(ldx, MOTION.hopUp * FIGHT.lungeUp, Math.min(MOTION.hopForward * FIGHT.lungeForward, Math.abs(ldx)));
          this.stompT = 1.2;
          this.fight('lunge');
          break;
        }
        // (v13) It plants its feet between blows too: a steady beating no longer hides every wind-up.
        // A masher keeps it airborne, so once overdue it squares up mid-air (its guard soaks the taps).
        const ready = !m.grabbed && !m.recovering && ((m.grounded && m.tilt < 0.5) || t > this.chargeAt + FIGHT.overdue);
        if (this.chargeAt > 0 && t >= this.chargeAt && ready && this.damage < FIGHT.maxDamage) {
          this.windupUntil = t + FIGHT.windup;
          this.fight('windup');
          break;
        }
        m.lean = -Math.sign(dx) * MOTION.lean * 1.2; // leans in, chest out
        if (!busy && this.stompT <= 0 && m.groundedTime > 0.2) {
          // defiant: hop toward the hand if it's far, else stomp in place (never onto the hand)
          const d = Math.abs(dx);
          if (pw && d > BRAIN.approachDistance * 1.6) m.hop(dx, MOTION.hopUp * 0.9, Math.min(MOTION.hopForward, (d - BRAIN.approachDistance * 1.3) * 1.2));
          else m.hop(0, MOTION.hopUp * 0.55, 0);
          this.stompT = 0.75 + Math.random() * 0.35;
        }
        break;
      }
      case 'scared':
        this.eyeMode = 'scared';
        m.shiver = m.grabbed ? 0.6 : 1;
        if (pw) { this.look.copy(pw); this.hasLook = true; }
        if (!m.grabbed && !busy && this.hopCooldown <= 0 && pw) this.hopAway(pw);
        break;
      case 'dizzy':
        this.eyeMode = t < this.spiralUntil ? 'spiral' : 'dizzy';
        m.wobble = 0.1 * Math.min(1, (this.dizzyUntil - t) / 1.5);
        if (this.fxT <= 0) { this.fxT = 0.9; this.burst('stars', this.head()); }
        break;
      case 'happy':
        this.eyeMode = 'happy';
        if (!busy && this.hopCooldown <= 0 && m.groundedTime > 0.25) {
          m.hop(0, MOTION.hopUp * 0.75, 0);
          this.hopCooldown = 0.55;
        }
        break;
      case 'sleepy':
        this.eyeMode = 'sleep';
        m.tone = 0.7; m.squashBias = -0.07; m.breathAmp = 0.045; m.breathPeriod = 4.6;
        break;
      case 'curious': {
        if (pw) {
          this.look.copy(pw); this.hasLook = true;
          const dx = pw.x - c[0];
          const d = Math.abs(dx);
          if (d > 0.05) m.lean = -Math.sign(dx) * MOTION.lean;
          if (!m.grabbed && d > BRAIN.approachDistance) this.moveToward(pw.x, d - BRAIN.approachDistance * 0.8);
        }
        break;
      }
      default: {
        // idle: wander / look around / tiny bounce
        this.decideT -= dt;
        if (this.wanderX !== null) {
          const dx = this.wanderX - c[0];
          this.look.set(this.wanderX, c[1] + 0.1, 0); this.hasLook = true;
          if (Math.abs(dx) < 0.15 || this.decideT < -8) { this.wanderX = null; this.decideT = 1.5 + Math.random() * 3; }
          else { m.lean = -Math.sign(dx) * MOTION.lean * 0.6; this.moveToward(this.wanderX, Math.abs(dx)); }
        } else if (this.lookAround) {
          this.look.copy(this.lookAround); this.hasLook = true;
          if (this.decideT <= 0) { this.lookAround = null; this.decideT = 1 + Math.random() * 2; }
        } else if (this.decideT <= 0 && !busy) {
          const r = Math.random();
          const B = this.bounds();
          if (r < 0.5) {
            const lim = m.restRadius + 0.2;
            const x = c[0] + (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * BRAIN.wanderRadius);
            this.wanderX = THREE.MathUtils.clamp(x, B.left + lim, B.right - lim);
            this.decideT = 0;
          } else if (r < 0.8) {
            this.lookAround = new THREE.Vector3(c[0] + (Math.random() - 0.5) * 3, c[1] + (Math.random() - 0.3) * 2, 0);
            this.decideT = 1.5 + Math.random() * 2;
          } else {
            m.hop(0, MOTION.hopUp * 0.6, 0);
            this.decideT = 2 + Math.random() * 3;
          }
        }
      }
    }
    // a pancake stares out wide-eyed
    if ((this.status?.flattened ?? 0) > 0.3 && !this.ko && next !== 'shocked') this.eyeMode = 'scared';
    // wet things shiver whatever their mood (not when knocked out)
    if (wet > 0.15 && !this.ko) m.shiver = Math.max(m.shiver, 0.3 * wet);
    this.puff += (puff - this.puff) * Math.min(1, dt * (next === 'shocked' ? 30 : 6));
    this.flush += (flush - this.flush) * Math.min(1, dt * 6);
    if (next !== 'idle') { this.wanderX = null; this.lookAround = null; }
  }

  private moveToward(x: number, dist: number): void {
    const m = this.motor;
    if (m.tuning.gait === 'waddle') {
      m.walking = true;
      m.moveTargetX = x;
      return;
    }
    if (m.grabbed || m.hopPhase !== 'none' || !m.grounded || m.recovering || m.groundedTime < 0.3 || this.hopCooldown > 0) return;
    const fwd = Math.min(MOTION.hopForward, 0.35 + dist * 1.2);
    m.hop(x - m.com[0], MOTION.hopUp * (0.8 + Math.min(0.25, dist * 0.2)), fwd);
    this.hopCooldown = 0.15;
  }

  private hopAway(from: THREE.Vector3): void {
    const m = this.motor, c = m.com, B = this.bounds();
    let dx = c[0] - from.x || 1;
    const lim = m.restRadius + 0.4;
    if (c[0] + Math.sign(dx) * 0.6 > B.right - lim || c[0] + Math.sign(dx) * 0.6 < B.left + lim) dx = -dx;
    m.hop(dx, MOTION.hopUp, MOTION.hopForward * 0.8);
    this.hopCooldown = 1.2;
  }
}
