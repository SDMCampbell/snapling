/**
 * A baseball bat on a physical pivot: the grip is the pointer, the barrel lags behind and whips
 * through (rod inertia + a soft spring back to resting on either shoulder). Swipe = full swing:
 * the bat's own geometry is hit-tested every frame and strength comes from the speed of the bat
 * at the contact. Click = bunt.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { centerXAt } from '../pick';
import {
  SpriteCache, Swoosh, blit, crease, ellipse, iconFit, inkFill, linear, outlineW, placement, shine, type Box,
} from './art';
import { IMPACT } from './impact-tuning';
import type { ToolController, ToolDef, ToolHost } from './types';

const L = 1.9;      // grip -> tip (units)
const BARREL_R = 0.15;
const HANDLE_R = 0.056;

export const BAT = {
  /** Spring back to rest (1/s^2) and damping (1/s), resting vs swinging (pointer down). */
  restK: 130,
  restC: 11,
  swingK: 45,
  swingC: 3.2,
  /** Rod inertia from the grip's acceleration (1 = a uniform rod). */
  inertia: 1.35,
  maxOmega: 46,
  /** Contact speed (m/s) needed for a whack, and the speed that gives full strength. */
  hitMinSpeed: 2.2,
  hitFullSpeed: 10,
  minStrength: 0.2,
  lift: 0.25,
  /** After a hit the bat bounces back (fraction of angular speed). */
  rebound: -0.3,
  cooldown: 0.3,
  buntStrength: 0.22,
  swingWhoosh: 6,
  swingRearm: 3,
};

const C = {
  wood: 0xe3b277,
  woodLight: 0xf7d6a6,
  woodShade: 0xb47f48,
  grain: 0x9c6a3a,
  tape: 0x5b4a80,
  tapeLight: 0x7d6aa6,
  label: 0xe84855,
};

const BOX: Box = { x0: -0.22, y0: -L - 0.06, x1: 0.22, y1: 0.3 };

/** The bat: grip at the origin, tip up at (0, -L). */
export function drawBat(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const shape = () => {
    g.beginPath();
    g.moveTo(-HANDLE_R, 0.15);
    g.lineTo(-HANDLE_R, -0.5);
    g.bezierCurveTo(-HANDLE_R, -0.85, -BARREL_R, -0.95, -BARREL_R, -1.3);
    g.lineTo(-BARREL_R, -L + BARREL_R);
    g.arc(0, -L + BARREL_R, BARREL_R, Math.PI, 0);
    g.lineTo(BARREL_R, -1.3);
    g.bezierCurveTo(BARREL_R, -0.95, HANDLE_R, -0.85, HANDLE_R, -0.5);
    g.lineTo(HANDLE_R, 0.15);
    g.closePath();
  };
  // knob
  ellipse(g, 0, 0.18, 0.1, 0.06);
  inkFill(g, linear(g, -0.1, 0, 0.1, 0, [[0, C.woodLight], [0.5, C.wood], [1, C.woodShade]]), ow);
  shape();
  inkFill(g, linear(g, -BARREL_R, 0, BARREL_R, 0, [[0, C.woodLight], [0.4, C.wood], [1, C.woodShade]]), ow);
  g.save();
  shape();
  g.clip();
  // grip tape with a spiral wrap
  g.fillStyle = linear(g, -0.08, 0, 0.08, 0, [[0, C.tapeLight], [1, C.tape]]);
  g.fillRect(-0.2, -0.42, 0.4, 0.6);
  g.strokeStyle = 'rgba(40,24,52,0.55)';
  g.lineWidth = 0.018;
  for (let y = -0.42; y < 0.16; y += 0.075) {
    g.beginPath();
    g.moveTo(-0.08, y + 0.05);
    g.lineTo(0.08, y);
    g.stroke();
  }
  // wood grain
  g.strokeStyle = `rgba(156,106,58,0.4)`;
  g.lineWidth = 0.014;
  g.beginPath();
  g.moveTo(0.05, -1.0); g.quadraticCurveTo(0.08, -1.4, 0.06, -1.75);
  g.moveTo(-0.02, -1.15); g.quadraticCurveTo(0.0, -1.45, -0.03, -1.7);
  g.stroke();
  g.restore();
  crease(g, 0x4a2c3a, ow * 0.8, 0.9, () => { g.moveTo(-0.07, -0.42); g.lineTo(0.07, -0.42); });
  // label
  ellipse(g, 0.02, -1.5, 0.062, 0.17);
  inkFill(g, `#${C.label.toString(16)}`, ow * 0.7);
  shine(g, 0.02, 0.9, () => { g.moveTo(0.02, -1.6); g.lineTo(0.02, -1.4); });
  // highlight down the barrel
  shine(g, 0.04, 0.6, () => { g.moveTo(-BARREL_R * 0.55, -L + 0.25); g.lineTo(-BARREL_R * 0.55, -1.15); });
  shine(g, 0.03, 0.45, () => { g.moveTo(-HANDLE_R * 0.4, -0.62); g.lineTo(-HANDLE_R * 0.4, -0.9); });
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = THREE.MathUtils.clamp;
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const SAMPLES = [0.18, 0.32, 0.46, 0.58, 0.7, 0.8, 0.9, 0.98];

class BatTool implements ToolController {
  readonly id = 'bat' as const;
  readonly holdUse = false;
  readonly sweeps = false;
  readonly ownSwing = true;
  readonly dragSwings = true;
  readonly effects = false;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(2);
  private readonly swoosh = new Swoosh(8, 0.1);
  private readonly pl = placement();

  /** World angle (CCW from +x) of grip -> tip, angular speed. */
  private phi = Math.PI / 2 + 0.5;
  private omega = 0;
  private readonly pivot = new THREE.Vector3();
  private readonly prevPivot = new THREE.Vector3();
  private prevPhi = 0;
  private readonly vel = new THREE.Vector3();
  private readonly prevVel = new THREE.Vector3();
  private readonly acc = new THREE.Vector3();
  private hasPrev = false;
  private readonly cool = new Map<Entity, number>();
  private swingArmed = true;
  private jabT = -1;
  private readonly jabDir = new THREE.Vector3();
  private readonly tip = new THREE.Vector3();

  private readonly tmp = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();

  constructor(host: ToolHost) {
    this.h = host;
  }

  get busy() { return this.jabT >= 0 || Math.abs(this.omega) > 4; }
  get anchor(): THREE.Vector3 { return this.tip; }

  equip() {
    this.phi = Math.PI / 2 + 0.5;
    this.omega = 0;
    this.hasPrev = false;
    this.swoosh.clear();
    this.cool.clear();
  }
  reset() { this.jabT = -1; }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  useStart() { /* */ }
  useEnd() { /* */ }
  swipeHit() { return false; }

  private lengthM() { return L * this.h.unitWorld(); }

  /** Bunt: a short poke with the barrel. */
  tap(point: THREE.Vector3, entity: Entity | null) {
    const sx = entity ? (point.x < centerXAt(entity, point.x, point.y) ? 1 : -1) : (this.phi > Math.PI / 2 ? 1 : -1);
    this.jabT = 0;
    this.jabDir.set(sx, 0.3, 0).normalize();
    // tip the barrel down toward the poke
    this.omega += sx * 10;
    if (entity) {
      this.h.hit(entity, {
        kind: 'whack',
        point,
        direction: this.jabDir,
        speed: 2,
        strength: BAT.buntStrength,
      }, { shake: 0.6, hitStop: 0.6, burstIfIgnored: true });
      this.h.emit('punch', point, 2);
    } else {
      this.h.emit('whiff', point, 2);
    }
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    this.pivot.copy(h.ptr);
    if (this.jabT >= 0) {
      this.jabT += frozen ? 0 : dt;
      if (this.jabT > 0.16) this.jabT = -1;
      else this.pivot.addScaledVector(this.jabDir, Math.sin((this.jabT / 0.16) * Math.PI) * 0.08);
    }
    if (!this.hasPrev) {
      this.prevPivot.copy(this.pivot);
      this.vel.set(0, 0, 0);
      this.prevVel.set(0, 0, 0);
      this.hasPrev = true;
    }
    if (frozen) {
      this.prevPivot.copy(this.pivot);
      this.swoosh.update(dt);
      return;
    }
    // grip velocity / acceleration (smoothed)
    this.tmp.copy(this.pivot).sub(this.prevPivot).divideScalar(dt);
    if (this.tmp.lengthSq() > 900) this.tmp.setLength(30);
    this.vel.lerp(this.tmp, damp(30, dt));
    this.acc.copy(this.vel).sub(this.prevVel).divideScalar(dt);
    if (this.acc.lengthSq() > 160000) this.acc.setLength(400);
    this.prevVel.copy(this.vel);

    const Lm = this.lengthM();
    const swinging = h.down && !h.gripping;
    const k = swinging ? BAT.swingK : BAT.restK;
    const c = swinging ? BAT.swingC : BAT.restC;
    // rest on whichever shoulder is closer
    const restL = Math.PI / 2 + 0.5, restR = Math.PI / 2 - 0.5;
    const restAng = Math.abs(wrapAngle(this.phi - restL)) < Math.abs(wrapAngle(this.phi - restR)) ? restL : restR;
    this.prevPhi = this.phi;
    const n = 4;
    const sdt = dt / n;
    for (let i = 0; i < n; i++) {
      const ex = Math.cos(this.phi), ey = Math.sin(this.phi);
      let alpha = -(3 / (2 * Lm)) * (ex * this.acc.y - ey * this.acc.x) * BAT.inertia;
      alpha += -k * wrapAngle(this.phi - restAng) - c * this.omega;
      this.omega = clamp(this.omega + alpha * sdt, -BAT.maxOmega, BAT.maxOmega);
      this.phi = wrapAngle(this.phi + this.omega * sdt);
    }

    // tip
    this.tip.set(this.pivot.x + Math.cos(this.phi) * Lm * 0.8, this.pivot.y + Math.sin(this.phi) * Lm * 0.8, 0);
    const tipSpeed = Math.hypot(this.vel.x - Math.sin(this.phi) * this.omega * Lm, this.vel.y + Math.cos(this.phi) * this.omega * Lm);
    if (this.swingArmed && tipSpeed > BAT.swingWhoosh && swinging) {
      this.swingArmed = false;
      h.emit('swing', this.tip, tipSpeed);
    } else if (tipSpeed < BAT.swingRearm) this.swingArmed = true;

    if (swinging) this.collide();
    for (const [e, t] of this.cool) {
      const left = t - dt;
      if (left <= 0) this.cool.delete(e);
      else this.cool.set(e, left);
    }
    this.prevPivot.copy(this.pivot);

    // swoosh band (screen)
    this.swoosh.update(dt);
    if (tipSpeed > 4.5) {
      h.toScreen(this.pivot.x + Math.cos(this.phi) * Lm * 0.45, this.pivot.y + Math.sin(this.phi) * Lm * 0.45, this.scr);
      h.toScreen(this.pivot.x + Math.cos(this.phi) * Lm, this.pivot.y + Math.sin(this.phi) * Lm, this.scr2);
      this.swoosh.push(this.scr.x, this.scr.y, this.scr2.x, this.scr2.y);
    }
  }

  /** Sweep the bat from last frame's pose to this one; whack whatever it passes through. */
  private collide() {
    const h = this.h;
    const list = h.entities;
    if (list.length === 0) return;
    const Lm = this.lengthM();
    const steps = 4;
    const dPhi = wrapAngle(this.phi - this.prevPhi);
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      const ph = this.prevPhi + dPhi * f;
      const px = this.prevPivot.x + (this.pivot.x - this.prevPivot.x) * f;
      const py = this.prevPivot.y + (this.pivot.y - this.prevPivot.y) * f;
      const ex = Math.cos(ph), ey = Math.sin(ph);
      for (const r of SAMPLES) {
        const x = px + ex * Lm * r, y = py + ey * Lm * r;
        const e = h.entityAt(x, y);
        if (!e || this.cool.has(e)) continue;
        // velocity of the bat at that point
        const vx = this.vel.x - ey * this.omega * Lm * r;
        const vy = this.vel.y + ex * this.omega * Lm * r;
        const speed = Math.hypot(vx, vy);
        if (speed < BAT.hitMinSpeed) continue;
        const dir = this.tmp.set(vx / speed, vy / speed + BAT.lift, 0).normalize();
        const strength = clamp(
          BAT.minStrength + (1 - BAT.minStrength) * (speed - BAT.hitMinSpeed) / (BAT.hitFullSpeed - BAT.hitMinSpeed),
          BAT.minStrength, 1,
        );
        h.hit(e, { kind: 'whack', point: new THREE.Vector3(x, y, 0), direction: dir, speed, strength },
          { shake: 0.5, hitStop: 1, burstIfIgnored: true, impact: (r) => IMPACT.bat(r.strength) });
        this.cool.set(e, BAT.cooldown);
        this.omega *= BAT.rebound;
        return;
      }
    }
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss();
    const sprite = this.cache.get('bat', unitCss * dpr, BOX, drawBat);
    const k = clamp((Math.abs(this.omega) - 6) / 18, 0, 1);
    this.swoosh.draw(g, dpr, Math.max(k, 0.6));
    h.toScreen(this.pivot.x, this.pivot.y, this.scr);
    const p = this.pl;
    p.x = this.scr.x;
    p.y = this.scr.y;
    p.ang = Math.PI / 2 - this.phi;
    p.flip = 1;
    p.scale = h.appear;
    p.axis = 0; p.along = 1; p.perp = 1;
    blit(g, sprite, p, dpr, unitCss);
    h.drawFist(g, p.x, p.y, p.ang - Math.PI / 2, Math.sin(p.ang) >= 0 ? 1 : -1, p.scale);
  }
}

export const batTool: ToolDef = {
  info: {
    id: 'bat',
    name: 'Baseball bat',
    blurb: 'Swing for the fences. Home run!',
    howTo: {
      mouse: 'Drag to swing — the faster the swing, the bigger the launch · click to bunt · hold to grab',
      touch: 'Swipe to swing — the faster the swing, the bigger the launch · tap to bunt · hold to grab',
    },
  },
  create: (host) => new BatTool(host),
  drawIcon(g, size) {
    iconFit(g, size, BOX, 0.72, (gg, u) => drawBat(gg, u));
  },
};
