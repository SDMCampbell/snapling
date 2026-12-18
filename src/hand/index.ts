import * as THREE from 'three';
import type { BurstKind, Entity, HandEvent, HitInfo, HitResult } from '../core/contracts';
import { getRoomBounds } from '../engine/bounds';
import type { StageCamera } from '../engine/camera';
import { GloveSprite, POSES, approachPose, copyPose, makePose, mixPose, type GlovePose } from './glove';
import { HAND, punchStrength, slapStrength } from './tuning';

export { HAND } from './tuning';
export { POSES, type GlovePose } from './glove';

/** What the hand needs from the engine. */
export interface HandHost {
  /** The hand draws into its own overlay canvas inside this element (above the WebGL canvas). */
  readonly container: HTMLElement;
  readonly stage: StageCamera;
  /** Canvas size in CSS px. */
  viewport(): { width: number; height: number };
  burst(kind: BurstKind, at: THREE.Vector3): void;
  shake(intensity: number): void;
  hitStop(ms: number): void;
  emitHand(e: HandEvent): void;
}

export type PointerKind = 'mouse' | 'touch';

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = THREE.MathUtils.clamp;
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeIn = (t: number) => t * t;
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const _ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));

/** Ray-pick an entity, swallowing errors. Returns the distance along the ray or null. */
export function pickDistance(e: Entity, ray: THREE.Ray): number | null {
  if (!e.pick) return null;
  try {
    const c = e.pick(ray);
    return c && Number.isFinite(c.distance) && c.distance >= 0 ? c.distance : null;
  } catch (err) {
    console.error('[hand] pick() failed', err);
    return null;
  }
}

/** Does `e` cover the world point (x, y)? (2D: a ray straight down -Z through the point.) */
export function pickAtPoint(e: Entity, x: number, y: number): boolean {
  _ray.origin.set(x, y, 9);
  _ray.direction.set(0, 0, -1);
  return pickDistance(e, _ray.clone()) !== null;
}

interface QueuedPunch {
  point: THREE.Vector3;
  entity: Entity | null;
}

interface DrawState {
  x: number; y: number; ang: number; flip: number; scale: number;
  axis: number; along: number; perp: number;
}

const GHOSTS = 5;

/**
 * The player's hand: a flat cartoon glove drawn exactly at the cursor / finger, and the
 * thing that punches, slaps, grabs and throws. Driven by the engine's InputController;
 * draws itself into a 2D overlay canvas every frame.
 */
export class Hand {
  private readonly host: HandHost;
  private readonly sprite = new GloveSprite();
  private readonly overlay: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private overlayW = 0;
  private overlayH = 0;
  private overlayDpr = 1;
  private drewLastFrame = false;

  // --- pointer / visibility ----------------------------------------------------
  private readonly ptr = new THREE.Vector3();
  private hasPointer = false;
  private kind: PointerKind = 'mouse';
  private inside = false; // mouse over canvas / finger down
  private liftTime = -1;
  private appear = 0;
  private appearVel = 0;

  // --- intent flags (set by input) --------------------------------------------
  private hover = false;
  private pressed = false;
  private swiping = false;
  private gripping = false;
  private readonly gripTarget = new THREE.Vector3();

  // --- motion -------------------------------------------------------------------
  private readonly prevPtr = new THREE.Vector3();
  private hasPrev = false;
  private readonly ptrVel = new THREE.Vector3();
  private speedValue = 0;
  private swingArmed = true;
  private lastSwing = -10;
  /** Where the glove is drawn (palm centre, world). */
  private readonly shown = new THREE.Vector3();

  // --- punch ----------------------------------------------------------------------
  private punching = false;
  private punchT = 0;
  private punchWindup: number = HAND.punchWindup;
  private punchSide = 1;
  private punchHitDone = false;
  private punchEntity: Entity | null = null;
  private readonly punchPoint = new THREE.Vector3();
  private readonly punchStart = new THREE.Vector3();
  private readonly punchCocked = new THREE.Vector3();
  private readonly punchContact = new THREE.Vector3();
  private readonly punchDir = new THREE.Vector3(1, 0, 0);
  private punchSpeed = 0;
  private readonly queue: QueuedPunch[] = [];
  private comboCount = 0;
  private lastPunchTime = -10;
  private fistW = 0;
  private oriW = 0;
  private posW = 0;
  private impact = 0;
  private readonly impactDir = new THREE.Vector3(1, 0, 0);

  // --- slap ---------------------------------------------------------------------------
  private lungeT = -1;
  private readonly lungeDir = new THREE.Vector3();

  // --- animation ----------------------------------------------------------------------
  private time = 0;
  private readonly pose: GlovePose = copyPose(makePose([0, 0, 0, 0], 0, 0, 0), POSES.open);
  private readonly poseTarget: GlovePose = copyPose(makePose([0, 0, 0, 0], 0, 0, 0), POSES.open);
  private ang: number = HAND.idleLean;
  private flip = 1;
  private flipTarget = 1;
  private readonly ghosts: DrawState[] = [];
  private ghostHead = 0;
  private ghostCount = 0;
  private ghostTimer = 0;

  // --- scratch ------------------------------------------------------------------------
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly cur: DrawState = { x: 0, y: 0, ang: 0, flip: 1, scale: 1, axis: 0, along: 1, perp: 1 };

  constructor(host: HandHost) {
    this.host = host;
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'snapling-hand';
    Object.assign(this.overlay.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '1',
    } as Partial<CSSStyleDeclaration>);
    host.container.appendChild(this.overlay);
    this.ctx = this.overlay.getContext('2d')!;
    for (let i = 0; i < GHOSTS; i++) this.ghosts.push({ x: 0, y: 0, ang: 0, flip: 1, scale: 1, axis: 0, along: 1, perp: 1 });
  }

  /** Current hand speed (m/s), from the pointer's motion. */
  get speed() { return this.speedValue; }
  /** World-space hand velocity estimate (m/s, z = 0). Do not mutate. */
  get velocity(): THREE.Vector3 { return this.ptrVel; }
  get isPunching() { return this.punching; }
  /** True while the glove is on screen. */
  get visible() { return this.appear > 0.01; }
  /** Where the glove is drawn (palm centre, world, z = 0). Do not mutate. */
  get position(): THREE.Vector3 { return this.shown; }
  /** The overlay canvas the glove is drawn into. */
  get canvas(): HTMLCanvasElement { return this.overlay; }

  // ---------------------------------------------------------------------------------
  // Input API (world coordinates, z = 0)
  // ---------------------------------------------------------------------------------

  setPointer(x: number, y: number, kind: PointerKind) {
    this.ptr.set(x, y, 0);
    this.kind = kind;
    if (!this.hasPointer) {
      this.prevPtr.copy(this.ptr);
      this.shown.copy(this.ptr);
    }
    this.hasPointer = true;
  }

  /** Mouse entered/left the canvas, or finger down (true) / lifted (false). */
  setInside(v: boolean) {
    if (v === this.inside) return;
    this.inside = v;
    if (!v) this.liftTime = this.time;
    else if (this.appear < 0.02) {
      // appearing: start exactly at the pointer, no fly-in
      this.shown.copy(this.ptr);
      this.prevPtr.copy(this.ptr);
      this.ptrVel.set(0, 0, 0);
      this.ghostCount = 0;
    }
  }

  setHover(v: boolean) { this.hover = v; }
  setPressed(v: boolean) { this.pressed = v; }
  setSwipe(v: boolean) {
    this.swiping = v;
    if (v) this.swingArmed = true;
  }

  beginGrab(point: THREE.Vector3) {
    this.gripping = true;
    this.gripTarget.copy(point);
    this.swingArmed = true;
    this.host.emitHand({ type: 'grab', speed: this.speedValue, point: point.clone() });
  }

  grabTo(target: THREE.Vector3) {
    this.gripTarget.copy(target);
  }

  endGrab(velocity: THREE.Vector3) {
    if (!this.gripping) return;
    this.gripping = false;
    const s = velocity.length();
    this.host.emitHand({ type: s >= HAND.throwSpeed ? 'throw' : 'release', speed: s, point: this.shown.clone() });
  }

  /**
   * Quick tap at `point`: jab. `entity` is what was under the finger (null = whiff).
   * Rapid taps queue up (max 2) and chain without a full wind-up.
   */
  punch(point: THREE.Vector3, entity: Entity | null) {
    if (this.punching && !this.punchHitDone) {
      if (this.queue.length < HAND.maxQueuedPunches) this.queue.push({ point: point.clone(), entity });
      return;
    }
    this.startPunch(point, entity);
  }

  /**
   * The swiping finger passed through `entity` at `point`. `segSpeed` / `segDir` describe the
   * finger segment that crossed it (from the input sweep); the faster of that and the glove's
   * smoothed speed counts. Returns true if it counted as a slap.
   */
  slap(entity: Entity, point: THREE.Vector3, segSpeed = 0, segDir?: THREE.Vector3): boolean {
    const speed = Math.max(this.speedValue, segSpeed);
    if (speed < HAND.slapThresholdSpeed) return false;
    const dir = this.tmp2;
    if (segDir && segSpeed >= this.speedValue && segDir.lengthSq() > 1e-6) dir.copy(segDir);
    else dir.copy(this.ptrVel);
    dir.z = 0;
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
    dir.normalize();
    // let the glove's look (smear, lean) catch up with a flick it hasn't seen yet
    if (segSpeed > this.speedValue) this.ptrVel.copy(dir).multiplyScalar(segSpeed);
    const info: HitInfo = {
      kind: 'slap',
      point: point.clone().setZ(0),
      direction: dir.clone(),
      speed,
      strength: slapStrength(speed),
    };
    this.landHit(entity, info);
    this.lungeT = 0;
    this.lungeDir.copy(dir);
    this.impact = 0.8;
    this.impactDir.copy(dir);
    return true;
  }

  /** Finger lifted on touch: keep the hand briefly (to finish a punch / throw), then pop out. */
  touchLifted() {
    this.setInside(false);
  }

  /** Drop all gesture state (pause, cancel). */
  reset() {
    this.hover = false;
    this.pressed = false;
    this.swiping = false;
    this.gripping = false;
    this.queue.length = 0;
  }

  // ---------------------------------------------------------------------------------
  // Hits
  // ---------------------------------------------------------------------------------

  private landHit(entity: Entity | null, info: HitInfo): HitResult | null {
    let res: HitResult | null = null;
    if (entity?.receiveHit) {
      try {
        res = entity.receiveHit(info) ?? null;
      } catch (err) {
        console.error('[hand] receiveHit() failed', err);
      }
    }
    const s = clamp(res ? res.strength : info.strength, 0, 1);
    const ko = !!res?.ko;
    const h = this.host;
    h.shake(HAND.shakeBase + s * HAND.shakeScale + (ko ? 0.35 : 0));
    h.hitStop(HAND.hitStopBase + s * HAND.hitStopScale + (ko ? 40 : 0));
    // the impact star pops just ahead of the contact so the fist doesn't cover it
    h.burst('impact', this.tmp.copy(info.point).addScaledVector(info.direction, 0.07).setZ(0));
    if (!res && s >= HAND.debrisStrength) h.burst('debris', info.point);
    if (ko) h.burst('stars', info.point);
    return res;
  }

  /** World size of one glove unit right now. */
  private unitWorld() {
    const ppm = getRoomBounds().pxPerMeter;
    return clamp(HAND.gloveSize * ppm, HAND.gloveMinPx, HAND.gloveMaxPx) / ppm;
  }

  /** Horizontal middle of `e` at height p.y (scan left/right until the picks miss). */
  private centerX(e: Entity, p: THREE.Vector3): number {
    const step = 0.03;
    let l = p.x, r = p.x;
    for (let k = 1; k <= 40; k++) {
      const x = p.x - k * step;
      if (!pickAtPoint(e, x, p.y)) break;
      l = x;
    }
    for (let k = 1; k <= 40; k++) {
      const x = p.x + k * step;
      if (!pickAtPoint(e, x, p.y)) break;
      r = x;
    }
    return (l + r) / 2;
  }

  private startPunch(point: THREE.Vector3, entity: Entity | null) {
    const chained = this.punching || this.fistW > 0.6;
    const now = this.time;
    this.comboCount = now - this.lastPunchTime < HAND.comboWindow ? this.comboCount + 1 : 0;
    this.lastPunchTime = now;

    this.punching = true;
    this.punchT = 0;
    this.punchHitDone = false;
    this.punchWindup = chained ? HAND.punchWindup * 0.45 : HAND.punchWindup;
    this.punchSide = -this.punchSide;
    this.punchEntity = entity;
    this.punchPoint.copy(point).setZ(0);

    // Direction (PLAN-2D): along the hand's motion if it was moving, else away from the
    // hand's side of the creature (click its left half -> knocked right), with a lift.
    const d = this.punchDir;
    if (this.speedValue > HAND.punchMoveSpeed) {
      d.copy(this.ptrVel).setZ(0).normalize();
      d.y += HAND.punchLift * 0.5;
    } else {
      let sx: number;
      if (entity) sx = point.x < this.centerX(entity, point) ? 1 : -1;
      else {
        const b = getRoomBounds();
        sx = point.x < (b.left + b.right) / 2 ? 1 : -1; // whiff toward the middle of the room
      }
      d.set(sx, HAND.punchLift, 0);
    }
    d.normalize();
    this.flipTarget = d.x < 0 ? -1 : 1;

    const unit = this.unitWorld();
    const reach = HAND.knuckleReach * unit;
    this.punchContact.copy(this.punchPoint).addScaledVector(d, -reach);
    this.punchStart.copy(this.shown);
    const cock = chained ? HAND.punchCock * 0.6 : HAND.punchCock;
    // wind up: pull back along the punch, and a little off-axis (alternating hooks)
    this.punchCocked.copy(this.punchContact).addScaledVector(d, -cock);
    this.punchCocked.x += -d.y * this.punchSide * 0.035;
    this.punchCocked.y += d.x * this.punchSide * 0.035;
    this.punchSpeed = (cock + 0.05) / HAND.punchStrike;
  }

  /**
   * Is `e` within `reach` of `p`? Searches along the punch first, then in two rings.
   * On success the found point is left in this.tmp2.
   */
  private findTarget(e: Entity, p: THREE.Vector3, reach: number): boolean {
    const d = this.punchDir;
    for (let k = 0; k <= 4; k++) {
      const x = p.x + d.x * reach * (k / 4), y = p.y + d.y * reach * (k / 4);
      if (pickAtPoint(e, x, y)) { this.tmp2.set(x, y, 0); return true; }
    }
    for (let ring = 1; ring <= 2; ring++) {
      const r = reach * 0.5 * ring;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const x = p.x + Math.cos(a) * r, y = p.y + Math.sin(a) * r;
        if (pickAtPoint(e, x, y)) { this.tmp2.set(x, y, 0); return true; }
      }
    }
    return false;
  }

  /** While winding up / striking, follow a target that is moving away (homing fist). */
  private trackTarget() {
    const e = this.punchEntity;
    if (!e || this.punchHitDone) return;
    const p = this.punchPoint;
    if (pickAtPoint(e, p.x, p.y)) return;
    if (!this.findTarget(e, p, HAND.punchHomingReach)) return;
    const dx = this.tmp2.x - p.x, dy = this.tmp2.y - p.y;
    p.x += dx; p.y += dy;
    this.punchContact.x += dx; this.punchContact.y += dy;
    this.punchCocked.x += dx; this.punchCocked.y += dy;
  }

  private doContact() {
    this.punchHitDone = true;
    const e = this.punchEntity;
    const p = this.punchPoint;
    let landed = false;
    if (e) {
      const d = this.punchDir;
      const at = this.findTarget(e, p, HAND.punchHomingReach) ? this.tmp2.clone() : null;
      if (at) {
        landed = true;
        const info: HitInfo = {
          kind: 'punch',
          point: at,
          direction: d.clone(),
          speed: this.punchSpeed,
          strength: punchStrength(this.comboCount),
        };
        this.landHit(e, info);
        this.host.emitHand({ type: 'punch', speed: this.punchSpeed, point: at.clone() });
        this.impact = 1;
        this.impactDir.copy(d);
      }
    }
    if (!landed) {
      this.host.emitHand({ type: 'whiff', speed: this.punchSpeed, point: p.clone() });
    }
    const next = this.queue.shift();
    if (next) this.startPunch(next.point, next.entity);
  }

  // ---------------------------------------------------------------------------------
  // Per frame
  // ---------------------------------------------------------------------------------

  /** dt: real frame time. frozen: hit-stop (punch timeline / lunge pause; pointer still tracked). */
  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const animDt = frozen ? 0 : dt;
    this.time += dt;
    this.syncOverlaySize();

    // ---- pointer velocity (drives slaps, lean, stretch)
    const target = this.gripping ? this.gripTarget : this.ptr;
    if (this.hasPrev) {
      const k = damp(26, dt);
      this.tmp.copy(target).sub(this.prevPtr).divideScalar(dt);
      this.tmp.z = 0;
      if (this.tmp.lengthSq() > 900) this.tmp.setLength(30);
      this.ptrVel.lerp(this.tmp, k);
    }
    this.prevPtr.copy(target);
    this.hasPrev = true;
    this.speedValue = this.ptrVel.length();

    if ((this.swiping || this.gripping) && this.swingArmed && this.speedValue > HAND.swingSpeed
      && this.time - this.lastSwing > HAND.swingMinInterval) {
      this.swingArmed = false;
      this.lastSwing = this.time;
      this.host.emitHand({ type: 'swing', speed: this.speedValue, point: this.shown.clone() });
    } else if (this.speedValue < HAND.swingRearm) {
      this.swingArmed = true;
    }

    // ---- visibility (pop in / out)
    const keep = this.punching || this.gripping;
    const lingering = this.kind === 'touch' && this.time - this.liftTime < 0.3;
    const want = this.hasPointer && (this.inside || keep || lingering) ? 1 : 0;
    {
      const w = want ? 18 : 24, z = want ? 0.55 : 1;
      const a = w * w * (want - this.appear) - 2 * z * w * this.appearVel;
      this.appearVel += a * dt;
      this.appear += this.appearVel * dt;
      if (this.appear < 0) { this.appear = 0; this.appearVel = 0; }
    }
    if (this.appear <= 0.01 && !want) {
      this.clearOverlay();
      this.ghostCount = 0;
      return;
    }

    // ---- where: exactly at the pointer (the grab point while holding)
    this.shown.copy(target);
    this.updatePunch(animDt);

    // slap lunge: a quick shove along the motion
    if (this.lungeT >= 0) {
      this.lungeT += animDt;
      const L = 0.16;
      if (this.lungeT >= L) this.lungeT = -1;
      else this.shown.addScaledVector(this.lungeDir, Math.sin((this.lungeT / L) * Math.PI) * 0.07);
    }

    // ---- pose
    this.choosePose();
    approachPose(this.pose, this.poseTarget, damp(this.punching ? 45 : 20, dt));

    // ---- orientation
    this.updateOrientation(dt);
    this.impact = Math.max(0, this.impact - animDt * HAND.impactRecover);

    this.draw(dt);
  }

  private updatePunch(dt: number) {
    if (!this.punching) {
      this.fistW = Math.max(0, this.fistW - dt / HAND.punchReturn);
      this.oriW = Math.max(0, this.oriW - dt / HAND.punchReturn);
      this.posW = 0;
      return;
    }
    this.punchT += dt;
    const wu = this.punchWindup, st = HAND.punchStrike, rc = HAND.punchRecoil, rt = HAND.punchReturn;
    if (dt > 0 && this.punchT < wu + st) this.trackTarget();
    const t = this.punchT;
    const fist = this.tmp;
    if (t < wu) {
      fist.lerpVectors(this.punchStart, this.punchCocked, easeOut(t / wu));
      this.fistW = Math.max(this.fistW, Math.min(1, t / (wu * 0.5)));
      this.oriW = Math.max(this.oriW, easeOut(t / wu));
      this.posW = 1;
    } else if (t < wu + st) {
      fist.lerpVectors(this.punchCocked, this.punchContact, easeIn((t - wu) / st));
      this.fistW = 1;
      this.oriW = 1;
      this.posW = 1;
    } else {
      if (!this.punchHitDone) {
        this.doContact();
        if (this.punchT === 0) {
          // a queued punch started from here; its timeline takes over next frame
          this.shown.copy(this.punchContact);
          this.posW = 1;
          return;
        }
      }
      const u = t - wu - st;
      if (u < rc) {
        fist.lerpVectors(this.punchContact, this.shown, easeOut(u / rc));
        this.posW = 1;
        this.fistW = 1;
        this.oriW = 1;
      } else if (u < rc + rt) {
        const k = (u - rc) / rt;
        fist.copy(this.shown);
        this.posW = 0;
        this.fistW = 1 - k;
        this.oriW = 1 - k;
      } else {
        this.punching = false;
        this.fistW = 0;
        this.oriW = 0;
        this.posW = 0;
        return;
      }
    }
    this.shown.lerp(fist, this.posW);
  }

  private choosePose() {
    const t = this.time;
    let base: GlovePose;
    let wiggle = 0.03;
    if (this.gripping) {
      base = POSES.grip;
      wiggle = 0;
    } else if (this.swiping) {
      base = POSES.flat;
      wiggle = 0;
    } else if (this.pressed || this.hover) {
      base = POSES.anticipate;
      wiggle = this.pressed ? 0.05 : 0.12;
    } else {
      base = POSES.open;
    }
    copyPose(this.poseTarget, base);
    if (wiggle > 0) {
      const f = this.hover && !this.pressed ? 9 : 2.4;
      for (let i = 0; i < 4; i++) this.poseTarget.curl[i] = Math.max(0, this.poseTarget.curl[i] + Math.sin(t * f + i * 0.9) * wiggle);
    }
    if (this.fistW > 0) mixPose(this.poseTarget, this.poseTarget, POSES.fist, this.fistW);
  }

  private updateOrientation(dt: number) {
    const vx = this.ptrVel.x;
    let target: number;
    let flip = 1;
    if (this.gripping) {
      // holding on from above: fingers wrap down over it, swinging a little with the motion
      target = Math.PI - 0.25 + clamp(vx * 0.04, -0.4, 0.4);
    } else if (this.swiping) {
      // flat hand leaning hard into the swing
      target = clamp(vx * 0.11, -1.0, 1.0) + clamp(-this.ptrVel.y * 0.03, -0.25, 0.25) * Math.sign(vx || 1);
      flip = vx < -0.5 ? -1 : 1;
    } else {
      const idle = Math.sin(this.time * 1.4) * 0.04;
      target = HAND.idleLean + clamp(vx * HAND.leanPerSpeed, -HAND.maxLean, HAND.maxLean) + idle;
    }
    if (this.oriW > 0.001) {
      // fist: fingers (knuckles) point along the punch; mirrored when punching left
      const d = this.punchDir;
      const punchAng = Math.atan2(d.x, d.y);
      target = target + wrapAngle(punchAng - target) * this.oriW;
      flip = this.flipTarget;
    }
    const k = damp(this.oriW > 0.5 ? 60 : 22, dt);
    this.ang = wrapAngle(this.ang + wrapAngle(target - this.ang) * k);
    if (this.oriW > 0.5) this.flip = flip;
    else this.flip += (flip - this.flip) * damp(18, dt);
  }

  // ---------------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------------

  private syncOverlaySize() {
    const { width, height } = this.host.viewport();
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    if (width === this.overlayW && height === this.overlayH && dpr === this.overlayDpr) return;
    this.overlayW = width;
    this.overlayH = height;
    this.overlayDpr = dpr;
    this.overlay.width = Math.max(1, Math.round(width * dpr));
    this.overlay.height = Math.max(1, Math.round(height * dpr));
    this.drewLastFrame = true; // force a clear
  }

  private clearOverlay() {
    if (!this.drewLastFrame) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    this.drewLastFrame = false;
  }

  private draw(dt: number) {
    const g = this.ctx;
    const dpr = this.overlayDpr;
    const { width, height } = this.host.viewport();
    const ppm = getRoomBounds().pxPerMeter;
    const unitCss = clamp(HAND.gloveSize * ppm, HAND.gloveMinPx, HAND.gloveMaxPx);
    this.sprite.render(this.pose, unitCss * dpr);

    // screen placement
    this.host.stage.worldToScreen(this.shown.x, this.shown.y, width, height, this.scr);
    const s = this.cur;
    s.x = this.scr.x;
    s.y = this.scr.y;
    // touch: the glove sits a little above the fingertip so the finger doesn't hide it
    // (hits still happen exactly under the finger)
    if (this.kind === 'touch' && !this.gripping) s.y -= unitCss * HAND.touchLift * (1 - this.posW);
    s.ang = this.ang;
    s.flip = this.flip;
    s.scale = Math.max(0, this.appear);
    // squash & stretch: impact squash along the hit, otherwise stretch along the motion
    if (this.impact > 0.01) {
      const q = 1 - HAND.impactSquash * this.impact;
      s.axis = Math.atan2(-this.impactDir.y, this.impactDir.x);
      s.along = q;
      s.perp = 1 / Math.sqrt(q);
    } else if (this.speedValue > 0.4 && !this.punching) {
      const st = Math.min(HAND.maxStretch, 1 + this.speedValue * HAND.stretchPerSpeed);
      s.axis = Math.atan2(-this.ptrVel.y, this.ptrVel.x);
      s.along = st;
      s.perp = 1 / Math.sqrt(st);
    } else {
      s.axis = 0;
      s.along = 1;
      s.perp = 1;
    }
    if (this.punching && this.punchHitDone === false && this.punchT > this.punchWindup) {
      s.scale *= 1.08; // the fist "pops" as it strikes
    }

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);

    // smear ghosts (fast swipes, throws, strikes)
    const smearing = (this.swiping || this.gripping || this.lungeT >= 0) && this.speedValue > HAND.smearSpeed;
    this.ghostTimer += dt;
    if (this.ghostTimer >= 1 / 90) {
      this.ghostTimer = 0;
      const gh = this.ghosts[this.ghostHead];
      Object.assign(gh, s);
      this.ghostHead = (this.ghostHead + 1) % GHOSTS;
      this.ghostCount = Math.min(GHOSTS, this.ghostCount + 1);
    }
    if (smearing && this.ghostCount > 1) {
      const k = clamp((this.speedValue - HAND.smearSpeed) / 6, 0, 1);
      this.drawSpeedLines(g, s, unitCss, k);
      for (let i = this.ghostCount - 1; i >= 1; i--) {
        const gh = this.ghosts[(this.ghostHead - 1 - i + GHOSTS * 2) % GHOSTS];
        g.globalAlpha = 0.28 * k * (1 - i / (this.ghostCount + 1));
        this.blit(g, gh, false, unitCss);
      }
      g.globalAlpha = 1;
    }
    this.blit(g, s, true, unitCss);
    this.drewLastFrame = true;
  }

  private drawSpeedLines(g: CanvasRenderingContext2D, s: DrawState, unitCss: number, k: number) {
    const dpr = this.overlayDpr;
    const vx = this.ptrVel.x, vy = -this.ptrVel.y; // screen space (y down)
    const len = Math.hypot(vx, vy);
    if (len < 1e-3) return;
    const ux = vx / len, uy = vy / len, nx = -uy, ny = ux;
    const L = unitCss * (0.7 + 1.1 * k);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    for (const [off, lk, w] of [[-0.32, 0.8, 3], [0, 1, 3.5], [0.32, 0.65, 3]] as const) {
      const bx = s.x - ux * unitCss * 0.45 + nx * off * unitCss;
      const by = s.y - uy * unitCss * 0.45 + ny * off * unitCss;
      g.globalAlpha = 0.75 * k;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(bx - ux * L * lk, by - uy * L * lk);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  private blit(g: CanvasRenderingContext2D, s: DrawState, shadow: boolean, unitCss: number) {
    if (s.scale <= 0.01) return;
    const dpr = this.overlayDpr;
    const half = this.sprite.halfPx / dpr; // CSS px
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(s.x, s.y);
    if (s.along !== 1 || s.perp !== 1) {
      g.rotate(s.axis);
      g.scale(s.along, s.perp);
      g.rotate(-s.axis);
    }
    g.rotate(s.ang);
    // mid-flip the glove turns edge-on; never let it vanish completely
    const fx = Math.sign(s.flip || 1) * Math.max(0.2, Math.abs(s.flip));
    g.scale(fx * s.scale, s.scale);
    if (shadow) {
      const k = unitCss / 100;
      g.shadowColor = HAND.shadowColor;
      g.shadowOffsetX = HAND.shadowOffset[0] * k * dpr;
      g.shadowOffsetY = HAND.shadowOffset[1] * k * dpr;
      g.shadowBlur = HAND.shadowBlur * k * dpr;
    }
    g.drawImage(this.sprite.canvas, -half, -half, half * 2, half * 2);
    if (shadow) {
      g.shadowColor = 'rgba(0,0,0,0)';
      g.shadowBlur = 0;
      g.shadowOffsetX = 0;
      g.shadowOffsetY = 0;
    }
  }

  dispose() {
    this.overlay.remove();
  }
}

