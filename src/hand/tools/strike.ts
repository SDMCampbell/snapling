/**
 * Rod tools that strike with a head on a handle (mallet, frying pan): click = wind up overhead
 * and slam down onto the point; swipe = sideways whack (input sweep). The art is drawn with its
 * origin at the grip (held by a gloved fist), handle up (-y), head centre at (0, -L), striking
 * face at (-face, -L). At rest the face sits on the pointer.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { pickAtPoint } from '../pick';
import { HAND } from '../tuning';
import { Ghosts, SpriteCache, blit, placement, speedLines, type Box, type SpriteRef } from './art';
import type { Juice, ToolController, ToolHost } from './types';

export interface StrikeSpec {
  readonly id: 'mallet' | 'pan';
  /** Grip -> head centre, and head centre -> striking face (units). */
  readonly L: number;
  readonly face: number;
  /** Sprite bounds around the grip (units, at rest). */
  readonly box: Box;
  /** Screen rotations (rad, clockwise) for a right-side grip; mirrored on the left. */
  readonly rotIdle: number;
  readonly rotWindup: number;
  readonly rotStrike: number;
  readonly windup: number;
  readonly strike: number;
  readonly recoil: number;
  readonly ret: number;
  /** Recoil bounce (rad) after contact. */
  readonly bounce: number;
  readonly slamStrength: number;
  /** Slam direction for a right-side grip (world, y up). */
  readonly slamDir: readonly [number, number];
  readonly slamJuice: Juice;
  readonly swipeThreshold: number;
  swipeStrength(speed: number): number;
  readonly swipeLift: number;
  readonly swipeJuice: Juice;
  /** Rubber head: squash & stretch. */
  readonly squash: boolean;
  /** Metal: rings / vibrates after a hit. */
  readonly vibrate: boolean;
  /** Draw the art (origin = grip). `sq` = head squash along the head axis (1 = rest). */
  draw(g: CanvasRenderingContext2D, unitPx: number, sq: number): void;
}

type Phase = 'idle' | 'windup' | 'strike' | 'recoil' | 'return';

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = THREE.MathUtils.clamp;
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeIn = (t: number) => t * t * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class StrikeTool implements ToolController {
  readonly id: 'mallet' | 'pan';
  readonly holdUse = false;
  readonly sweeps = true;
  readonly ownSwing = false;
  readonly effects = false;

  private readonly h: ToolHost;
  private readonly sp: StrikeSpec;
  private readonly cache = new SpriteCache(40);
  private readonly ghosts = new Ghosts(5);
  private readonly pl = placement();

  /** +1: grip to the right of the face, -1: to the left. */
  private side = 1;
  private flipDraw = 1;
  private rot: number;
  private readonly grip = new THREE.Vector3();
  private readonly face = new THREE.Vector3();

  // slam
  private phase: Phase = 'idle';
  private t = 0;
  private readonly P = new THREE.Vector3();
  private target: Entity | null = null;
  private queued: { point: THREE.Vector3; entity: Entity | null } | null = null;
  private readonly fromGrip = new THREE.Vector3();
  private fromRot = 0;

  // head squash spring / vibration
  private sq = 1;
  private sqv = 0;
  private sqTarget = 1;
  private vib = 0;
  private vibT = 0;
  private lean = 0;

  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly off = new THREE.Vector3();
  private readonly restGrip = new THREE.Vector3();
  private readonly strikeGrip = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();

  constructor(host: ToolHost, spec: StrikeSpec) {
    this.h = host;
    this.sp = spec;
    this.id = spec.id;
    this.rot = spec.rotIdle;
  }

  get busy() { return this.phase !== 'idle'; }
  get anchor(): THREE.Vector3 { return this.face; }

  equip() {
    this.phase = 'idle';
    this.queued = null;
    this.pickSide(true);
    this.flipDraw = this.side;
    this.rot = this.sp.rotIdle * this.side;
    this.sq = 1;
    this.sqv = 0;
    this.ghosts.clear();
  }

  reset() { this.queued = null; }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  useStart() { /* */ }
  useEnd() { /* */ }

  /** Offset (world) from the grip to art point (lx, ly) (units) at screen rotation `rot`, side `s`. */
  private localOffset(lx: number, ly: number, rot: number, s: number, out: THREE.Vector3) {
    const u = this.h.unitWorld();
    const X = s * lx * u, Y = ly * u; // screen-like (y down), metres
    const c = Math.cos(rot), sn = Math.sin(rot);
    return out.set(X * c - Y * sn, -(X * sn + Y * c), 0);
  }

  /** Offset (world) from the grip to the striking face. */
  private faceOffset(rot: number, s: number, out: THREE.Vector3) {
    return this.localOffset(-this.sp.face, -this.sp.L, rot, s, out);
  }

  /** Grip on the roomier side of the pointer (with hysteresis). */
  private pickSide(force: boolean) {
    const b = getRoomBounds();
    const mid = (b.left + b.right) / 2 + (b.right - b.left) * 0.12;
    const x = this.h.ptr.x;
    if (force) this.side = x < mid ? 1 : -1;
    else if (this.side === 1 && x > mid + 0.15) this.side = -1;
    else if (this.side === -1 && x < mid - 0.15) this.side = 1;
  }

  // ---------------------------------------------------------------------------------
  // Gestures
  // ---------------------------------------------------------------------------------

  tap(point: THREE.Vector3, entity: Entity | null) {
    if (this.phase !== 'idle' && this.phase !== 'return') {
      this.queued = { point: point.clone(), entity };
      return;
    }
    this.startSlam(point, entity);
  }

  private startSlam(point: THREE.Vector3, entity: Entity | null) {
    this.phase = 'windup';
    this.t = 0;
    this.P.copy(point).setZ(0);
    this.target = entity;
    this.fromGrip.copy(this.grip);
    this.fromRot = this.rot;
    if (this.sp.squash) this.sqTarget = 0.86; // gather
  }

  swipeHit(entity: Entity, point: THREE.Vector3, speed: number, dir: THREE.Vector3): boolean {
    if (this.phase === 'windup' || this.phase === 'strike') return false;
    if (speed < this.sp.swipeThreshold) return false;
    const d = this.tmp.copy(dir);
    d.y += this.sp.swipeLift;
    d.normalize();
    this.h.hit(entity, {
      kind: 'whack',
      point,
      direction: d,
      speed,
      strength: this.sp.swipeStrength(speed),
    }, this.sp.swipeJuice);
    this.contactFx(0.7);
    return true;
  }

  private contactFx(k: number) {
    if (this.sp.squash) {
      this.sq = 1 - 0.4 * k;
      this.sqv = 0;
      this.sqTarget = 1;
    }
    if (this.sp.vibrate) {
      this.vib = 0.16 * k;
      this.vibT = 0;
    }
  }

  /** The target moved off the slam point: follow it within reach (homing). */
  private findNear(e: Entity | null, p: THREE.Vector3, reach: number): Entity | null {
    const test = (x: number, y: number): Entity | null => {
      if (e) return pickAtPoint(e, x, y) ? e : null;
      return this.h.entityAt(x, y);
    };
    let hit = test(p.x, p.y);
    if (hit) { this.tmp2.copy(p); return hit; }
    for (let ring = 1; ring <= 3; ring++) {
      const r = (reach * ring) / 3;
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k / 10) * Math.PI * 2;
        const x = p.x + Math.cos(a) * r, y = p.y + Math.sin(a) * r;
        hit = test(x, y);
        if (hit) { this.tmp2.set(x, y, 0); return hit; }
      }
    }
    return null;
  }

  private doContact() {
    const sp = this.sp;
    const e = this.findNear(this.target, this.P, HAND.punchHomingReach) ?? this.findNear(null, this.P, 0.12);
    const s = this.side;
    if (e) {
      const at = this.tmp2.clone();
      this.h.hit(e, {
        kind: 'whack',
        point: at,
        direction: new THREE.Vector3(sp.slamDir[0] * s, sp.slamDir[1], 0),
        speed: 7,
        strength: sp.slamStrength,
      }, sp.slamJuice);
      this.h.emit('punch', at, 7);
    } else {
      const b = getRoomBounds();
      if (this.P.y - b.floor < 0.2) {
        this.h.burst('dust', this.tmp.set(this.P.x, b.floor + 0.02, 0));
        this.h.shake(0.12);
      }
      this.h.emit('whiff', this.P, 7);
    }
    this.contactFx(1);
  }

  // ---------------------------------------------------------------------------------
  // Per frame
  // ---------------------------------------------------------------------------------

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    const sp = this.sp;
    const animDt = frozen ? 0 : dt;
    if (this.phase === 'idle') this.pickSide(false);
    const s = this.side;

    // rest pose: the face on the pointer, leaning with the motion
    const leanTarget = h.swiping ? clamp(-h.vel.x * 0.07, -0.7, 0.7) : clamp(-h.vel.x * 0.035, -0.35, 0.35);
    this.lean += (leanTarget - this.lean) * damp(16, dt);
    const rotRest = sp.rotIdle * s + this.lean + Math.sin(h.time * 1.6) * 0.03;
    const restGrip = this.restGrip.copy(h.ptr).sub(this.faceOffset(rotRest, s, this.off));

    if (this.phase === 'idle') {
      this.rot = rotRest;
      this.grip.copy(restGrip);
    } else {
      this.t += animDt;
      // homing during the wind-up / strike
      if ((this.phase === 'windup' || this.phase === 'strike') && animDt > 0 && this.target) {
        if (!pickAtPoint(this.target, this.P.x, this.P.y) && this.findNear(this.target, this.P, HAND.punchHomingReach)) {
          this.P.copy(this.tmp2);
        }
      }
      const rotW = sp.rotWindup * s, rotS = sp.rotStrike * s;
      const strikeGrip = this.strikeGrip.copy(this.P).sub(this.faceOffset(rotS, s, this.off));
      const W = sp.windup, S = sp.strike, R = sp.recoil, T = sp.ret;
      let t = this.t;
      if (this.phase === 'windup') {
        const k = easeOut(Math.min(1, t / W));
        this.grip.lerpVectors(this.fromGrip, strikeGrip, k);
        this.rot = this.fromRot + wrapAngle(rotW - this.fromRot) * k;
        if (t >= W) {
          this.phase = 'strike';
          this.t = t - W;
          t = this.t;
          h.emit('swing', this.P, 7);
          if (sp.squash) this.sqTarget = 1.2; // stretch on the way down
        }
      }
      if (this.phase === 'strike') {
        const k = easeIn(Math.min(1, t / S));
        this.grip.copy(strikeGrip);
        this.rot = rotW + (rotS - rotW) * k;
        if (t >= S) {
          this.rot = rotS;
          this.doContact();
          this.phase = 'recoil';
          this.t = 0;
          t = 0;
        }
      }
      if (this.phase === 'recoil') {
        const k = Math.min(1, t / R);
        this.grip.copy(strikeGrip);
        // bounce back up off the target, then settle
        this.rot = rotS - s * sp.bounce * Math.sin(k * Math.PI) * (1 - k * 0.5);
        if (t >= R) {
          this.phase = 'return';
          this.t = 0;
          t = 0;
          this.fromGrip.copy(this.grip);
          this.fromRot = this.rot;
          if (this.queued) {
            const q = this.queued;
            this.queued = null;
            this.startSlam(q.point, q.entity);
          }
        }
      }
      if (this.phase === 'return') {
        const k = smooth(Math.min(1, t / T));
        this.grip.lerpVectors(this.fromGrip, restGrip, k);
        this.rot = this.fromRot + wrapAngle(rotRest - this.fromRot) * k;
        if (t >= T) this.phase = 'idle';
      }
    }
    this.face.copy(this.grip).add(this.faceOffset(this.rot, s, this.off));

    // head squash spring (wobbly rubber) / ring vibration (metal)
    if (sp.squash && animDt > 0) {
      const a = -520 * (this.sq - this.sqTarget) - 13 * this.sqv;
      this.sqv += a * animDt;
      this.sq = clamp(this.sq + this.sqv * animDt, 0.5, 1.4);
      if (this.phase === 'idle' || this.phase === 'return') this.sqTarget = 1;
    }
    if (this.vib > 0) {
      this.vibT += animDt;
      this.vib *= Math.exp(-7 * animDt);
      if (this.vib < 0.002) this.vib = 0;
    }
    this.flipDraw += (s - this.flipDraw) * damp(20, dt);
  }

  draw(g: CanvasRenderingContext2D, dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss();
    const sq = this.sp.squash ? Math.round(this.sq * 40) / 40 : 1;
    const sprite: SpriteRef = this.cache.get(`s${sq}`, unitCss * dpr, this.sp.box, (gg, u) => this.sp.draw(gg, u, sq));
    h.toScreen(this.grip.x, this.grip.y, this.scr);
    const p = this.pl;
    p.x = this.scr.x;
    p.y = this.scr.y;
    const vib = this.vib > 0 ? Math.sin(this.vibT * 70) * this.vib : 0;
    p.ang = this.rot + vib;
    p.flip = this.flipDraw;
    p.scale = h.appear;
    p.axis = 0; p.along = 1; p.perp = 1;

    const fast = (this.phase === 'strike') || (h.swiping && h.speed > HAND.smearSpeed);
    this.ghosts.push(p, sprite, dt);
    if (fast) {
      const k = this.phase === 'strike' ? 1 : clamp((h.speed - HAND.smearSpeed) / 6, 0, 1);
      if (this.phase !== 'strike') {
        h.toScreen(this.face.x, this.face.y, this.scr2);
        speedLines(g, this.scr2.x, this.scr2.y, h.vel.x, -h.vel.y, unitCss, k, dpr);
      }
      this.ghosts.draw(g, dpr, k, 0.32);
    }
    blit(g, sprite, p, dpr, unitCss);
    // the gloved fist on the handle (the wrist comes from below)
    const handleAng = p.ang - Math.PI / 2;
    h.drawFist(g, p.x, p.y, handleAng, Math.sin(p.ang) >= 0 ? 1 : -1, p.scale);
    if (this.sp.vibrate && this.vib > 0.01) this.drawRing(g, unitCss, dpr);
  }

  /** Little "boinngg" lines around a ringing pan. */
  private drawRing(g: CanvasRenderingContext2D, unitCss: number, dpr: number) {
    const h = this.h;
    const c = this.tmp.copy(this.grip).add(this.localOffset(0, -this.sp.L, this.rot, this.side, this.off));
    h.toScreen(c.x, c.y, this.scr2);
    const k = clamp(this.vib / 0.16, 0, 1);
    const R = unitCss * (this.sp.face + 0.16);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = 'round';
    g.lineWidth = 3;
    const wob = Math.sin(this.vibT * 50) > 0 ? 1 : 0.85;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const a0 = (side < 0 ? Math.PI : 0) + (i - 1) * 0.42;
        g.strokeStyle = `rgba(74,44,58,${(0.75 * k).toFixed(3)})`;
        g.beginPath();
        g.arc(this.scr2.x, this.scr2.y, R * wob + i * 2, a0 - 0.14, a0 + 0.14);
        g.stroke();
      }
    }
  }
}
