/**
 * The avatar's "muscles": drives the Jolt soft body every physics step by writing vertex velocities.
 *
 * Core idea: shape matching toward an *animated goal shape*. Each step we extract the body's
 * rigid frame (COM + rotation) from the lattice and pull every vertex toward
 *   goal_i = com + Rgoal * (S * rest_i + footShift)
 * where Rgoal is the current rotation nudged toward upright / the desired heading (plus waddle,
 * wave and effort wobbles) and S is a volume-preserving squash (breathing, crouch, stretch, landing).
 * The pull is an acceleration with ~zero net force, so it acts like muscle tone: the jelly still
 * jiggles, gets flung and tumbles physically, then wobbles itself back upright.
 * Hops / waddles / spins / pokes / grabs add velocity directly. Every step is guarded against
 * NaN, explosions and leaving the room.
 */
import * as THREE from 'three';
import type { PhysicsWorld } from '../core/contracts';
import { centerOfMass, covariance, extractRotation, rotate, wrapAngle, yawOf } from './frame';
import type { SoftBody } from './softbody';
import { HIT, MOTION, SIM, type BodyTuning } from './tuning';
import { ROOM_COVE_RADIUS, ROOM_HALF } from '../engine/constants';

export type HopPhase = 'none' | 'crouch' | 'air' | 'land';

export interface MotorEvents {
  /** `own` = landing from the creature's own hop (not a fling/fall). */
  onLand?(impactSpeed: number, at: THREE.Vector3, own: boolean): void;
  onReset?(): void;
  /**
   * The body slammed into something (floor / wall / ceiling) on its own: COM velocity changed by
   * `speed` m/s through collisions. `point` = contact side, `dir` = direction the hit pushed it.
   */
  onImpact?(speed: number, point: THREE.Vector3, dir: THREE.Vector3): void;
}

const ROOM_LIMIT = 3.6;
const UP = new THREE.Vector3(0, 1, 0);

export class Motor {
  readonly sb: SoftBody;
  readonly rest: Float32Array;          // rest offsets from rest COM (m), stride 3
  readonly restBottom: number;          // lowest rest y offset (negative)
  readonly restTop: number;
  readonly restRadius: number;          // horizontal radius
  readonly tuning: BodyTuning;
  readonly events: MotorEvents = {};

  // --- sensed state (valid after each step) ---
  readonly com = new Float64Array(3);
  readonly comVel = new Float64Array(3);
  readonly accel = new THREE.Vector3();   // COM acceleration (m/s^2), smoothed
  readonly q = new Float64Array([0, 0, 0, 1]);
  readonly omega = new THREE.Vector3();   // angular velocity (rad/s)
  grounded = false;
  groundedTime = 0;
  airTime = 0;
  tilt = 0;                               // radians away from upright
  yaw = 0;
  /** Largest downward speed seen during the current flight. */
  private fallSpeed = 0;
  private airSpin = 0;
  private spinSmooth = 0;
  /** Max |omega| during the last flight (for dizziness). */
  lastFlightSpin = 0;
  lastImpact = 0;

  // --- commands / animation state ---
  heading = 0;                            // desired yaw
  faceHeading = true;
  moveTarget: THREE.Vector3 | null = null;
  walking = false;
  hopPhase: HopPhase = 'none';
  private hopTimer = 0;
  private hopDir = new THREE.Vector3();
  private hopUp = 0;
  private hopFwd = 0;
  private hopSpin = 0;
  private hopAirT = 0;
  private landT = 0;
  squash = 1;
  private squashV = 0;
  /** Extra squash target offset from the brain (e.g. slump when sleeping). */
  squashBias = 0;
  breathAmp: number = MOTION.breathAmp;
  breathPeriod: number = MOTION.breathPeriod;
  /** 0..1 muscle tone multiplier (sleep = floppier). */
  tone = 1;
  shiver = 0;
  wobble = 0;                             // extra roll wobble amplitude (dizzy)
  private waveT = 0;
  private spinT = 0;
  private walkPhase = 0;
  recovering = false;
  private recoverT = 0;
  time = 0;

  // grab
  private grabVerts: number[] = [];
  private grabW: number[] = [];
  private grabOff: number[] = [];
  readonly grabTarget = new THREE.Vector3();
  readonly fingerVel = new THREE.Vector3();
  grabbed = false;
  private pokes: { p: THREE.Vector3; d: THREE.Vector3; s: number }[] = [];
  private hits: { p: THREE.Vector3; d: THREE.Vector3; s: number }[] = [];
  /** Knocked out: no muscles to stand up / hop (still a throwable jelly). */
  limp = false;
  // smash detection: COM velocity after our own writes, and a short leaky sum of collision dv
  private readonly postComVel = new Float64Array(3);
  private readonly impAcc = new THREE.Vector3();
  private readonly impDir = new THREE.Vector3();
  private readonly impPoint = new THREE.Vector3();
  private impArmed = 0;
  private impBest = 0;
  private impCool: number = HIT.smashGrace;
  impacts = 0;
  private pendingRelease: THREE.Vector3 | null = null;

  private readonly lastSafe = new THREE.Vector3(0, 0, 0);
  private readonly prevQ = new Float64Array([0, 0, 0, 1]);
  private readonly prevComVel = new Float64Array(3);
  private readonly A = new Float64Array(9);
  private readonly t3 = [0, 0, 0];
  private readonly qCur = new THREE.Quaternion();
  private readonly qGoal = new THREE.Quaternion();
  private readonly qTmp = new THREE.Quaternion();
  private readonly qTmp2 = new THREE.Quaternion();
  private readonly vTmp = new THREE.Vector3();
  private readonly vTmp2 = new THREE.Vector3();
  private readonly gq = new Float64Array(4);
  private readonly e3 = [0, 0, 0];
  /** Smoothed normalized deviation from the rigid rest shape (0 = perfect). */
  shapeError = 0;
  private tangleT = 0;
  private untangleT = 0;
  private popT = 0;
  private stuckT = 0;
  pops = 0;
  private readonly popQ = new Float64Array([0, 0, 0, 1]);
  untangles = 0;
  private unsub: () => void;
  resets = 0;

  constructor(physics: PhysicsWorld, sb: SoftBody, rest: Float32Array, tuning: BodyTuning) {
    this.sb = sb;
    this.rest = rest;
    this.tuning = tuning;
    let mn = Infinity, mx = -Infinity, r = 0;
    for (let i = 0; i < sb.n; i++) {
      mn = Math.min(mn, rest[i * 3 + 1]); mx = Math.max(mx, rest[i * 3 + 1]);
      r = Math.max(r, Math.hypot(rest[i * 3], rest[i * 3 + 2]));
    }
    this.restBottom = mn; this.restTop = mx; this.restRadius = r;
    this.unsub = physics.onPreStep((dt) => this.step(dt));
    sb.read();
    centerOfMass(sb.pos, sb.mass, sb.n, this.com);
    this.lastSafe.set(this.com[0], this.com[1], this.com[2]);
  }

  // ------------------------------------------------------------------ commands
  hop(dirX: number, dirZ: number, up: number = MOTION.hopUp, fwd: number = MOTION.hopForward, spin = 0): boolean {
    if (this.hopPhase !== 'none' || this.grabbed || this.limp || this.tilt > 0.35 || this.popT > 0) return false;
    const l = Math.hypot(dirX, dirZ);
    this.hopDir.set(l > 1e-6 ? dirX / l : 0, 0, l > 1e-6 ? dirZ / l : 0);
    this.hopUp = up; this.hopFwd = l > 1e-6 ? fwd : 0; this.hopSpin = spin;
    this.hopPhase = 'crouch';
    this.hopTimer = MOTION.crouchTime * (up > MOTION.hopUp ? 1.5 : 1);
    return true;
  }
  /**
   * Blend the lattice back to the upright rest shape (facing the current yaw). The target is fixed
   * for the whole pop: an inside-out body has no well-defined rotation to chase.
   */
  private startPop(): void {
    this.popT = MOTION.popTime;
    this.pops++;
    const h = this.yaw;
    this.popQ[0] = 0; this.popQ[1] = Math.sin(h / 2); this.popQ[2] = 0; this.popQ[3] = Math.cos(h / 2);
  }
  private startLand(): void { this.hopPhase = 'land'; this.landT = MOTION.landTime; }
  wave(): void { this.waveT = 1.5; }
  spin(): void {
    this.spinT = 1.2;
    if (this.grounded) this.hop(0, 0, MOTION.hopUp * 1.1, 0, 13);
    else this.hopSpin = 13;
  }
  /** Queue a poke impulse at a world point along a direction. */
  poke(p: THREE.Vector3, dir: THREE.Vector3, strength = 1): void {
    if (this.pokes.length < 8) this.pokes.push({ p: p.clone(), d: dir.clone().normalize(), s: strength });
  }

  /** Queue a punch / slap impulse: whole-body shove + local dent + lift, applied next step. */
  hit(p: THREE.Vector3, dir: THREE.Vector3, strength: number): void {
    if (!Number.isFinite(p.x + p.y + p.z + dir.x + dir.y + dir.z + strength)) return;
    if (this.hits.length < 8) this.hits.push({ p: p.clone(), d: dir.clone().normalize(), s: Math.max(0, Math.min(1, strength)) });
  }

  beginGrab(hit: THREE.Vector3): void {
    // The finger holds a soft patch: every vertex within ~a body radius of the touch point is
    // pulled, weighted by a gaussian falloff. Surface lattice vertices are light (sparse cells),
    // so a broad patch is needed to actually carry the body; the falloff keeps the stretch visible.
    const sb = this.sb, n = sb.n;
    const size = Math.max(this.restRadius, (this.restTop - this.restBottom) * 0.5);
    const R = size * MOTION.grabRadius;
    this.grabVerts = []; this.grabW = []; this.grabOff = [];
    let nearest = -1, nd = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = sb.pos[i * 3] - hit.x, dy = sb.pos[i * 3 + 1] - hit.y, dz = sb.pos[i * 3 + 2] - hit.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < nd) { nd = d; nearest = i; }
      const w = Math.exp(-((d / R) ** 2));
      if (w < 0.04) continue;
      this.grabVerts.push(i);
      this.grabW.push(w);
      this.grabOff.push(dx, dy, dz);
    }
    if (this.grabVerts.length === 0 && nearest >= 0) {
      this.grabVerts.push(nearest); this.grabW.push(1);
      this.grabOff.push(sb.pos[nearest * 3] - hit.x, sb.pos[nearest * 3 + 1] - hit.y, sb.pos[nearest * 3 + 2] - hit.z);
    }
    this.grabTarget.copy(hit);
    this.fingerVel.set(0, 0, 0);
    this.grabbed = true;
    this.hopPhase = 'none';
  }
  moveGrab(target: THREE.Vector3, fingerVel: THREE.Vector3): void {
    this.grabTarget.copy(target);
    this.fingerVel.copy(fingerVel);
  }
  endGrab(velocity: THREE.Vector3): void {
    this.grabbed = false;
    const v = velocity.clone();
    if (!Number.isFinite(v.x + v.y + v.z)) v.set(0, 0, 0);
    if (v.length() > MOTION.maxReleaseSpeed) v.setLength(MOTION.maxReleaseSpeed);
    this.pendingRelease = v;
  }

  /** Teleport the creature (upright, facing +Z rotated by yaw) with its COM at `com`. */
  teleport(com: THREE.Vector3, yaw = 0): void {
    const sb = this.sb;
    const y = Math.max(com.y, -this.restBottom + 0.01);
    const offs = new Float32Array(sb.n * 3);
    const qy = new Float64Array([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
    for (let i = 0; i < sb.n; i++) {
      rotate(qy, this.rest[i * 3], this.rest[i * 3 + 1], this.rest[i * 3 + 2], this.t3);
      offs[i * 3] = this.t3[0]; offs[i * 3 + 1] = this.t3[1]; offs[i * 3 + 2] = this.t3[2];
    }
    sb.teleport({ x: com.x, y, z: com.z }, offs);
    this.q.set(qy); this.prevQ.set(qy);
    this.heading = yaw;
    this.comVel.fill(0); this.prevComVel.fill(0);
    this.hopPhase = 'none'; this.squash = 1; this.squashV = 0;
    this.grabbed = false; this.pendingRelease = null; this.pokes.length = 0; this.hits.length = 0;
    this.postComVel.fill(0); this.impAcc.set(0, 0, 0); this.impArmed = 0; this.impCool = HIT.smashGrace;
    this.lastSafe.set(com.x, y, com.z);
    sb.read();
    centerOfMass(sb.pos, sb.mass, sb.n, this.com);
  }

  // ------------------------------------------------------------------ the step
  private step(dt: number): void {
    const sb = this.sb, n = sb.n, pos = sb.pos, vel = sb.vel, mass = sb.mass;
    this.time += dt;
    sb.read();

    // --- safety: NaN / escaped ---
    let finite = true;
    for (let i = 0; i < n * 3; i++) if (!Number.isFinite(pos[i]) || !Number.isFinite(vel[i])) { finite = false; break; }
    if (finite) centerOfMass(pos, mass, n, this.com);
    const c = this.com;
    if (!finite || Math.abs(c[0]) > ROOM_LIMIT || Math.abs(c[2]) > ROOM_LIMIT || c[1] < -0.5 || c[1] > 6) {
      this.resets++;
      const safe = finite && Math.abs(this.lastSafe.x) < ROOM_LIMIT ? this.lastSafe : this.vTmp.set(0, 0, 0);
      this.teleport(this.vTmp2.set(safe.x * 0.8, -this.restBottom + 0.3, safe.z * 0.8));
      this.events.onReset?.();
      return;
    }

    // --- sense: COM velocity, rotation, angular velocity, contact ---
    let vx = 0, vy = 0, vz = 0, m = 0;
    for (let i = 0; i < n; i++) { const w = mass[i]; vx += vel[i * 3] * w; vy += vel[i * 3 + 1] * w; vz += vel[i * 3 + 2] * w; m += w; }
    this.prevComVel.set(this.comVel);
    this.comVel[0] = vx / m; this.comVel[1] = vy / m; this.comVel[2] = vz / m;
    this.accel.x += ((this.comVel[0] - this.prevComVel[0]) / dt - this.accel.x) * 0.5;
    this.accel.y += ((this.comVel[1] - this.prevComVel[1]) / dt - this.accel.y) * 0.5;
    this.accel.z += ((this.comVel[2] - this.prevComVel[2]) / dt - this.accel.z) * 0.5;

    // --- smash detection: velocity change caused by collisions only (gravity and our writes removed) ---
    this.impAcc.multiplyScalar(0.6);
    this.impAcc.x += this.comVel[0] - this.postComVel[0];
    this.impAcc.y += this.comVel[1] - this.postComVel[1] + 9.81 * dt;
    this.impAcc.z += this.comVel[2] - this.postComVel[2];
    if (this.impCool > 0) this.impCool -= dt;
    const impMag = this.impAcc.length();
    if (this.impArmed > 0) {
      if (impMag > this.impBest) { this.impBest = impMag; this.impDir.copy(this.impAcc).divideScalar(impMag); }
      if (--this.impArmed === 0) this.fireImpact(pos, n);
    } else if (impMag > HIT.smashMinSpeed && this.impCool <= 0) {
      this.impArmed = 3; this.impBest = impMag; this.impDir.copy(this.impAcc).divideScalar(impMag);
    }

    this.prevQ.set(this.q);
    covariance(pos, this.rest, mass, n, c, this.A);
    extractRotation(this.A, this.q, 6);
    this.qCur.set(this.q[0], this.q[1], this.q[2], this.q[3]);
    // omega from dq = q * conj(prevQ)
    this.qTmp.set(-this.prevQ[0], -this.prevQ[1], -this.prevQ[2], this.prevQ[3]).premultiply(this.qCur);
    if (this.qTmp.w < 0) { this.qTmp.x *= -1; this.qTmp.y *= -1; this.qTmp.z *= -1; this.qTmp.w *= -1; }
    const sHalf = Math.hypot(this.qTmp.x, this.qTmp.y, this.qTmp.z);
    const ang = 2 * Math.atan2(sHalf, this.qTmp.w);
    if (sHalf > 1e-8) this.omega.set(this.qTmp.x, this.qTmp.y, this.qTmp.z).multiplyScalar(ang / sHalf / dt);
    else this.omega.set(0, 0, 0);

    rotate(this.q, 0, 1, 0, this.t3);
    this.tilt = Math.acos(Math.max(-1, Math.min(1, this.t3[1])));
    this.yaw = yawOf(this.q);

    let touching = false;
    for (let i = 0; i < n; i++) {
      if (pos[i * 3 + 1] > c[1]) continue;
      if (sb.contact[i] !== 0) { touching = true; break; }
    }
    const wasGrounded = this.grounded;
    this.grounded = touching && !this.grabbed;
    if (this.hopPhase === 'air') {
      this.hopAirT += dt;
      // Landed from our own hop (covers tiny hops that never leave contact for long).
      if (this.grounded && this.hopAirT > 0.15 && this.comVel[1] <= 0.05 && wasGrounded) this.startLand();
    } else if (this.hopPhase === 'land') {
      this.landT -= dt;
      if (this.landT <= 0 || this.grabbed) this.hopPhase = 'none';
    }
    if (this.grounded) {
      this.groundedTime += dt;
      if (!wasGrounded && this.airTime > 0.12) {
        this.lastImpact = this.fallSpeed;
        this.lastFlightSpin = this.airSpin;
        this.squashV += MOTION.landKick * Math.min(1.4, this.fallSpeed / 3.2);
        const own = this.hopPhase === 'air';
        if (own) this.startLand();
        this.events.onLand?.(this.fallSpeed, this.vTmp.set(c[0], 0.02, c[2]), own);
      }
      this.airTime = 0; this.fallSpeed = 0; this.airSpin = 0;
    } else {
      this.airTime += dt; this.groundedTime = 0;
      this.fallSpeed = Math.max(this.fallSpeed, -this.comVel[1]);
      this.spinSmooth += (this.omega.length() - this.spinSmooth) * 0.25;
      this.airSpin = Math.max(this.airSpin, this.spinSmooth);
      if (this.hopPhase === 'air' && this.airTime > 2.5) this.hopPhase = 'none';
      if (this.hopPhase === 'land') this.hopPhase = 'air';
    }
    if (this.grounded && this.tilt < 0.5) this.lastSafe.set(c[0], c[1], c[2]);

    // --- squash spring ---
    let sTarget = 1 + this.squashBias + this.breathAmp * Math.sin((this.time * 2 * Math.PI) / this.breathPeriod);
    if (this.hopPhase === 'crouch') sTarget = MOTION.crouchSquash - (this.hopUp > MOTION.hopUp ? 0.06 : 0);
    else if (this.hopPhase === 'air' && this.comVel[1] > 0) sTarget = MOTION.airStretch;
    if (this.recovering) sTarget += 0.05 * Math.sin(this.time * 11);
    if (this.walking && this.grounded) sTarget += 0.035 * Math.abs(Math.sin(this.walkPhase));
    this.squashV += (MOTION.squashK * (sTarget - this.squash) - MOTION.squashD * this.squashV) * dt;
    this.squash = Math.max(0.55, Math.min(1.45, this.squash + this.squashV * dt));

    // --- hop state machine ---
    let launch = false;
    if (this.hopPhase === 'crouch') {
      this.hopTimer -= dt;
      if (this.hopTimer <= 0 && this.grounded) { launch = true; this.hopPhase = 'air'; this.airTime = 0; this.hopAirT = 0; }
      else if (this.hopTimer < -0.4) this.hopPhase = 'none';
    }

    // --- goal rotation ---
    const t = this.time;
    this.qGoal.copy(this.qCur);
    const settled = this.grounded && this.groundedTime > 0.18 && Math.hypot(this.omega.x, this.omega.z) < 6;
    this.recovering = false;
    // Own hops keep their attitude in the air (cartoon air control); flings tumble freely.
    const selfHop = this.hopPhase !== 'none';
    if (this.grabbed) {
      // Dangling: gently keep upright-ish and turned toward `heading` (the brain points it at the player).
      this.gq[0] = this.qCur.x; this.gq[1] = this.qCur.y; this.gq[2] = this.qCur.z; this.gq[3] = this.qCur.w;
      const dy = wrapAngle(this.heading - yawOf(this.gq));
      this.vTmp.set(this.t3[0], this.t3[1], this.t3[2]);
      this.qTmp.setFromUnitVectors(this.vTmp, UP).multiply(this.qCur);
      this.qTmp.premultiply(this.qTmp2.setFromAxisAngle(UP, dy));
      this.qGoal.rotateTowards(this.qTmp, MOTION.grabAttitudeLead);
    } else if (this.limp) {
      // knocked out: no attitude control at all
    } else if (settled || selfHop) {
      // Upright: rotate current up onto world up, then turn toward heading.
      this.vTmp.set(this.t3[0], this.t3[1], this.t3[2]);
      this.qTmp.setFromUnitVectors(this.vTmp, UP);
      const upright = this.qTmp.multiply(this.qCur); // qTmp now = upright version of current
      if (this.faceHeading && this.spinT <= 0) {
        this.gq[0] = upright.x; this.gq[1] = upright.y; this.gq[2] = upright.z; this.gq[3] = upright.w;
        const curYaw = yawOf(this.gq);
        const dy = Math.max(-MOTION.turnLead, Math.min(MOTION.turnLead, wrapAngle(this.heading - curYaw)));
        upright.premultiply(this.qTmp2.setFromAxisAngle(UP, dy));
      }
      if (this.tilt > 0.3 && settled) {
        this.recovering = true;
        this.recoverT += dt;
        // visible effort: wobble around the forward axis while getting up
        rotate(this.q, 0, 0, 1, this.t3);
        this.vTmp.set(this.t3[0], this.t3[1], this.t3[2]);
        upright.premultiply(this.qTmp2.setFromAxisAngle(this.vTmp, MOTION.effortWobble * Math.sin(t * 9)));
      } else this.recoverT = 0;
      const lead = MOTION.uprightLead * this.tuning.uprightGain * (1 + Math.min(1.5, this.recoverT * 0.9));
      this.qGoal.rotateTowards(upright, lead);
    }
    // Local animation tilts (roll around the body's forward axis, pitch around its right axis).
    let roll = 0, pitch = 0;
    if (this.waveT > 0) { this.waveT -= dt; roll += 0.32 * Math.sin(this.waveT * 2 * Math.PI * 1.6) * Math.min(1, this.waveT * 2); }
    if (this.walking && this.grounded) {
      this.walkPhase += dt * MOTION.waddleFreq * 2 * Math.PI;
      roll += MOTION.waddleRoll * Math.sin(this.walkPhase);
      pitch += 0.12;
    }
    if (this.wobble > 0) { roll += this.wobble * Math.sin(t * 5.5); pitch += this.wobble * 0.6 * Math.cos(t * 4.3); }
    if (this.shiver > 0) roll += this.shiver * 0.06 * Math.sin(t * 61);
    if ((roll !== 0 || pitch !== 0) && !this.grabbed) {
      this.qTmp.setFromEuler(this.eul.set(pitch, 0, roll, 'YXZ'));
      this.qGoal.multiply(this.qTmp);
    }
    if (this.spinT > 0) this.spinT -= dt;
    this.gq[0] = this.qGoal.x; this.gq[1] = this.qGoal.y; this.gq[2] = this.qGoal.z; this.gq[3] = this.qGoal.w;

    // --- apply shape goal ---
    const s = this.squash, sxz = 1 / Math.sqrt(s);
    const foot = this.grounded ? this.restBottom * (1 - s) : 0;
    let k = this.tuning.shapeStiffness * this.tone;
    if (this.grabbed) k *= 0.45;
    else if (!this.grounded && !selfHop) k *= 0.85;
    if (this.recovering) k *= 1.25;
    if (this.untangleT > 0) k = Math.max(k, this.tuning.shapeStiffness * MOTION.untangleBoost);
    const damp = this.tuning.shapeDamping;
    // Limp (KO): the rotation estimate of a floppy body is noisy, so damp relative to the COM only.
    const ox = this.limp ? 0 : this.omega.x, oy = this.limp ? 0 : this.omega.y, oz = this.limp ? 0 : this.omega.z;
    const cvx = this.comVel[0], cvy = this.comVel[1], cvz = this.comVel[2];
    const g = this.t3, e = this.e3;
    let err = 0, norm = 0;
    for (let i = 0; i < n; i++) {
      const r0 = this.rest[i * 3], r1 = this.rest[i * 3 + 1], r2 = this.rest[i * 3 + 2];
      rotate(this.gq, r0 * sxz, r1 * s + foot, r2 * sxz, g);
      const ix = i * 3;
      const rx = pos[ix] - c[0], ry = pos[ix + 1] - c[1], rz = pos[ix + 2] - c[2];
      // deviation from the rigidly rotated rest shape (tangle detector)
      rotate(this.q, r0, r1, r2, e);
      err += mass[i] * ((rx - e[0]) ** 2 + (ry - e[1]) ** 2 + (rz - e[2]) ** 2);
      norm += mass[i] * (r0 * r0 + r1 * r1 + r2 * r2);
      // rigid velocity at this vertex
      const rvx = cvx + oy * rz - oz * ry, rvy = cvy + oz * rx - ox * rz, rvz = cvz + ox * ry - oy * rx;
      vel[ix] += (k * (c[0] + g[0] - pos[ix]) - damp * (vel[ix] - rvx)) * dt;
      vel[ix + 1] += (k * (c[1] + g[1] - pos[ix + 1]) - damp * (vel[ix + 1] - rvy)) * dt;
      vel[ix + 2] += (k * (c[2] + g[2] - pos[ix + 2]) - damp * (vel[ix + 2] - rvz)) * dt;
    }

    this.shapeError += (err / Math.max(1e-9, norm) - this.shapeError) * 0.1;
    // A soft body can fold into itself after a violent fling (inverted cells = a local minimum the
    // jelly cannot leave). If it stays badly deformed, briefly tense every muscle to pop it back.
    const slow = Math.hypot(cvx, cvy, cvz) < 1;
    const severe = this.shapeError > MOTION.popError;
    if (this.shapeError > MOTION.tangleError && !this.grabbed && (slow || severe) && this.popT <= 0) this.tangleT += dt; else this.tangleT = 0;
    if (this.tangleT > (severe ? 0.2 : 0.5)) {
      this.tangleT = 0; this.untangles++;
      // Mildly folded: tense up. Inside-out (mirrored cells; muscles alone can't undo that): "pop"
      // back into shape by blending vertex positions to the rigidly rotated rest shape.
      if (this.shapeError > MOTION.popError) this.startPop();
      else this.untangleT = MOTION.untangleTime;
    }
    // Watchdog: if muscles somehow can't get it up (wedged, odd shapes), hop-pop upright.
    // (speed-based, not contact-based: wedged in a wall cove it may not count as "grounded")
    const still = Math.hypot(cvx, cvy, cvz) < 0.5;
    if (still && !this.grabbed && !this.limp && this.tilt > 0.35 && this.popT <= 0 && this.hopPhase === 'none') this.stuckT += dt; else this.stuckT = 0;
    if (this.stuckT > MOTION.stuckPopAfter) { this.stuckT = 0; this.startPop(); }
    if (this.untangleT > 0) this.untangleT -= dt;
    if (this.popT > 0) {
      this.popT -= dt;
      const f = MOTION.popRate;
      // lift the whole goal so no vertex ends up below the floor (never flatten into it)
      let lift = 0;
      // and ease it off the walls (the curved coves) so the upright shape has room
      const lim = ROOM_HALF - ROOM_COVE_RADIUS * 0.6 - this.restRadius;
      const tx = Math.max(-lim, Math.min(lim, c[0])), tz = Math.max(-lim, Math.min(lim, c[2]));
      for (let i = 0; i < n; i++) {
        rotate(this.popQ, this.rest[i * 3], this.rest[i * 3 + 1], this.rest[i * 3 + 2], e);
        lift = Math.max(lift, SIM.vertexRadius + 0.002 - (c[1] + e[1]));
      }
      for (let i = 0; i < n; i++) {
        rotate(this.popQ, this.rest[i * 3], this.rest[i * 3 + 1], this.rest[i * 3 + 2], e);
        const ix = i * 3;
        pos[ix] += (tx + e[0] - pos[ix]) * f;
        pos[ix + 1] += (c[1] + e[1] + lift - pos[ix + 1]) * f;
        pos[ix + 2] += (tz + e[2] - pos[ix + 2]) * f;
        vel[ix] = cvx; vel[ix + 1] = cvy; vel[ix + 2] = cvz;
      }
      sb.writePositions();
      if (this.popT <= 0) { this.shapeError = 0; this.q.set(this.popQ); this.squashV += MOTION.landKick * 0.6; }
    }

    // --- sticking the landing of our own hops: feet grip, horizontal speed bleeds off ---
    if (this.hopPhase === 'land' && this.grounded) {
      const br = Math.min(1, MOTION.landBrake * dt);
      const bx = -cvx * br, bz = -cvz * br;
      for (let i = 0; i < n; i++) { vel[i * 3] += bx; vel[i * 3 + 2] += bz; }
    }

    // --- rolling resistance: a jelly on the floor doesn't roll like a marble ---
    if (this.grounded && !this.grabbed && this.spinT <= 0 && !this.limp) {
      const rr = Math.min(1, MOTION.rollDamping * dt);
      // damp rolling (horizontal axes) strongly and yaw spin gently
      const hx = ox * rr, hz = oz * rr, hy = oy * Math.min(1, MOTION.spinDamping * dt);
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        const rx = pos[ix] - c[0], ry = pos[ix + 1] - c[1], rz = pos[ix + 2] - c[2];
        // -(h x r) with h = (hx, hy, hz)
        vel[ix] -= hy * rz - hz * ry; vel[ix + 1] -= hz * rx - hx * rz; vel[ix + 2] -= hx * ry - hy * rx;
      }
    }

    // --- spin governor: cartoon bodies tumble, they don't turn into tops (skip while limp: noisy omega) ---
    if (!this.limp && !this.grabbed && this.spinT <= 0) {
      const w = Math.hypot(ox, oy, oz);
      const air = this.grounded ? 0 : MOTION.airSpinDamping * dt;
      const f = Math.max(air, w > MOTION.maxSpin ? 1 - MOTION.maxSpin / w : 0);
      if (f > 0) {
        const hx = ox * f, hy = oy * f, hz = oz * f;
        for (let i = 0; i < n; i++) {
          const ix = i * 3;
          const rx = pos[ix] - c[0], ry = pos[ix + 1] - c[1], rz = pos[ix + 2] - c[2];
          vel[ix] -= hy * rz - hz * ry; vel[ix + 1] -= hz * rx - hx * rz; vel[ix + 2] -= hx * ry - hy * rx;
        }
      }
    }

    // --- locomotion ---
    if (launch) {
      const lx = this.hopDir.x * this.hopFwd, lz = this.hopDir.z * this.hopFwd;
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        vel[ix] += lx - cvx; vel[ix + 1] += this.hopUp - Math.max(0, cvy); vel[ix + 2] += lz - cvz;
        if (this.hopSpin !== 0) {
          const rx = pos[ix] - c[0], rz = pos[ix + 2] - c[2];
          vel[ix] += -this.hopSpin * rz * 0.5; vel[ix + 2] += this.hopSpin * rx * 0.5;
        }
      }
      this.hopSpin = 0;
    } else if (this.hopPhase === 'air' && this.hopSpin !== 0) {
      for (let i = 0; i < n; i++) {
        const ix = i * 3, rx = pos[ix] - c[0], rz = pos[ix + 2] - c[2];
        vel[ix] += -this.hopSpin * rz * 0.5; vel[ix + 2] += this.hopSpin * rx * 0.5;
      }
      this.hopSpin = 0;
    }
    if (this.walking && this.grounded && this.moveTarget && !this.recovering) {
      const dx = this.moveTarget.x - c[0], dz = this.moveTarget.z - c[2];
      const dl = Math.hypot(dx, dz);
      if (dl > 0.05) {
        // only push while roughly facing the target (turn first, then waddle)
        const facing = Math.cos(wrapAngle(Math.atan2(dx, dz) - this.yaw));
        const sp = MOTION.waddleSpeed * Math.max(0, facing) * (0.55 + 0.45 * Math.abs(Math.sin(this.walkPhase))) * Math.min(1, dl / 0.3);
        const dvx = ((dx / dl) * sp - cvx) * Math.min(1, 8 * dt), dvz = ((dz / dl) * sp - cvz) * Math.min(1, 8 * dt);
        for (let i = 0; i < n; i++) { vel[i * 3] += dvx; vel[i * 3 + 2] += dvz; }
      }
    }

    // --- grab spring ---
    if (this.grabbed) {
      const tg = this.grabTarget, fv = this.fingerVel;
      for (let j = 0; j < this.grabVerts.length; j++) {
        const i = this.grabVerts[j], ix = i * 3, w = this.grabW[j] * MOTION.grabMix;
        let dx = (tg.x + this.grabOff[j * 3] - pos[ix]) * MOTION.grabK + fv.x;
        let dy = (tg.y + this.grabOff[j * 3 + 1] - pos[ix + 1]) * MOTION.grabK + fv.y;
        let dz = (tg.z + this.grabOff[j * 3 + 2] - pos[ix + 2]) * MOTION.grabK + fv.z;
        const l = Math.hypot(dx, dy, dz);
        if (l > MOTION.grabMaxSpeed) { const f = MOTION.grabMaxSpeed / l; dx *= f; dy *= f; dz *= f; }
        vel[ix] += (dx - vel[ix]) * w; vel[ix + 1] += (dy - vel[ix + 1]) * w; vel[ix + 2] += (dz - vel[ix + 2]) * w;
      }
      // a little gravity compensation so it dangles but doesn't sag forever
      for (let i = 0; i < n; i++) vel[i * 3 + 1] += 9.81 * 0.35 * dt;
    }
    if (this.pendingRelease) {
      const rv = this.pendingRelease, f = MOTION.releaseCarry;
      for (let i = 0; i < n; i++) {
        vel[i * 3] += (rv.x - cvx) * f; vel[i * 3 + 1] += (rv.y - cvy) * f; vel[i * 3 + 2] += (rv.z - cvz) * f;
      }
      this.pendingRelease = null;
    }

    // --- pokes ---
    for (const pk of this.pokes) {
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        const d = Math.hypot(pos[ix] - pk.p.x, pos[ix + 1] - pk.p.y, pos[ix + 2] - pk.p.z);
        const f = Math.max(0, 1 - d / (MOTION.pokeRadius * 1.6));
        const sp = MOTION.pokeSpeed * pk.s * (0.25 + f * f * 1.6);
        vel[ix] += pk.d.x * sp; vel[ix + 1] += pk.d.y * sp + 0.6 * pk.s; vel[ix + 2] += pk.d.z * sp;
      }
    }
    this.pokes.length = 0;

    // --- punches / slaps ---
    if (this.hits.length > 0) {
      const size = Math.max(this.restRadius, (this.restTop - this.restBottom) * 0.5);
      const R = size * HIT.radius;
      let maxS = 0;
      for (const h of this.hits) {
        maxS = Math.max(maxS, h.s);
        const gl = h.s * HIT.global, lo = h.s * HIT.local, lift = h.s * HIT.lift;
        for (let i = 0; i < n; i++) {
          const ix = i * 3;
          const d2 = ((pos[ix] - h.p.x) ** 2 + (pos[ix + 1] - h.p.y) ** 2 + (pos[ix + 2] - h.p.z) ** 2) / (R * R);
          const sp = gl + lo * Math.exp(-d2);
          vel[ix] += h.d.x * sp; vel[ix + 1] += h.d.y * sp + lift; vel[ix + 2] += h.d.z * sp;
        }
      }
      this.hits.length = 0;
      this.squashV += HIT.squashKick * maxS;
      if (!this.grabbed) this.hopPhase = 'none';
      this.stuckT = 0;
    }

    // --- shiver (scared) ---
    if (this.shiver > 0) {
      for (let i = 0; i < n; i++) {
        vel[i * 3] += (Math.random() - 0.5) * this.shiver * 0.5;
        vel[i * 3 + 2] += (Math.random() - 0.5) * this.shiver * 0.5;
      }
    }

    // --- clamps ---
    const maxRel = SIM.maxRelSpeed, maxV = SIM.maxSpeed;
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      let dx = vel[ix] - cvx, dy = vel[ix + 1] - cvy, dz = vel[ix + 2] - cvz;
      const rl = Math.hypot(dx, dy, dz);
      if (rl > maxRel) { const f = maxRel / rl; dx *= f; dy *= f; dz *= f; vel[ix] = cvx + dx; vel[ix + 1] = cvy + dy; vel[ix + 2] = cvz + dz; }
      const l = Math.hypot(vel[ix], vel[ix + 1], vel[ix + 2]);
      if (l > maxV) { const f = maxV / l; vel[ix] *= f; vel[ix + 1] *= f; vel[ix + 2] *= f; }
      if (!Number.isFinite(l)) { vel[ix] = 0; vel[ix + 1] = 0; vel[ix + 2] = 0; }
    }
    sb.writeVelocities();
    let px = 0, py = 0, pz = 0;
    for (let i = 0; i < n; i++) { const w = mass[i]; px += vel[i * 3] * w; py += vel[i * 3 + 1] * w; pz += vel[i * 3 + 2] * w; }
    this.postComVel[0] = px / m; this.postComVel[1] = py / m; this.postComVel[2] = pz / m;
  }

  private fireImpact(pos: Float32Array, n: number): void {
    this.impCool = HIT.smashCooldown;
    this.impacts++;
    // contact side: the vertex furthest along -dir from the COM
    const c = this.com, d = this.impDir;
    let best = -Infinity, bi = 0;
    for (let i = 0; i < n; i++) {
      const s = -((pos[i * 3] - c[0]) * d.x + (pos[i * 3 + 1] - c[1]) * d.y + (pos[i * 3 + 2] - c[2]) * d.z);
      if (s > best) { best = s; bi = i; }
    }
    this.impPoint.set(pos[bi * 3], pos[bi * 3 + 1], pos[bi * 3 + 2]);
    this.squashV += HIT.squashKick * Math.min(1, this.impBest / HIT.smashFullSpeed);
    this.events.onImpact?.(this.impBest, this.impPoint, this.impDir);
  }

  private readonly eul = new THREE.Euler();

  dispose(): void {
    this.unsub();
  }
}
