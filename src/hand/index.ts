import * as THREE from 'three';
import type { BurstKind, Entity, HandEvent, HitInfo, HitResult } from '../core/contracts';
import { ROOM_COVE_RADIUS, ROOM_HALF, ROOM_HEIGHT } from '../engine/constants';
import { HandModel, POSES, approachPose, copyPose, makePose, mixPose, type HandPose } from './model';
import { HAND, punchStrength, slapStrength } from './tuning';

export { HAND } from './tuning';

/** What the hand needs from the engine. */
export interface HandHost {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** Smoothed camera focus (the creature). */
  readonly focus: THREE.Vector3;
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

// Inner core of the coved room: the room interior = this box grown by the cove radius.
const CORE_HALF = new THREE.Vector3(ROOM_HALF - ROOM_COVE_RADIUS, ROOM_HEIGHT / 2 - ROOM_COVE_RADIUS, ROOM_HALF - ROOM_COVE_RADIUS);
const CORE_CENTER_Y = ROOM_HEIGHT / 2;
const _q = new THREE.Vector3();

/** Pull p inside the (rounded) room, keeping `margin` from every surface. */
export function clampInsideRoom(p: THREE.Vector3, margin: number): THREE.Vector3 {
  _q.set(
    clamp(p.x, -CORE_HALF.x, CORE_HALF.x),
    clamp(p.y - CORE_CENTER_Y, -CORE_HALF.y, CORE_HALF.y) + CORE_CENTER_Y,
    clamp(p.z, -CORE_HALF.z, CORE_HALF.z),
  );
  const r = ROOM_COVE_RADIUS - margin;
  const dx = p.x - _q.x, dy = p.y - _q.y, dz = p.z - _q.z;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > r * r) {
    const k = r / Math.sqrt(d2);
    p.set(_q.x + dx * k, _q.y + dy * k, _q.z + dz * k);
  }
  return p;
}

interface QueuedPunch {
  ray: THREE.Ray;
  entity: Entity | null;
}

/**
 * The player's hand: a cartoon glove that is the cursor, and the thing that punches,
 * slaps, grabs and throws. Driven by the engine's InputController; renders itself.
 */
export class Hand {
  readonly model = new HandModel();
  private readonly host: HandHost;

  // --- pointer / visibility ----------------------------------------------------
  private readonly ndc = new THREE.Vector2();
  private hasPointer = false;
  private kind: PointerKind = 'mouse';
  private inside = false; // mouse over canvas / finger down
  private liftTime = -1;
  private appear = 0;
  private appearVel = 0;
  private everShown = false;

  // --- intent flags (set by input) --------------------------------------------
  private hover = false;
  private pressed = false;
  private swiping = false;
  private gripping = false;
  private readonly gripTarget = new THREE.Vector3();

  // --- follow spring ------------------------------------------------------------
  private readonly target = new THREE.Vector3(); // where the cursor wants the hand
  private readonly pos = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly prevTarget = new THREE.Vector3();
  private readonly ptrVel = new THREE.Vector3();
  private hasPrevTarget = false;
  private speedValue = 0;
  private swingArmed = true;
  private lastSwing = -10;

  // --- punch ----------------------------------------------------------------------
  private punching = false;
  private punchT = 0;
  private punchWindup: number = HAND.punchWindup;
  private punchSide = 1;
  private punchHitDone = false;
  private punchEntity: Entity | null = null;
  private readonly punchRay = new THREE.Ray();
  private readonly punchStart = new THREE.Vector3();
  private readonly punchCocked = new THREE.Vector3();
  private readonly punchContact = new THREE.Vector3();
  private readonly punchDir = new THREE.Vector3();
  private punchSpeed = 0;
  private readonly queue: QueuedPunch[] = [];
  private comboCount = 0;
  private lastPunchTime = -10;
  private fistW = 0;
  private oriW = 0;
  private posW = 0;
  private impact = 0;

  // --- slap ---------------------------------------------------------------------------
  private lungeT = -1;
  private readonly lungePoint = new THREE.Vector3();
  private palmYaw = 0;

  // --- animation ----------------------------------------------------------------------
  private time = 0;
  private readonly pose: HandPose = copyPose(makePose([0, 0, 0, 0], 0, 0, 0), POSES.open);
  private readonly poseTarget: HandPose = copyPose(makePose([0, 0, 0, 0], 0, 0, 0), POSES.open);

  // --- scratch ------------------------------------------------------------------------
  private readonly raycaster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane();
  private readonly camPos = new THREE.Vector3();
  private readonly camFwd = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private readonly toCam = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly shown = new THREE.Vector3();
  private readonly qBase = new THREE.Quaternion();
  private readonly qPunch = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly mRoot = new THREE.Matrix4();
  private readonly mTmp = new THREE.Matrix4();

  constructor(host: HandHost) {
    this.host = host;
    host.scene.add(this.model.root);
    this.model.setVisible(false);
  }

  /** Current hand speed (m/s), from the pointer's motion on the hand plane. */
  get speed() { return this.speedValue; }
  /** World-space hand velocity estimate (m/s). Do not mutate. */
  get velocity(): THREE.Vector3 { return this.ptrVel; }
  get isPunching() { return this.punching; }

  // ---------------------------------------------------------------------------------
  // Input API
  // ---------------------------------------------------------------------------------

  /** Pointer position in NDC (-1..1) for the hand's display (touch: already offset). */
  setPointer(ndcX: number, ndcY: number, kind: PointerKind) {
    this.ndc.set(ndcX, ndcY);
    this.kind = kind;
    this.hasPointer = true;
  }

  /** Mouse entered/left the canvas, or finger down (true) / lifted (false). */
  setInside(v: boolean) {
    if (v === this.inside) return;
    this.inside = v;
    if (!v) this.liftTime = this.time;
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
    this.host.emitHand({ type: s >= HAND.throwSpeed ? 'throw' : 'release', speed: s, point: this.pos.clone() });
  }

  /**
   * Quick tap: jab along `ray`. `entity` is what was under the finger (may be null = whiff).
   * Rapid taps queue up (max 2) and chain without a full wind-up.
   */
  punch(ray: THREE.Ray, entity: Entity | null) {
    if (this.punching && !this.punchHitDone) {
      if (this.queue.length < HAND.maxQueuedPunches) this.queue.push({ ray: ray.clone(), entity });
      return;
    }
    this.startPunch(ray, entity);
  }

  /**
   * The swiping hand passed over `entity` at `point`. Returns true if it counted as a slap.
   * `rayDir` is used as a fallback direction when the hand is barely moving.
   */
  slap(entity: Entity, point: THREE.Vector3, rayDir: THREE.Vector3): boolean {
    const speed = this.speedValue;
    if (speed < HAND.slapThresholdSpeed) return false;
    const dir = this.tmp2.copy(this.ptrVel);
    if (dir.lengthSq() < 1e-6) dir.copy(rayDir);
    dir.normalize();
    const info: HitInfo = {
      kind: 'slap',
      point: point.clone(),
      direction: dir.clone(),
      speed,
      strength: slapStrength(speed),
    };
    this.landHit(entity, info);
    this.lungeT = 0;
    this.lungePoint.copy(point);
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
    h.burst('impact', info.point);
    if (!res && s >= HAND.debrisStrength) h.burst('debris', info.point);
    if (ko) h.burst('stars', info.point);
    return res;
  }

  private startPunch(ray: THREE.Ray, entity: Entity | null) {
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
    this.punchRay.copy(ray);

    // Where will the fist land?
    let dist: number | null = entity ? pickDistance(entity, ray) : null;
    if (dist === null) {
      // whiff: a bit past the hand plane
      const t = ray.distanceToPlane(this.plane);
      dist = (t ?? 2) + 0.3;
      if (entity) this.punchEntity = null;
    }
    ray.at(dist, this.punchContact);
    this.punchDir.copy(ray.direction);
    this.punchDir.y -= HAND.punchDown;
    this.punchDir.normalize();
    // fist centre sits a little before the surface
    this.punchContact.addScaledVector(ray.direction, -0.045 * HAND.scale);
    clampInsideRoom(this.punchContact, HAND.floorMargin);

    this.punchStart.copy(this.shown);
    this.toCam.copy(this.camPos).sub(this.punchStart).normalize();
    this.punchCocked
      .copy(this.punchStart)
      .addScaledVector(this.toCam, chained ? HAND.punchCock * 0.5 : HAND.punchCock)
      .addScaledVector(this.camRight, this.punchSide * HAND.hookSide);
    clampInsideRoom(this.punchCocked, HAND.wallMargin);
    this.punchSpeed = this.punchCocked.distanceTo(this.punchContact) / HAND.punchStrike;
  }

  private doContact() {
    this.punchHitDone = true;
    const e = this.punchEntity;
    let landed = false;
    if (e) {
      const d = pickDistance(e, this.punchRay);
      if (d !== null) {
        landed = true;
        const point = this.punchRay.at(d, new THREE.Vector3());
        const info: HitInfo = {
          kind: 'punch',
          point,
          direction: this.punchDir.clone(),
          speed: this.punchSpeed,
          strength: punchStrength(this.comboCount),
        };
        this.landHit(e, info);
        this.host.emitHand({ type: 'punch', speed: this.punchSpeed, point: point.clone() });
        this.impact = 1;
      }
    }
    if (!landed) {
      this.host.emitHand({ type: 'whiff', speed: this.punchSpeed, point: this.punchContact.clone() });
    }
    // Chain the next queued punch right away.
    const next = this.queue.shift();
    if (next) this.startPunch(next.ray, next.entity);
  }

  // ---------------------------------------------------------------------------------
  // Per frame
  // ---------------------------------------------------------------------------------

  /**
   * dt: real frame time. frozen: hit-stop is active (punch timeline / lunge pause,
   * but the hand keeps following the cursor).
   */
  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const animDt = frozen ? 0 : dt;
    this.time += dt;
    const cam = this.host.camera;
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    this.camPos.set(e[12], e[13], e[14]);
    this.camRight.set(e[0], e[1], e[2]).normalize();
    this.camUp.set(e[4], e[5], e[6]).normalize();
    this.camFwd.set(-e[8], -e[9], -e[10]).normalize();

    // ---- target on the camera-facing plane through the focus, pulled toward the camera
    const focusDist = this.tmp.copy(this.host.focus).sub(this.camPos).dot(this.camFwd);
    const planeDist = Math.max(0.35, focusDist - HAND.pull);
    this.plane.setFromNormalAndCoplanarPoint(this.camFwd, this.tmp.copy(this.camPos).addScaledVector(this.camFwd, planeDist));
    if (this.hasPointer) {
      this.raycaster.setFromCamera(this.ndc, cam);
      const hit = this.raycaster.ray.intersectPlane(this.plane, this.tmp);
      if (hit) this.target.copy(hit);
    }
    if (this.gripping) this.target.copy(this.gripTarget).addScaledVector(this.camFwd, -0.05);
    clampInsideRoom(this.target, HAND.wallMargin);

    // ---- pointer velocity (drives slaps, tilt, squash)
    if (this.hasPrevTarget) {
      const k = damp(28, dt);
      this.tmp.copy(this.target).sub(this.prevTarget).divideScalar(dt);
      if (this.tmp.lengthSq() > 900) this.tmp.setLength(30);
      this.ptrVel.lerp(this.tmp, k);
    }
    this.prevTarget.copy(this.target);
    this.hasPrevTarget = true;
    this.speedValue = this.ptrVel.length();

    // swing (whoosh) while the hand is "loaded"
    if ((this.swiping || this.gripping) && this.swingArmed && this.speedValue > HAND.swingSpeed
      && this.time - this.lastSwing > HAND.swingMinInterval) {
      this.swingArmed = false;
      this.lastSwing = this.time;
      this.host.emitHand({ type: 'swing', speed: this.speedValue, point: this.pos.clone() });
    } else if (this.speedValue < HAND.swingRearm) {
      this.swingArmed = true;
    }

    // ---- visibility (pop in / out)
    const keepForPunch = this.punching || this.gripping;
    const lingering = this.kind === 'touch' && this.time - this.liftTime < 0.35;
    const want = this.hasPointer && (this.inside || keepForPunch || lingering) ? 1 : 0;
    if (want && this.appear < 0.02 && !this.everShown) {
      // appearing: start at the cursor instead of flying in
      this.pos.copy(this.target);
      this.vel.set(0, 0, 0);
    }
    {
      const w = want ? 16 : 22, z = want ? 0.5 : 1;
      const a = w * w * (want - this.appear) - 2 * z * w * this.appearVel;
      this.appearVel += a * dt;
      this.appear += this.appearVel * dt;
      if (this.appear < 0) { this.appear = 0; this.appearVel = 0; }
    }
    const visible = this.appear > 0.01;
    this.model.setVisible(visible);
    if (visible) this.everShown = true;
    if (!visible && !want) {
      this.everShown = false;
      return;
    }

    // ---- follow spring (sub-stepped)
    const omega = this.gripping ? HAND.gripFollowOmega : HAND.followOmega;
    const zeta = HAND.followZeta;
    let remaining = dt;
    while (remaining > 1e-6) {
      const h = Math.min(remaining, 1 / 120);
      remaining -= h;
      const ax = omega * omega * (this.target.x - this.pos.x) - 2 * zeta * omega * this.vel.x;
      const ay = omega * omega * (this.target.y - this.pos.y) - 2 * zeta * omega * this.vel.y;
      const az = omega * omega * (this.target.z - this.pos.z) - 2 * zeta * omega * this.vel.z;
      this.vel.x += ax * h; this.vel.y += ay * h; this.vel.z += az * h;
      this.pos.x += this.vel.x * h; this.pos.y += this.vel.y * h; this.pos.z += this.vel.z * h;
    }

    // idle bob
    const bob = this.gripping || this.punching ? 0 : 1;
    this.shown.copy(this.pos).addScaledVector(this.camUp, Math.sin(this.time * 2.1) * 0.006 * bob);

    // ---- punch timeline
    this.updatePunch(animDt);

    // ---- slap lunge toward the contact point
    if (this.lungeT >= 0) {
      this.lungeT += animDt;
      const L = 0.17;
      if (this.lungeT >= L) this.lungeT = -1;
      else {
        const w = Math.sin((this.lungeT / L) * Math.PI) * 0.75;
        this.shown.lerp(this.lungePoint, w);
      }
    }
    clampInsideRoom(this.shown, HAND.floorMargin);

    // ---- pose
    this.choosePose();
    approachPose(this.pose, this.poseTarget, damp(this.punching ? 40 : 20, dt));
    this.model.apply(this.pose);

    // ---- orientation
    this.updateOrientation(dt);

    // ---- compose root matrix: T * squash(velocity) * squash(impact) * R * S
    const sc = HAND.scale * Math.max(0, this.appear);
    this.mRoot.makeRotationFromQuaternion(this.qBase);
    this.mRoot.scale(this.tmp.set(sc, sc, sc));
    const stretch = 1 + Math.min(0.2, this.speedValue * 0.022);
    if (this.speedValue > 0.3) {
      this.dirScale(this.mTmp, this.tmp.copy(this.ptrVel).normalize(), stretch);
      this.mRoot.premultiply(this.mTmp);
    }
    if (this.impact > 0.01) {
      this.dirScale(this.mTmp, this.punchDir, 1 - 0.28 * this.impact);
      this.mRoot.premultiply(this.mTmp);
    }
    this.impact = Math.max(0, this.impact - animDt * 7);
    this.mRoot.setPosition(this.shown);
    this.model.root.matrix.copy(this.mRoot);
    this.model.root.matrixWorldNeedsUpdate = true;
  }

  /** Volume-preserving scale by `s` along unit `d`. */
  private dirScale(out: THREE.Matrix4, d: THREE.Vector3, s: number) {
    const a = 1 / Math.sqrt(s);
    const b = s - a;
    const x = d.x, y = d.y, z = d.z;
    out.set(
      a + b * x * x, b * x * y, b * x * z, 0,
      b * y * x, a + b * y * y, b * y * z, 0,
      b * z * x, b * z * y, a + b * z * z, 0,
      0, 0, 0, 1,
    );
    return out;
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
    const t = this.punchT;
    const fist = this.tmp;
    if (t < wu) {
      fist.lerpVectors(this.punchStart, this.punchCocked, easeOut(t / wu));
      this.fistW = Math.max(this.fistW, Math.min(1, t / (wu * 0.6)));
      this.oriW = Math.max(this.oriW, easeOut(t / wu));
      this.posW = 1;
    } else if (t < wu + st) {
      fist.lerpVectors(this.punchCocked, this.punchContact, easeIn((t - wu) / st));
      this.fistW = 1;
      this.oriW = 1;
      this.posW = 1;
    } else {
      if (!this.punchHitDone) {
        this.shown.copy(this.punchContact);
        this.doContact();
        if (this.punchT === 0) {
          // a queued punch started from the contact point; its timeline takes over next frame
          this.posW = 1;
          return;
        }
      }
      const u = t - wu - st;
      if (u < rc) {
        fist.lerpVectors(this.punchContact, this.shown, easeOut(u / rc));
        this.posW = 1;
        this.fistW = 1;
        this.oriW = 1 - 0.4 * (u / rc);
      } else if (u < rc + rt) {
        const k = (u - rc) / rt;
        fist.copy(this.shown);
        this.posW = 0;
        this.fistW = 1 - k;
        this.oriW = 0.6 * (1 - k);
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
    let base: HandPose;
    let wiggle = 0.035;
    if (this.gripping) {
      base = POSES.grip;
      wiggle = 0;
    } else if (this.swiping) {
      base = POSES.flat;
      wiggle = 0;
    } else if (this.pressed || this.hover) {
      base = POSES.anticipate;
      wiggle = this.pressed ? 0.06 : 0.13;
    } else {
      base = POSES.open;
    }
    copyPose(this.poseTarget, base);
    if (wiggle > 0) {
      const f = this.hover && !this.pressed ? 9 : 2.6;
      for (let i = 0; i < 4; i++) this.poseTarget.curl[i] += Math.sin(t * f + i * 0.9) * wiggle;
    }
    if (this.fistW > 0) mixPose(this.poseTarget, this.poseTarget, POSES.fist, this.fistW);
  }

  private updateOrientation(dt: number) {
    // camera-space velocity for lean
    const vx = this.ptrVel.dot(this.camRight);
    const vy = this.ptrVel.dot(this.camUp);
    const yawTarget = this.swiping
      ? -Math.sign(vx) * 1.15 * clamp((Math.abs(vx) - 0.4) / 3, 0, 1)
      : 0;
    this.palmYaw += (yawTarget - this.palmYaw) * damp(14, dt);

    const idle = this.gripping || this.punching ? 0 : 1;
    this.euler.set(
      -0.42 + clamp(vy * 0.035, -0.35, 0.35) + (this.gripping ? -0.15 : 0),
      0.32 + this.palmYaw,
      0.2 + clamp(vx * 0.05, -0.5, 0.5) + Math.sin(this.time * 1.3) * 0.04 * idle,
      'YXZ',
    );
    this.qBase.setFromEuler(this.euler).premultiply(this.host.camera.quaternion);

    if (this.oriW > 0.001) {
      // fist seen from behind: back of the hand toward the camera, leaning into the punch,
      // turned and rolled toward the hook side (unwinds as it lands)
      const strike = Math.min(1, this.punchT / (this.punchWindup + HAND.punchStrike));
      const side = this.punchSide;
      this.euler.set(-0.3 - 0.15 * strike, 0.15 + side * (1.0 - 0.2 * strike), side * (0.3 - 0.2 * strike), 'YXZ');
      this.qPunch.setFromEuler(this.euler).premultiply(this.host.camera.quaternion);
      this.qBase.slerp(this.qPunch, this.oriW);
    }
  }

  dispose() {
    this.model.dispose();
  }
}
