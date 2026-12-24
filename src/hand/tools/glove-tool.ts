/**
 * Glove-type tools (the bare glove and the boxing gloves): punch on click / tap (homing fist,
 * combos, queued jabs), hit on swipe, grab & throw on hold. Drawn exactly at the pointer.
 */
import * as THREE from 'three';
import type { Entity, HitKind } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { POSES, approachPose, copyPose, makePose, mixPose, type GlovePose, type PoseSprite } from '../glove';
import { pickAtPoint } from '../pick';
import { HAND } from '../tuning';
import { Ghosts, OUTLINE, blit, placement, speedLines } from './art';
import { Cooldown } from './cooldown';
import type { ImpactSpec, ToolController, ToolHost } from './types';

export interface GloveStyle {
  readonly id: 'hand' | 'boxing' | 'overkill';
  /** Draw size vs the glove unit. */
  readonly size: number;
  /** Two gloves (the off glove drawn behind, swapping sides with each punch). */
  readonly pair: boolean;
  readonly windup: number;
  readonly strike: number;
  readonly recoil: number;
  readonly ret: number;
  /** Wind-up pull-back (m) and knuckle reach from the palm centre (units). */
  readonly cock: number;
  readonly reach: number;
  punchStrength(combo: number): number;
  /** Multiplier on shake / hit-stop. */
  readonly juice: number;
  readonly swipeKind: HitKind;
  readonly swipeThreshold: number;
  swipeStrength(speed: number): number;
  /** Swipe with a fist (hook) instead of a flat hand. */
  readonly swipeFist: boolean;
  makeSprite(): PoseSprite;
  makeBackSprite?(): PoseSprite;
  /**
   * Impact frame for a landed hit: `strength` as landed, `chain` = landed hits in a row before this
   * one (punches and swipes, each within chainWindow of the last), `swipe` = a swipe hit.
   */
  impact?(strength: number, chain: number, swipe: boolean): ImpactSpec | null;
  /** Seconds between landed hits that keep the chain going (default HAND.comboWindow). */
  readonly chainWindow?: number;
  /**
   * Seconds (live time) between punches and swipe hits: a press while it runs does nothing, and the
   * cursor shows a sweep until it's ready. With a cooldown the punch-strength combo also counts in live
   * time over chainWindow (HAND.comboWindow would be shorter than the cooldown).
   */
  readonly cooldown?: number;
  /** Drawn under the glove (screen CSS px at the glove's centre): auras and the like. */
  drawBehind?(g: CanvasRenderingContext2D, x: number, y: number, unitCss: number, dpr: number, time: number, charge: number): void;
}

interface QueuedPunch {
  point: THREE.Vector3;
  entity: Entity | null;
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = THREE.MathUtils.clamp;
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeIn = (t: number) => t * t;
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class GloveTool implements ToolController {
  readonly id: 'hand' | 'boxing' | 'overkill';
  readonly holdUse = false;
  readonly sweeps = true;
  readonly ownSwing = false;
  readonly effects = false;

  private readonly h: ToolHost;
  private readonly st: GloveStyle;
  private readonly sprite: PoseSprite;
  private readonly backSprite: PoseSprite | null;

  /** Where the glove is drawn (palm centre, world). */
  private readonly shown = new THREE.Vector3();

  // --- punch ----------------------------------------------------------------------
  private punching = false;
  private punchT = 0;
  private punchWindup = 0;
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
  /** Landed hits in a row (impact frames escalate with it). */
  private chain = 0;
  private lastLanded = -10;
  /** Time that excludes freezes (hit-stop, impact frames), so a long freeze never breaks a chain. */
  private liveTime = 0;
  private fistW = 0;
  private oriW = 0;
  private posW = 0;
  private impact = 0;
  private readonly impactDir = new THREE.Vector3(1, 0, 0);
  /** Between super punches (styles with a cooldown); `readyPing` flashes a ring when it comes back. */
  private readonly cool: Cooldown | null;
  private readyPing = 0;

  // --- swipe lunge ------------------------------------------------------------------
  private lungeT = -1;
  private readonly lungeDir = new THREE.Vector3();

  // --- animation ----------------------------------------------------------------------
  private readonly pose: GlovePose = copyPose(makePose([0, 0, 0, 0], 0, 0, 0), POSES.open);
  private readonly poseTarget: GlovePose = copyPose(makePose([0, 0, 0, 0], 0, 0, 0), POSES.open);
  private ang: number = HAND.idleLean;
  private flip = 1;
  private flipTarget = 1;
  /** Boxing: the off glove's side offset (units), sliding across when the punching side swaps. */
  private backX = -0.42;
  private readonly ghosts = new Ghosts(5);
  private readonly cur = placement();
  private readonly back = placement();

  // --- scratch ------------------------------------------------------------------------
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();

  constructor(host: ToolHost, style: GloveStyle) {
    this.h = host;
    this.st = style;
    this.id = style.id;
    this.sprite = style.makeSprite();
    this.backSprite = style.makeBackSprite?.() ?? null;
    this.punchWindup = style.windup;
    this.cool = style.cooldown ? new Cooldown(style.cooldown) : null;
  }

  get busy() { return this.punching; }
  /** Remaining cooldown, 1 just used .. 0 ready. */
  get cooldown() { return this.cool?.fraction ?? 0; }
  get anchor(): THREE.Vector3 { return this.shown; }

  equip() {
    this.shown.copy(this.h.ptr);
    // (equip also runs when the cursor pops back in: the cooldown carries on, so a fresh touch can't skip it;
    // it only runs down while the tool is out, so swapping tools doesn't skip it either)
    this.ghosts.clear();
    this.punching = false;
    this.fistW = this.oriW = this.posW = 0;
    this.queue.length = 0;
  }

  reset() {
    this.queue.length = 0;
  }

  grabStart() { /* pose follows host.gripping */ }
  grabEnd() { /* */ }
  useStart() { /* glove: hold = grab (input) */ }
  useEnd() { /* */ }

  // ---------------------------------------------------------------------------------
  // Gestures
  // ---------------------------------------------------------------------------------

  tap(point: THREE.Vector3, entity: Entity | null) {
    if (this.cool) {
      // one super punch per cooldown: a press before it's ready does nothing (no queue either)
      if (!this.cool.trigger()) return;
      this.startPunch(point, entity);
      return;
    }
    if (this.punching && !this.punchHitDone) {
      if (this.queue.length < HAND.maxQueuedPunches) this.queue.push({ point: point.clone(), entity });
      return;
    }
    this.startPunch(point, entity);
  }

  /** Count a landed hit into the chain; returns the chain before this hit. */
  private landChain(): number {
    const now = this.liveTime;
    this.chain = now - this.lastLanded < (this.st.chainWindow ?? HAND.comboWindow) ? this.chain + 1 : 0;
    this.lastLanded = now;
    return this.chain;
  }

  private impactJuice(swipe: boolean) {
    const fn = this.st.impact;
    if (!fn) return undefined;
    return (r: { strength: number }) => fn(r.strength, this.landChain(), swipe);
  }

  swipeHit(entity: Entity, point: THREE.Vector3, speed: number, dir: THREE.Vector3): boolean {
    if (speed < this.st.swipeThreshold) return false;
    if (this.cool && !this.cool.trigger()) return false;
    this.h.hit(entity, {
      kind: this.st.swipeKind,
      point,
      direction: dir,
      speed,
      strength: this.st.swipeStrength(speed),
    }, { shake: this.st.juice, hitStop: this.st.juice, impact: this.impactJuice(true) });
    this.lungeT = 0;
    this.lungeDir.copy(dir);
    this.impact = 0.8;
    this.impactDir.copy(dir);
    return true;
  }

  /** World size of one glove unit right now (scaled by the style). */
  private unitWorld() {
    return this.h.unitWorld() * this.st.size;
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
    const st = this.st;
    const chained = this.punching || this.fistW > 0.6;
    // with a cooldown the punches come slower than HAND.comboWindow: count the combo in live time over the chain window
    const now = this.cool ? this.liveTime : this.h.time;
    const win = this.cool ? (st.chainWindow ?? HAND.comboWindow) : HAND.comboWindow;
    this.comboCount = now - this.lastPunchTime < win ? this.comboCount + 1 : 0;
    this.lastPunchTime = now;

    this.punching = true;
    this.punchT = 0;
    this.punchHitDone = false;
    this.punchWindup = chained ? st.windup * 0.45 : st.windup;
    this.punchSide = -this.punchSide;
    this.punchEntity = entity;
    this.punchPoint.copy(point).setZ(0);

    // Direction (PLAN-2D): along the hand's motion if it was moving, else away from the
    // hand's side of the creature (click its left half -> knocked right), with a lift.
    const d = this.punchDir;
    if (this.h.speed > HAND.punchMoveSpeed) {
      d.copy(this.h.vel).setZ(0).normalize();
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
    const reach = st.reach * unit;
    this.punchContact.copy(this.punchPoint).addScaledVector(d, -reach);
    this.punchStart.copy(this.shown);
    const cock = chained ? st.cock * 0.6 : st.cock;
    // wind up: pull back along the punch, and a little off-axis (alternating hooks)
    this.punchCocked.copy(this.punchContact).addScaledVector(d, -cock);
    this.punchCocked.x += -d.y * this.punchSide * 0.035;
    this.punchCocked.y += d.x * this.punchSide * 0.035;
    this.punchSpeed = (cock + 0.05) / st.strike;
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
        this.h.hit(e, {
          kind: 'punch',
          point: at,
          direction: d,
          speed: this.punchSpeed,
          strength: this.st.punchStrength(this.comboCount),
        }, { shake: this.st.juice, hitStop: this.st.juice, impact: this.impactJuice(false) });
        this.h.emit('punch', at, this.punchSpeed);
        this.impact = 1;
        this.impactDir.copy(d);
      }
    }
    if (!landed) this.h.emit('whiff', p, this.punchSpeed);
    const next = this.queue.shift();
    if (next) this.startPunch(next.point, next.entity);
  }

  // ---------------------------------------------------------------------------------
  // Per frame
  // ---------------------------------------------------------------------------------

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const animDt = frozen ? 0 : dt;
    this.liveTime += animDt;
    if (this.cool?.tick(animDt)) this.readyPing = 1;
    this.readyPing = Math.max(0, this.readyPing - dt / 0.22);
    // where: exactly at the pointer (the grab point while holding)
    this.shown.copy(this.h.ptr);
    this.updatePunch(animDt);

    // swipe lunge: a quick shove along the motion
    if (this.lungeT >= 0) {
      this.lungeT += animDt;
      const L = 0.16;
      if (this.lungeT >= L) this.lungeT = -1;
      else this.shown.addScaledVector(this.lungeDir, Math.sin((this.lungeT / L) * Math.PI) * 0.07);
    }

    this.choosePose();
    approachPose(this.pose, this.poseTarget, damp(this.punching ? 45 : 20, dt));
    this.updateOrientation(dt);
    this.impact = Math.max(0, this.impact - animDt * HAND.impactRecover);
    if (this.st.pair) {
      const want = -this.punchSide * 0.42;
      this.backX += (want - this.backX) * damp(14, animDt);
    }
  }

  private updatePunch(dt: number) {
    if (!this.punching) {
      this.fistW = Math.max(0, this.fistW - dt / this.st.ret);
      this.oriW = Math.max(0, this.oriW - dt / this.st.ret);
      this.posW = 0;
      return;
    }
    this.punchT += dt;
    const wu = this.punchWindup, st = this.st.strike, rc = this.st.recoil, rt = this.st.ret;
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
    const h = this.h;
    const t = h.time;
    let base: GlovePose;
    let wiggle = 0.03;
    if (h.gripping) {
      base = POSES.grip;
      wiggle = 0;
    } else if (h.swiping) {
      base = this.st.swipeFist ? POSES.fist : POSES.flat;
      wiggle = 0;
    } else if (h.pressed || h.hover) {
      base = POSES.anticipate;
      wiggle = h.pressed ? 0.05 : 0.12;
    } else {
      base = POSES.open;
    }
    copyPose(this.poseTarget, base);
    if (wiggle > 0) {
      const f = h.hover && !h.pressed ? 9 : 2.4;
      for (let i = 0; i < 4; i++) this.poseTarget.curl[i] = Math.max(0, this.poseTarget.curl[i] + Math.sin(t * f + i * 0.9) * wiggle);
    }
    if (this.fistW > 0) mixPose(this.poseTarget, this.poseTarget, POSES.fist, this.fistW);
  }

  private updateOrientation(dt: number) {
    const h = this.h;
    const vx = h.vel.x;
    let target: number;
    let flip = 1;
    if (h.gripping) {
      // holding on from above: fingers wrap down over it, swinging a little with the motion
      target = Math.PI - 0.25 + clamp(vx * 0.04, -0.4, 0.4);
    } else if (h.swiping) {
      if (this.st.swipeFist) {
        // hook: knuckles lead along the motion
        target = h.speed > 0.5 ? Math.atan2(vx, h.vel.y) : HAND.idleLean;
        flip = vx < -0.5 ? -1 : 1;
      } else {
        // flat hand leaning hard into the swing
        target = clamp(vx * 0.11, -1.0, 1.0) + clamp(-h.vel.y * 0.03, -0.25, 0.25) * Math.sign(vx || 1);
        flip = vx < -0.5 ? -1 : 1;
      }
    } else {
      const idle = Math.sin(h.time * 1.4) * 0.04;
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

  draw(g: CanvasRenderingContext2D, dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss() * this.st.size;
    this.sprite.render(this.pose, unitCss * dpr);

    h.toScreen(this.shown.x, this.shown.y, this.scr);
    const s = this.cur;
    s.x = this.scr.x;
    s.y = this.scr.y;
    // touch: the glove sits a little above the fingertip so the finger doesn't hide it
    // (hits still happen exactly under the finger)
    const lift = h.kind === 'touch' && !h.gripping ? unitCss * HAND.touchLift * (1 - this.posW) : 0;
    s.y -= lift;
    s.ang = this.ang;
    s.flip = this.flip;
    s.scale = Math.max(0, h.appear);
    // squash & stretch: impact squash along the hit, otherwise stretch along the motion
    if (this.impact > 0.01) {
      const q = 1 - HAND.impactSquash * this.impact;
      s.axis = Math.atan2(-this.impactDir.y, this.impactDir.x);
      s.along = q;
      s.perp = 1 / Math.sqrt(q);
    } else if (h.speed > 0.4 && !this.punching) {
      const stch = Math.min(HAND.maxStretch, 1 + h.speed * HAND.stretchPerSpeed);
      s.axis = Math.atan2(-h.vel.y, h.vel.x);
      s.along = stch;
      s.perp = 1 / Math.sqrt(stch);
    } else {
      s.axis = 0;
      s.along = 1;
      s.perp = 1;
    }
    if (this.punching && !this.punchHitDone && this.punchT > this.punchWindup) s.scale *= 1.08;

    // boxing: the off glove waits behind, beside the pointer
    if (this.backSprite) {
      this.backSprite.render(POSES.fist, unitCss * dpr * 0.92);
      h.toScreen(h.ptr.x, h.ptr.y, this.scr);
      const b = this.back;
      b.x = this.scr.x + this.backX * unitCss;
      b.y = this.scr.y + unitCss * 0.12 - lift;
      b.ang = HAND.idleLean * Math.sign(this.backX) * -1 + Math.sin(h.time * 2.2) * 0.05 + clamp(h.vel.x * 0.03, -0.3, 0.3);
      b.flip = this.backX < 0 ? -1 : 1;
      b.scale = s.scale;
      b.axis = 0; b.along = 1; b.perp = 1;
      blit(g, this.backSprite.ref, b, dpr, unitCss);
    }

    if (this.st.drawBehind && s.scale > 0.01) {
      const charge = this.punching && !this.punchHitDone ? clamp(this.punchT / Math.max(0.01, this.punchWindup), 0, 1) : 0;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.st.drawBehind(g, s.x, s.y, unitCss * s.scale, dpr, h.time, charge);
    }

    // smear ghosts (fast swipes, throws, strikes)
    const smearing = (h.swiping || h.gripping || this.lungeT >= 0) && h.speed > HAND.smearSpeed;
    this.ghosts.push(s, this.sprite.ref, dt);
    if (smearing) {
      const k = clamp((h.speed - HAND.smearSpeed) / 6, 0, 1);
      speedLines(g, s.x, s.y, h.vel.x, -h.vel.y, unitCss, k, dpr);
      this.ghosts.draw(g, dpr, k);
    }
    // cooling down: the fist dims and a ring sweeps round it; a quick ring ping when it's ready again
    const cooling = this.cooldown > 0 && s.scale > 0.01;
    if (cooling) g.globalAlpha = 0.62;
    blit(g, this.sprite.ref, s, dpr, unitCss);
    g.globalAlpha = 1;
    if ((cooling || this.readyPing > 0) && s.scale > 0.01) this.drawCooldown(g, s.x, s.y, unitCss * s.scale, dpr);
  }

  /** The cooldown ring around the cursor: the part still to go is dark, the part done fills clockwise from the top. */
  private drawCooldown(g: CanvasRenderingContext2D, x: number, y: number, unit: number, dpr: number) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = Math.max(14, unit * 0.62);
    const w = Math.max(3, unit * 0.075);
    const left = this.cooldown;
    g.save();
    g.lineCap = 'round';
    if (left > 0) {
      const a0 = -Math.PI / 2, a1 = a0 + (1 - left) * Math.PI * 2;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      g.lineWidth = w + 3; g.strokeStyle = OUTLINE; g.globalAlpha = 0.5; g.stroke();
      g.globalAlpha = 1;
      g.beginPath(); g.arc(x, y, r, a0, a1);
      g.lineWidth = w; g.strokeStyle = '#ffe14d'; g.stroke();
    } else {
      const k = 1 - this.readyPing;
      g.beginPath(); g.arc(x, y, r * (1 + 0.35 * k), 0, Math.PI * 2);
      g.lineWidth = w * (1 - 0.6 * k); g.strokeStyle = '#ffe14d'; g.globalAlpha = this.readyPing; g.stroke();
    }
    g.restore();
  }
}
