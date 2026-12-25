/**
 * The creature's "muscles" (2D): drives the Jolt soft-body sheet every physics step by writing
 * vertex velocities.
 *
 * Core idea: shape matching toward an *animated goal shape*. Each step we extract the body's rigid
 * frame (COM + angle, exact in 2D) and pull every vertex toward
 *   goal_i = com + R(angleGoal) * (S * rest_i + footShift)
 * where angleGoal is the current angle nudged toward upright (plus lean, waddle, wave and effort
 * wobbles) and S = diag(1/s, s) is an area-preserving squash (breathing, crouch, stretch, landing).
 * The pull is an acceleration with ~zero net force, so it acts like muscle tone: the jelly still
 * jiggles, gets thrown and tumbles physically, then wobbles itself back upright.
 * Per-cell area preservation keeps it a squishy blob (and catches folded cells, which pop back).
 * Hops / waddles / flips / pokes / hits / grabs add velocity directly. Every step is guarded against
 * NaN, explosions and leaving the room.
 */
import * as THREE from 'three';
import type { PhysicsWorld } from '../core/contracts';
import { bestAngle, centerOfMass, wrapAngle } from './frame';
import { quadArea } from './lattice';
import type { RoomBounds } from './room';
import type { SoftBody } from './softbody';
import { HIT, MOTION, SIM, type BodyTuning } from './tuning';

export type HopPhase = 'none' | 'crouch' | 'air' | 'land';

export interface MotorEvents {
  /** `own` = landing from the creature's own hop (not a throw/fall). */
  onLand?(impactSpeed: number, at: THREE.Vector3, own: boolean): void;
  onReset?(): void;
  /**
   * The body slammed into something (floor / wall / ceiling) on its own: COM velocity changed by
   * `speed` m/s through collisions. `point` = contact side, `dir` = direction the hit pushed it.
   */
  onImpact?(speed: number, point: THREE.Vector3, dir: THREE.Vector3): void;
}

export class Motor {
  readonly sb: SoftBody;
  private readonly physics: PhysicsWorld;
  readonly rest: Float32Array;          // rest offsets from rest COM (m), stride 3
  readonly restBottom: number;          // lowest rest y offset (negative)
  readonly restTop: number;
  readonly restRadius: number;          // half width
  readonly tuning: BodyTuning;
  readonly events: MotorEvents = {};
  private readonly quads: Uint32Array;
  private readonly restArea: Float32Array;
  private readonly bounds: () => RoomBounds;
  /** Relative (deformation) speed cap: a vertex may not cross more than a fraction of a cell per step. */
  private readonly maxRel: number;

  // --- sensed state (valid after each step) ---
  readonly com = new Float64Array(3);
  readonly comVel = new Float64Array(3);
  readonly accel = new THREE.Vector3();   // COM acceleration (m/s^2), smoothed
  /** Body angle (rad, CCW), and angular velocity (rad/s). */
  angle = 0;
  omega = 0;
  grounded = false;
  groundedTime = 0;
  airTime = 0;
  /** |angle| away from upright (rad). */
  tilt = 0;
  private fallSpeed = 0;
  private airSpin = 0;
  private spinSmooth = 0;
  /** Max |omega| during the last flight (for dizziness). */
  lastFlightSpin = 0;
  lastImpact = 0;

  // --- commands / animation state ---
  /** Lean target (rad, + = lean left/CCW); the brain leans it toward where it looks / goes. */
  lean = 0;
  moveTargetX: number | null = null;
  walking = false;
  hopPhase: HopPhase = 'none';
  private hopTimer = 0;
  private hopDir = 0;
  private hopUp = 0;
  private hopFwd = 0;
  private hopSpin = 0;
  private hopAirT = 0;
  private landT = 0;
  /** After landing from a fall/throw: time left to absorb the rebound, and the allowed bounce speed. */
  private absorbT = 0;
  private absorbCap = 0;
  squash = 1;
  private squashV = 0;
  /** Extra squash target offset from the brain (e.g. slump when sleeping). */
  squashBias = 0;
  breathAmp: number = MOTION.breathAmp;
  breathPeriod: number = MOTION.breathPeriod;
  /** 0..1 muscle tone multiplier (sleep = floppier). */
  tone = 1;
  shiver = 0;
  wobble = 0;
  /** Knocked out: no muscles to stand up / hop (still a throwable jelly). */
  limp = false;
  /** Rest-shape scale in the body frame (mallet pancake), set by the avatar each frame. */
  flatX = 1;
  flatY = 1;
  /** 0..1: tased stiff (shape matching gets much firmer). */
  rigid = 0;
  /** Rigid electric jitter speed (m/s): the whole body buzzes back and forth. */
  jitter = 0;
  private jitterSign = 1;
  /** Hop power multiplier (soggy = sluggish). */
  hopPower = 1;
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
  private hits: { p: THREE.Vector3; d: THREE.Vector3; s: number; k: number; w: number }[] = [];
  private pendingRelease: THREE.Vector3 | null = null;
  /** A room gadget (the cannon) fires the whole body at this velocity next step, plus a spin (rad/s). */
  private pendingLaunch: { vx: number; vy: number; w: number } | null = null;

  // recovery: folded cells / stuck lying down -> pop back into shape
  private foldT = 0;
  private stuckT = 0;
  private popT = 0;
  private popAngle = 0;
  pops = 0;
  unfolds = 0;
  /** Smallest quad area / rest area this step (1 = undeformed, < 0 = folded). */
  minAreaRatio = 1;
  /** Quad index of minAreaRatio, and the quad that last triggered an unfold (debug). */
  minAreaQuad = 0;
  lastUnfoldQuad = -1;

  // smash detection: COM velocity after our own writes, and a short leaky sum of collision dv
  private readonly postComVel = new Float64Array(3);
  private readonly impAcc = new THREE.Vector3();
  private readonly impDir = new THREE.Vector3();
  private readonly impPoint = new THREE.Vector3();
  private impArmed = 0;
  private impBest = 0;
  private impCool: number = HIT.smashGrace;
  impacts = 0;

  private readonly lastSafe = new THREE.Vector3(0, 0.3, 0);
  private prevAngle = 0;
  private readonly vTmp = new THREE.Vector3();
  private unsub: () => void;
  resets = 0;

  /** @param cellM lattice cell size (m) */
  constructor(physics: PhysicsWorld, sb: SoftBody, rest: Float32Array, tuning: BodyTuning, quads: Uint32Array, bounds: () => RoomBounds, cellM: number) {
    this.physics = physics;
    this.sb = sb;
    this.maxRel = Math.min(SIM.maxRelSpeed, cellM * SIM.maxRelCellsPerSecond);
    this.rest = rest;
    this.tuning = tuning;
    this.quads = quads;
    this.bounds = bounds;
    let mn = Infinity, mx = -Infinity, r = 0;
    for (let i = 0; i < sb.n; i++) {
      mn = Math.min(mn, rest[i * 3 + 1]); mx = Math.max(mx, rest[i * 3 + 1]);
      r = Math.max(r, Math.abs(rest[i * 3]));
    }
    this.restBottom = mn; this.restTop = mx; this.restRadius = r;
    const nq = quads.length / 4;
    this.restArea = new Float32Array(nq);
    for (let q = 0; q < nq; q++) this.restArea[q] = quadArea(rest, quads[q * 4], quads[q * 4 + 1], quads[q * 4 + 2], quads[q * 4 + 3]);
    this.unsub = physics.onPreStep((dt) => this.step(dt));
    sb.read();
    centerOfMass(sb.pos, sb.mass, sb.n, this.com);
    this.lastSafe.set(this.com[0], this.com[1], 0);
  }

  /** Half the body's largest extent (m). */
  get size(): number { return Math.max(this.restRadius, (this.restTop - this.restBottom) * 0.5); }

  // ------------------------------------------------------------------ commands
  /** Hop: dirX = -1 / 0 / +1 (left / up / right). spin = angular velocity kick (rad/s, flips). */
  hop(dirX: number, up: number = MOTION.hopUp, fwd: number = MOTION.hopForward, spin = 0): boolean {
    // (a fresh landing may chain straight into the next hop)
    if ((this.hopPhase !== 'none' && this.hopPhase !== 'land') || this.grabbed || this.limp || this.tilt > 0.35 || this.popT > 0) return false;
    this.hopDir = Math.sign(dirX);
    this.hopUp = up; this.hopFwd = this.hopDir !== 0 ? fwd : 0; this.hopSpin = spin;
    this.hopPhase = 'crouch';
    this.hopTimer = MOTION.crouchTime * (up > MOTION.hopUp ? 1.5 : 1);
    return true;
  }
  wave(): void { this.waveT = 1.5; }
  /** Mallet: drive the whole body down onto the floor (m/s), applied next step. */
  slam(speed: number): void { if (Number.isFinite(speed)) this.slamV = Math.max(this.slamV, speed); }
  private slamV = 0;
  /** A squash-spring kick (negative = squish down, positive = stretch up): cartoon boing. */
  boing(k: number): void { if (Number.isFinite(k)) this.squashV += k; }
  /** A big hop with a full flip. */
  spin(): boolean {
    this.spinT = 1.3;
    const dir = Math.random() < 0.5 ? -1 : 1;
    if (!this.hop(0, MOTION.bigHopUp, 0, dir * 12)) { this.spinT = 0; return false; }
    return true;
  }
  /** Queue a poke impulse at a world point along a direction. */
  poke(p: THREE.Vector3, dir: THREE.Vector3, strength = 1): void {
    if (this.pokes.length < 8) this.pokes.push({ p: p.clone().setZ(0), d: dir.clone().setZ(0).normalize(), s: strength });
  }
  /** Queue a punch / slap impulse: whole-body shove + local dent + lift, applied next step. */
  hit(p: THREE.Vector3, dir: THREE.Vector3, strength: number, knock = 1, spin = 0): void {
    if (!Number.isFinite(p.x + p.y + dir.x + dir.y + strength + knock + spin)) return;
    if (this.hits.length < 8) {
      this.hits.push({ p: p.clone().setZ(0), d: dir.clone().setZ(0).normalize(), s: Math.max(0, Math.min(1, strength)), k: Math.max(0, knock), w: spin });
    }
  }

  beginGrab(hit: THREE.Vector3): void {
    // The finger holds a soft patch: every vertex within ~a body radius of the touch point is
    // pulled, weighted by a gaussian falloff (a broad patch carries the body; the falloff keeps the
    // stretch visible).
    const sb = this.sb, n = sb.n;
    const R = this.size * MOTION.grabRadius;
    this.grabVerts = []; this.grabW = []; this.grabOff = [];
    let nearest = -1, nd = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = sb.pos[i * 3] - hit.x, dy = sb.pos[i * 3 + 1] - hit.y;
      const d = Math.hypot(dx, dy);
      if (d < nd) { nd = d; nearest = i; }
      const w = Math.exp(-((d / R) ** 2));
      if (w < 0.04) continue;
      this.grabVerts.push(i); this.grabW.push(w); this.grabOff.push(dx, dy);
    }
    if (this.grabVerts.length === 0 && nearest >= 0) {
      this.grabVerts.push(nearest); this.grabW.push(1);
      this.grabOff.push(sb.pos[nearest * 3] - hit.x, sb.pos[nearest * 3 + 1] - hit.y);
    }
    this.grabTarget.copy(hit).setZ(0);
    this.fingerVel.set(0, 0, 0);
    this.grabbed = true;
    this.hopPhase = 'none';
  }
  moveGrab(target: THREE.Vector3, fingerVel: THREE.Vector3): void {
    this.grabTarget.set(target.x, target.y, 0);
    this.fingerVel.set(fingerVel.x, fingerVel.y, 0);
  }
  endGrab(velocity: THREE.Vector3): void {
    this.grabbed = false;
    const v = new THREE.Vector3(velocity.x, velocity.y, 0);
    if (!Number.isFinite(v.x + v.y)) v.set(0, 0, 0);
    if (v.length() > MOTION.maxReleaseSpeed) v.setLength(MOTION.maxReleaseSpeed);
    this.pendingRelease = v;
  }

  /** Fire the whole body at (vx, vy) m/s with a spin (rad/s), e.g. out of the cannon. Smashes count at once. */
  launch(vx: number, vy: number, spin = 0): void {
    if (!Number.isFinite(vx + vy + spin)) return;
    this.grabbed = false; this.pendingRelease = null;
    this.pendingLaunch = { vx, vy, w: spin };
    this.hopPhase = 'none';
  }

  /** Teleport the creature (rotated by `angle`, upright = 0) with its COM at (x, y), clamped into the room. */
  teleport(x: number, y: number, angle = 0): void {
    const sb = this.sb, b = this.bounds();
    const lim = this.restRadius + 0.03;
    x = Math.min(b.right - lim, Math.max(b.left + lim, x));
    y = Math.min(b.ceiling - this.restTop - 0.02, Math.max(b.floor - this.restBottom + 0.01, y));
    const offs = new Float32Array(sb.n * 3);
    const cs = Math.cos(angle), sn = Math.sin(angle);
    for (let i = 0; i < sb.n; i++) {
      const rx = this.rest[i * 3], ry = this.rest[i * 3 + 1];
      offs[i * 3] = cs * rx - sn * ry; offs[i * 3 + 1] = sn * rx + cs * ry;
    }
    sb.teleport({ x, y }, offs);
    this.angle = this.prevAngle = angle; this.omega = 0;
    this.comVel.fill(0); this.postComVel.fill(0);
    this.hopPhase = 'none'; this.squash = 1; this.squashV = 0;
    this.grabbed = false; this.pendingRelease = null; this.pendingLaunch = null; this.pokes.length = 0; this.hits.length = 0;
    this.impAcc.set(0, 0, 0); this.impArmed = 0; this.impCool = HIT.smashGrace;
    this.popT = 0; this.foldT = 0; this.stuckT = 0;
    this.lastSafe.set(x, y, 0);
    sb.read();
    centerOfMass(sb.pos, sb.mass, sb.n, this.com);
  }

  // ------------------------------------------------------------------ the step
  private step(dt: number): void {
    const sb = this.sb, n = sb.n, pos = sb.pos, vel = sb.vel, mass = sb.mass;
    const B = this.bounds();
    this.time += dt;
    sb.read();

    // --- safety: NaN / escaped ---
    let finite = true;
    for (let i = 0; i < n * 3; i++) if (!Number.isFinite(pos[i]) || !Number.isFinite(vel[i])) { finite = false; break; }
    if (finite) centerOfMass(pos, mass, n, this.com);
    const c = this.com;
    if (!finite || c[0] < B.left - 0.6 || c[0] > B.right + 0.6 || c[1] < B.floor - 0.5 || c[1] > B.ceiling + 1) {
      this.resets++;
      const s = this.lastSafe;
      this.teleport(Number.isFinite(s.x) ? s.x : 0, B.floor - this.restBottom + 0.3);
      this.events.onReset?.();
      return;
    }

    // --- sense: COM velocity, angle, angular velocity, contact ---
    let vx = 0, vy = 0, m = 0;
    for (let i = 0; i < n; i++) { const w = mass[i]; vx += vel[i * 3] * w; vy += vel[i * 3 + 1] * w; m += w; }
    const pcx = this.comVel[0], pcy = this.comVel[1];
    this.comVel[0] = vx / m; this.comVel[1] = vy / m;
    this.accel.x += ((this.comVel[0] - pcx) / dt - this.accel.x) * 0.5;
    this.accel.y += ((this.comVel[1] - pcy) / dt - this.accel.y) * 0.5;

    // smash detection: velocity change caused by collisions only (gravity and our writes removed)
    this.impAcc.multiplyScalar(0.6);
    this.impAcc.x += this.comVel[0] - this.postComVel[0];
    this.impAcc.y += this.comVel[1] - this.postComVel[1] + 9.81 * (this.physics.gravityScale ?? 1) * dt;
    if (this.impCool > 0) this.impCool -= dt;
    const impMag = this.impAcc.length();
    if (this.impArmed > 0) {
      if (impMag > this.impBest) { this.impBest = impMag; this.impDir.copy(this.impAcc).divideScalar(impMag); }
      if (--this.impArmed === 0) this.fireImpact(pos, n);
    } else if (impMag > HIT.smashMinSpeed && this.impCool <= 0) {
      this.impArmed = 3; this.impBest = impMag; this.impDir.copy(this.impAcc).divideScalar(impMag);
    }

    this.prevAngle = this.angle;
    this.angle = bestAngle(pos, this.rest, mass, n, c);
    const dAng = wrapAngle(this.angle - this.prevAngle);
    this.omega = dAng / dt;
    this.tilt = Math.abs(wrapAngle(this.angle));

    let touching = false;
    for (let i = 0; i < n; i++) {
      if (pos[i * 3 + 1] > c[1]) continue;
      if (sb.contact[i] !== 0) { touching = true; break; }
    }
    const wasGrounded = this.grounded;
    this.grounded = touching && !this.grabbed;
    if (this.hopPhase === 'air') {
      this.hopAirT += dt;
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
        else { this.absorbT = MOTION.absorbTime; this.absorbCap = Math.max(MOTION.absorbMinBounce, this.fallSpeed * MOTION.bounce); }
        this.events.onLand?.(this.fallSpeed, this.vTmp.set(c[0], B.floor + 0.02, 0), own);
      }
      this.airTime = 0; this.fallSpeed = 0; this.airSpin = 0;
    } else {
      this.airTime += dt; this.groundedTime = 0;
      this.fallSpeed = Math.max(this.fallSpeed, -this.comVel[1]);
      this.spinSmooth += (Math.abs(this.omega) - this.spinSmooth) * 0.25;
      this.airSpin = Math.max(this.airSpin, this.spinSmooth);
      if (this.hopPhase === 'air' && this.airTime > 2.5) this.hopPhase = 'none';
      if (this.hopPhase === 'land') this.hopPhase = 'air';
    }
    if (this.grounded && this.tilt < 0.5) this.lastSafe.set(c[0], c[1], 0);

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
    if (this.spinT > 0) this.spinT -= dt;

    // --- goal angle ---
    const t = this.time;
    let goal = this.angle;
    const settled = this.grounded && this.groundedTime > 0.18 && Math.abs(this.omega) < 6;
    const selfHop = this.hopPhase !== 'none' && this.spinT <= 0;
    this.recovering = false;
    let upTarget = this.lean;
    if (this.waveT > 0) { this.waveT -= dt; upTarget += 0.3 * Math.sin(this.waveT * 2 * Math.PI * 1.6) * Math.min(1, this.waveT * 2); }
    if (this.walking && this.grounded) {
      this.walkPhase += dt * MOTION.waddleFreq * 2 * Math.PI;
      upTarget += MOTION.waddleRoll * Math.sin(this.walkPhase);
    }
    if (this.wobble > 0) upTarget += this.wobble * Math.sin(t * 5.5);
    if (this.shiver > 0) upTarget += this.shiver * 0.05 * Math.sin(t * 61);
    if (this.grabbed) {
      goal += Math.max(-MOTION.grabAttitudeLead, Math.min(MOTION.grabAttitudeLead, wrapAngle(0 - this.angle)));
    } else if (this.limp || this.spinT > 0) {
      // knocked out / mid-flip: no attitude control
    } else if (settled || selfHop) {
      let lead = MOTION.uprightLead * this.tuning.uprightGain;
      if (this.tilt > 0.3 && settled) {
        this.recovering = true;
        this.recoverT += dt;
        upTarget += MOTION.effortWobble * Math.sin(t * 9); // visible effort
        lead *= 1 + Math.min(1.5, this.recoverT * 0.9);
      } else this.recoverT = 0;
      goal += Math.max(-lead, Math.min(lead, wrapAngle(upTarget - this.angle)));
    }

    // --- apply shape goal ---
    const fX = this.flatX, fY = this.flatY;
    const s = this.squash * fY, sx = fX / this.squash;
    const foot = this.grounded ? this.restBottom * (1 - s) : 0;
    let k = this.tuning.shapeStiffness * this.tone * (1 + 1.6 * this.rigid);
    if (this.grabbed) k *= 0.45;
    else if (!this.grounded && !selfHop) k *= 0.85;
    if (this.recovering) k *= 1.25;
    const damp = this.tuning.shapeDamping;
    // limp: the rotation estimate of a floppy body is noisy, so damp relative to the COM only
    const om = this.limp ? 0 : this.omega;
    const cvx = this.comVel[0], cvy = this.comVel[1];
    const gc = Math.cos(goal), gs = Math.sin(goal);
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      const r0 = this.rest[ix] * sx, r1 = this.rest[ix + 1] * s + foot;
      const gx = gc * r0 - gs * r1, gy = gs * r0 + gc * r1;
      const rx = pos[ix] - c[0], ry = pos[ix + 1] - c[1];
      const rvx = cvx - om * ry, rvy = cvy + om * rx;
      vel[ix] += (k * (c[0] + gx - pos[ix]) - damp * (vel[ix] - rvx)) * dt;
      vel[ix + 1] += (k * (c[1] + gy - pos[ix + 1]) - damp * (vel[ix + 1] - rvy)) * dt;
    }

    // --- per-cell area preservation (and fold detection) ---
    this.areaStep(dt);
    if (this.minAreaRatio < MOTION.foldArea && !this.grabbed && this.popT <= 0) this.foldT += dt; else this.foldT = 0;
    if (this.foldT > MOTION.foldTime) { this.foldT = 0; this.unfold(); }
    // watchdog: lying tilted and still for a while -> pop upright (speed-based: works in corners too)
    const still = Math.hypot(cvx, cvy) < 0.5;
    if (still && !this.grabbed && !this.limp && this.tilt > 0.35 && this.popT <= 0 && this.hopPhase === 'none') this.stuckT += dt; else this.stuckT = 0;
    if (this.stuckT > MOTION.stuckPopAfter) { this.stuckT = 0; this.startPop(); }
    if (this.popT > 0) this.popStep(dt, B);

    // --- sticking the landing of our own hops ---
    if (this.hopPhase === 'land' && this.grounded) {
      const br = Math.min(1, MOTION.landBrake * dt);
      for (let i = 0; i < n; i++) vel[i * 3] -= cvx * br;
    }

    // --- rolling resistance on the floor, spin governor in the air ---
    if (!this.limp && !this.grabbed && this.spinT <= 0) {
      const w = this.omega;
      let f = this.grounded ? Math.min(1, MOTION.rollDamping * dt) : MOTION.airSpinDamping * dt;
      if (Math.abs(w) > MOTION.maxSpin) f = Math.max(f, 1 - MOTION.maxSpin / Math.abs(w));
      const h = w * f;
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        vel[ix] += h * (pos[ix + 1] - c[1]); vel[ix + 1] -= h * (pos[ix] - c[0]);
      }
    }

    // --- locomotion ---
    if (launch) {
      const lx = this.hopDir * this.hopFwd * this.hopPower;
      const up = this.hopUp * this.hopPower;
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        vel[ix] += lx - cvx; vel[ix + 1] += up - Math.max(0, cvy);
        if (this.hopSpin !== 0) { vel[ix] -= this.hopSpin * (pos[ix + 1] - c[1]); vel[ix + 1] += this.hopSpin * (pos[ix] - c[0]); }
      }
      this.hopSpin = 0;
    }
    if (this.walking && this.grounded && this.moveTargetX !== null && !this.recovering) {
      const dx = this.moveTargetX - c[0];
      if (Math.abs(dx) > 0.05) {
        const sp = MOTION.waddleSpeed * (0.55 + 0.45 * Math.abs(Math.sin(this.walkPhase))) * Math.min(1, Math.abs(dx) / 0.3);
        const dvx = (Math.sign(dx) * sp - cvx) * Math.min(1, 8 * dt);
        for (let i = 0; i < n; i++) vel[i * 3] += dvx;
      }
    }

    // --- jelly lands with a squish, not a superball bounce: cap the rebound after a fall/throw ---
    if (this.absorbT > 0) {
      this.absorbT -= dt;
      if (this.grabbed || launch || this.hits.length > 0) this.absorbT = 0;
      else if (cvy > this.absorbCap) {
        const dv = this.absorbCap - cvy;
        for (let i = 0; i < n; i++) vel[i * 3 + 1] += dv;
      }
    }

    // --- grab spring ---
    if (this.grabbed) {
      const tg = this.grabTarget, fv = this.fingerVel;
      for (let j = 0; j < this.grabVerts.length; j++) {
        const i = this.grabVerts[j], ix = i * 3, w = this.grabW[j] * MOTION.grabMix;
        let dx = (tg.x + this.grabOff[j * 2] - pos[ix]) * MOTION.grabK + fv.x;
        let dy = (tg.y + this.grabOff[j * 2 + 1] - pos[ix + 1]) * MOTION.grabK + fv.y;
        const l = Math.hypot(dx, dy);
        if (l > MOTION.grabMaxSpeed) { const f = MOTION.grabMaxSpeed / l; dx *= f; dy *= f; }
        vel[ix] += (dx - vel[ix]) * w; vel[ix + 1] += (dy - vel[ix + 1]) * w;
      }
      for (let i = 0; i < n; i++) vel[i * 3 + 1] += 9.81 * 0.35 * dt; // dangles, doesn't sag forever
    }
    if (this.pendingLaunch) {
      const L = this.pendingLaunch, c = this.com;
      for (let i = 0; i < n; i++) {
        const rx = pos[i * 3] - c[0], ry = pos[i * 3 + 1] - c[1];
        vel[i * 3] = L.vx - L.w * ry; vel[i * 3 + 1] = L.vy + L.w * rx;
      }
      this.pendingLaunch = null;
      this.impCool = 0.06;
    }
    if (this.pendingRelease) {
      const rv = this.pendingRelease, f = MOTION.releaseCarry;
      for (let i = 0; i < n; i++) { vel[i * 3] += (rv.x - cvx) * f; vel[i * 3 + 1] += (rv.y - cvy) * f; }
      this.pendingRelease = null;
    }

    // --- pokes ---
    for (const pk of this.pokes) {
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        const d = Math.hypot(pos[ix] - pk.p.x, pos[ix + 1] - pk.p.y);
        const f = Math.max(0, 1 - d / (MOTION.pokeRadius * 1.6));
        const sp = MOTION.pokeSpeed * pk.s * (0.25 + f * f * 1.6);
        vel[ix] += pk.d.x * sp; vel[ix + 1] += pk.d.y * sp + 0.6 * pk.s;
      }
    }
    this.pokes.length = 0;

    // --- punches / slaps ---
    if (this.hits.length > 0) {
      const R = this.size * HIT.radius;
      let maxS = 0;
      for (const h of this.hits) {
        maxS = Math.max(maxS, h.s);
        const gl = h.s * HIT.global * h.k, lo = h.s * HIT.local * Math.min(1.3, h.k), lift = h.s * HIT.lift * Math.min(1.5, h.k);
        for (let i = 0; i < n; i++) {
          const ix = i * 3;
          const d2 = ((pos[ix] - h.p.x) ** 2 + (pos[ix + 1] - h.p.y) ** 2) / (R * R);
          const sp = gl + lo * Math.exp(-d2);
          vel[ix] += h.d.x * sp; vel[ix + 1] += h.d.y * sp + lift;
          if (h.w !== 0) { vel[ix] -= h.w * (pos[ix + 1] - c[1]); vel[ix + 1] += h.w * (pos[ix] - c[0]); }
        }
        if (h.w !== 0) this.spinT = Math.max(this.spinT, 1.1); // let it tumble (no upright control / spin governor)
      }
      this.hits.length = 0;
      this.squashV += HIT.squashKick * maxS;
      if (!this.grabbed) this.hopPhase = 'none';
      this.stuckT = 0;
    }

    // --- mallet slam: straight down, no bounce-back ---
    if (this.slamV > 0) {
      const dv = -this.slamV - Math.min(0, cvy);
      if (dv < 0) for (let i = 0; i < n; i++) vel[i * 3 + 1] += dv;
      this.slamV = 0;
      this.absorbT = MOTION.absorbTime; this.absorbCap = MOTION.absorbMinBounce * 0.5;
    }
    // --- shiver (scared) ---
    if (this.shiver > 0) for (let i = 0; i < n; i++) vel[i * 3] += (Math.random() - 0.5) * this.shiver * 0.5;
    // --- electric jitter: the whole body buzzes back and forth (rigidly, net drift ~0) ---
    if (this.jitter > 0) {
      this.jitterSign = -this.jitterSign;
      const jx = this.jitterSign * this.jitter * (0.6 + 0.4 * Math.random());
      const jy = (Math.random() - 0.5) * this.jitter * 0.8;
      for (let i = 0; i < n; i++) { vel[i * 3] += jx; vel[i * 3 + 1] += jy; }
    }

    // --- clamps (relative to the COM velocity *after* this step's shoves, so hits and launches
    // keep their whole-body speed and only the deformation is limited) ---
    const maxRel = this.maxRel, maxV = SIM.maxSpeed;
    let qx = 0, qy = 0, qm = 0;
    for (let i = 0; i < n; i++) { const w = mass[i]; qx += vel[i * 3] * w; qy += vel[i * 3 + 1] * w; qm += w; }
    const ccx = qx / qm, ccy = qy / qm;
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      let dx = vel[ix] - ccx, dy = vel[ix + 1] - ccy;
      const rl = Math.hypot(dx, dy);
      if (rl > maxRel) { const f = maxRel / rl; dx *= f; dy *= f; vel[ix] = ccx + dx; vel[ix + 1] = ccy + dy; }
      const l = Math.hypot(vel[ix], vel[ix + 1]);
      if (l > maxV) { const f = maxV / l; vel[ix] *= f; vel[ix + 1] *= f; }
      if (!Number.isFinite(l)) { vel[ix] = 0; vel[ix + 1] = 0; }
    }
    let px = 0, py = 0;
    for (let i = 0; i < n; i++) { const w = mass[i]; px += vel[i * 3] * w; py += vel[i * 3 + 1] * w; }
    this.postComVel[0] = px / m; this.postComVel[1] = py / m;
    // --- room guard (after postComVel, so it counts as a collision for smash detection): a fast
    // vertex (bat launches, boxing haymakers) would tunnel through a wall in one step; stop it just
    // past the wall plane so Jolt still sees (and resolves) the contact.
    const tol = MOTION.wallGuard, L = B.left - tol, R = B.right + tol, F = B.floor - tol, C = B.ceiling + tol;
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      const x = pos[ix], y = pos[ix + 1];
      const nx = x + vel[ix] * dt, ny = y + vel[ix + 1] * dt;
      if (nx < L) vel[ix] = Math.max(vel[ix], Math.min(2, (L - x) / dt));
      else if (nx > R) vel[ix] = Math.min(vel[ix], Math.max(-2, (R - x) / dt));
      if (ny < F) vel[ix + 1] = Math.max(vel[ix + 1], Math.min(2, (F - y) / dt));
      else if (ny > C) vel[ix + 1] = Math.min(vel[ix + 1], Math.max(-2, (C - y) / dt));
    }
    sb.writeVelocities();
  }

  /** XPBD-style area constraint per lattice cell, applied as a velocity correction. */
  private areaStep(dt: number): void {
    const q = this.quads, pos = this.sb.pos, vel = this.sb.vel, mass = this.sb.mass;
    const nq = q.length / 4;
    const k = this.tuning.areaStiffness / dt;
    let minRatio = Infinity;
    for (let c = 0; c < nq; c++) {
      const a0 = this.restArea[c] * this.flatX * this.flatY;
      const area = quadArea(pos, q[c * 4], q[c * 4 + 1], q[c * 4 + 2], q[c * 4 + 3]);
      const ratio = area / a0;
      if (ratio < minRatio) { minRatio = ratio; this.minAreaQuad = c; }
      const C = area - a0;
      // gradient for vertex k: 0.5 * perp(p_next - p_prev)
      let denom = 0;
      for (let e = 0; e < 4; e++) {
        const nx = q[c * 4 + ((e + 1) & 3)], pv = q[c * 4 + ((e + 3) & 3)];
        const gx = 0.5 * (pos[nx * 3 + 1] - pos[pv * 3 + 1]), gy = 0.5 * (pos[pv * 3] - pos[nx * 3]);
        denom += (gx * gx + gy * gy) / mass[q[c * 4 + e]];
      }
      if (denom < 1e-12) continue;
      // inverted cells push back harder
      const lambda = (C / denom) * (ratio < 0.3 ? 2 : 1);
      for (let e = 0; e < 4; e++) {
        const vi = q[c * 4 + e], nx = q[c * 4 + ((e + 1) & 3)], pv = q[c * 4 + ((e + 3) & 3)];
        const gx = 0.5 * (pos[nx * 3 + 1] - pos[pv * 3 + 1]), gy = 0.5 * (pos[pv * 3] - pos[nx * 3]);
        const w = 1 / mass[vi];
        vel[vi * 3] -= k * lambda * w * gx;
        vel[vi * 3 + 1] -= k * lambda * w * gy;
      }
    }
    this.minAreaRatio = minRatio;
  }

  /**
   * A cell folded over (mirror image of itself: every edge length is satisfied, so the solver
   * can't undo it, and partial blends get projected straight back). Snap the body to its rest
   * shape at the current angle in one step, keeping the rigid motion, with a cartoon "boing".
   */
  private unfold(): void {
    const sb = this.sb, n = sb.n, pos = sb.pos, vel = sb.vel, c = this.com;
    const cs = Math.cos(this.angle), sn = Math.sin(this.angle);
    const cvx = this.comVel[0], cvy = this.comVel[1], w = this.limp ? 0 : this.omega;
    let lift = 0;
    const floor = this.bounds().floor + SIM.vertexRadius + 0.002;
    const fX = this.flatX, fY = this.flatY;
    for (let i = 0; i < n; i++) {
      const rx = this.rest[i * 3] * fX, ry = this.rest[i * 3 + 1] * fY;
      lift = Math.max(lift, floor - (c[1] + sn * rx + cs * ry));
    }
    for (let i = 0; i < n; i++) {
      const ix = i * 3, rx = this.rest[ix] * fX, ry = this.rest[ix + 1] * fY;
      const ox = cs * rx - sn * ry, oy = sn * rx + cs * ry;
      pos[ix] = c[0] + ox; pos[ix + 1] = c[1] + oy + lift;
      vel[ix] = cvx - w * oy; vel[ix + 1] = cvy + w * ox;
    }
    sb.writePositions();
    this.unfolds++;
    this.lastUnfoldQuad = this.minAreaQuad;
    this.squashV += MOTION.landKick * 0.8;
  }

  /**
   * Blend the lattice back to its upright rest shape. The target is fixed for the whole pop
   * (a folded body has no well-defined angle to chase).
   */
  private startPop(): void {
    this.popT = MOTION.popTime;
    this.pops++;
    this.popAngle = this.limp ? this.angle : 0;
  }

  private popStep(dt: number, B: RoomBounds): void {
    const sb = this.sb, n = sb.n, pos = sb.pos, vel = sb.vel, c = this.com;
    this.popT -= dt;
    const f = MOTION.popRate;
    const cs = Math.cos(this.popAngle), sn = Math.sin(this.popAngle);
    // keep the whole target inside the room (lift off the floor, clear of walls / ceiling)
    let lo = Infinity, hi = -Infinity, le = Infinity, ri = -Infinity;
    const fX = this.flatX, fY = this.flatY;
    for (let i = 0; i < n; i++) {
      const rx = this.rest[i * 3] * fX, ry = this.rest[i * 3 + 1] * fY;
      const x = cs * rx - sn * ry, y = sn * rx + cs * ry;
      lo = Math.min(lo, y); hi = Math.max(hi, y); le = Math.min(le, x); ri = Math.max(ri, x);
    }
    const m = SIM.vertexRadius + 0.004;
    const tx = Math.min(B.right - ri - m, Math.max(B.left - le + m, c[0]));
    const ty = Math.min(B.ceiling - hi - m, Math.max(B.floor - lo + m, c[1]));
    const cvx = this.comVel[0], cvy = this.comVel[1];
    for (let i = 0; i < n; i++) {
      const ix = i * 3, rx = this.rest[ix] * fX, ry = this.rest[ix + 1] * fY;
      pos[ix] += (tx + cs * rx - sn * ry - pos[ix]) * f;
      pos[ix + 1] += (ty + sn * rx + cs * ry - pos[ix + 1]) * f;
      vel[ix] = cvx; vel[ix + 1] = cvy;
    }
    sb.writePositions();
    if (this.popT <= 0) this.squashV += MOTION.landKick * 0.6;
  }

  private startLand(): void { this.hopPhase = 'land'; this.landT = MOTION.landTime; }

  private fireImpact(pos: Float32Array, n: number): void {
    this.impCool = HIT.smashCooldown;
    this.impacts++;
    const c = this.com, d = this.impDir;
    let best = -Infinity, bi = 0;
    for (let i = 0; i < n; i++) {
      const s = -((pos[i * 3] - c[0]) * d.x + (pos[i * 3 + 1] - c[1]) * d.y);
      if (s > best) { best = s; bi = i; }
    }
    this.impPoint.set(pos[bi * 3], pos[bi * 3 + 1], 0);
    this.squashV += HIT.squashKick * Math.min(1, this.impBest / HIT.smashFullSpeed);
    this.events.onImpact?.(this.impBest, this.impPoint, this.impDir);
  }

  dispose(): void {
    this.unsub();
  }
}
