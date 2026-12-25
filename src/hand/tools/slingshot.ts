/**
 * The slingshot: a wooden Y-fork with a fat red rubber band. Press anywhere to plant the fork, pull
 * back (a dotted arc shows where the ball will go) and let go: a rubber ball flies, bounces round
 * the room, and BOINKs the creature on contact. A ball that banks off a wall, the floor or the
 * ceiling before it lands hits harder (BANK SHOT!). A quick tap flicks a ball straight at it.
 * Every ball hits once, then bounces off and rolls away.
 */
import * as THREE from 'three';
import type { Entity, HitResult } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { pickAtPoint } from '../pick';
import {
  OUTLINE, SpriteCache, clamp01, crease, ellipse, iconFit, inkCapsule, inkFill, linear, outlineW, shine, type Box,
} from './art';
import { slingImpact } from './impact-tuning';
import { Cooldown } from './cooldown';
import type { ToolController, ToolDef, ToolHost } from './types';

/** Tuning (metres, seconds). */
export const SLING = {
  /** Longest pull (m) and the launch speed it gives (m/s); a pull shorter than `minPull` is a tap-flick. */
  maxPull: 0.85,
  maxSpeed: 15,
  minSpeed: 3.5,
  minPull: 0.09,
  /** A tap flicks a ball at the creature this fast (m/s). */
  flickSpeed: 9,
  gravity: 9.81 * 1.25,
  radius: 0.065,
  /** Bounciness off the room and how much a roll slows. */
  restitution: 0.62,
  friction: 0.86,
  life: 3,
  maxBalls: 5,
  /** Seconds to load the next ball: a let-go before then fires nothing (a tap-spam can't machine-gun it). */
  reload: 0.42,
  /** strength = base + span * (impact speed - minSpeed) / (maxSpeed - minSpeed); after a bounce +bankBonus, at least bankFloor. */
  strengthBase: 0.32,
  strengthSpan: 0.5,
  bankBonus: 0.2,
  bankFloor: 0.72,
  /** A ball that has bounced more than this, or flown longer than liveTime (s), is spent: it rolls on
   *  harmlessly (no lucky pinball hits long after a miss). */
  maxBankBounces: 3,
  liveTime: 1.3,
};

const C = {
  wood: 0xd9a066,
  woodLight: 0xf3cb92,
  woodShade: 0xa8703f,
  grain: 0x8f5a2f,
  wrap: 0x5b4a80,
  wrapLight: 0x7d6aa8,
  band: 0xff5a4e,
  bandShade: 0xb5243a,
  ball: 0xff4f6d,
  ballLight: 0xffb3c0,
  ballShade: 0xc21f45,
};

/** Fork art: the handle's bottom at the origin, y down; prong tips at (+-0.42, -1.12). */
const FORK_BOX: Box = { x0: -0.6, y0: -1.3, x1: 0.6, y1: 0.08 };
const TIP_L = { x: -0.42, y: -1.12 };
const TIP_R = { x: 0.42, y: -1.12 };

export function drawFork(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const wood = linear(g, -0.5, -1.1, 0.5, 0, [[0, C.woodLight], [0.5, C.wood], [1, C.woodShade]]);
  // the Y: two prongs and the handle, as one outlined shape
  const y = () => {
    g.beginPath();
    g.moveTo(-0.09, 0);
    g.lineTo(-0.1, -0.5);
    g.quadraticCurveTo(-0.32, -0.62, -0.5, -1.12);
    g.quadraticCurveTo(-0.46, -1.22, -0.36, -1.16);
    g.quadraticCurveTo(-0.2, -0.8, 0, -0.68);
    g.quadraticCurveTo(0.2, -0.8, 0.36, -1.16);
    g.quadraticCurveTo(0.46, -1.22, 0.5, -1.12);
    g.quadraticCurveTo(0.32, -0.62, 0.1, -0.5);
    g.lineTo(0.09, 0);
    g.quadraticCurveTo(0, 0.06, -0.09, 0);
    g.closePath();
  };
  y();
  inkFill(g, wood, ow);
  crease(g, C.grain, 0.012, 0.55, () => { g.moveTo(0.02, -0.08); g.lineTo(0.025, -0.4); g.moveTo(-0.27, -0.8); g.lineTo(-0.36, -1.0); });
  shine(g, 0.022, 0.6, () => { g.moveTo(-0.04, -0.1); g.lineTo(-0.05, -0.45); });
  shine(g, 0.02, 0.55, () => { g.moveTo(-0.3, -0.78); g.quadraticCurveTo(-0.38, -0.92, -0.44, -1.08); });
  // the grip wrap
  inkCapsule(g, 0, -0.06, 0, -0.34, 0.11, linear(g, -0.1, 0, 0.1, 0, [[0, C.wrapLight], [1, C.wrap]]), ow);
  crease(g, 0x3a2e57, 0.014, 0.8, () => { for (const yy of [-0.12, -0.2, -0.28]) { g.moveTo(-0.1, yy + 0.03); g.lineTo(0.1, yy - 0.03); } });
  // band knots at the tips
  for (const t of [TIP_L, TIP_R]) {
    ellipse(g, t.x, t.y + 0.02, 0.07, 0.06);
    inkFill(g, linear(g, t.x - 0.07, 0, t.x + 0.07, 0, [[0, C.band], [1, C.bandShade]]), ow * 0.8);
  }
}

export function drawBall(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx) * 1.1;
  ellipse(g, 0, 0, 1, 1);
  const gr = g.createRadialGradient(-0.35, -0.4, 0.05, 0, 0, 1);
  gr.addColorStop(0, `#${C.ballLight.toString(16)}`);
  gr.addColorStop(0.45, `#${C.ball.toString(16)}`);
  gr.addColorStop(1, `#${C.ballShade.toString(16)}`);
  inkFill(g, gr, ow);
  // a seam so you can see it spin
  crease(g, 0x8f1534, 0.09, 0.7, () => { g.moveTo(-0.85, 0.2); g.quadraticCurveTo(0, -0.25, 0.85, 0.2); });
  shine(g, 0.16, 0.9, () => { g.moveTo(-0.5, -0.45); g.quadraticCurveTo(-0.35, -0.62, -0.15, -0.65); });
}

const BALL_BOX: Box = { x0: -1.1, y0: -1.1, x1: 1.1, y1: 1.1 };
const ICON_BOX: Box = { x0: -0.62, y0: -1.3, x1: 0.62, y1: 0.1 };

interface Ball {
  p: THREE.Vector3;
  v: THREE.Vector3;
  t: number;
  spin: number;
  bounces: number;
  hit: boolean;
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/**
 * The launch velocity that carries a ball from `from` to `to` under gravity `g`, flying the straight-line
 * distance at about `speed` (so near targets get a flat flick, far ones a lob that makes up the drop).
 */
export function flickVelocity(
  from: { x: number; y: number }, to: { x: number; y: number }, speed: number, g: number, out: THREE.Vector3,
): THREE.Vector3 {
  const dx = to.x - from.x, dy = to.y - from.y;
  const t = Math.max(0.05, Math.hypot(dx, dy)) / speed;
  return out.set(dx / t, dy / t + 0.5 * g * t, 0);
}

export class SlingshotTool implements ToolController {
  readonly id = 'slingshot' as const;
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(8);
  private readonly balls: Ball[] = [];
  private pulling = false;
  private pullT = 0;
  private readonly fork = new THREE.Vector3();
  private readonly pouch = new THREE.Vector3();
  private readonly rest = new THREE.Vector3();
  /** Band snap-back after a shot (1 just fired .. 0). */
  private snap = 0;
  private readonly snapFrom = new THREE.Vector3();
  private target: Entity | null = null;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();
  private readonly load = new Cooldown(SLING.reload);

  constructor(host: ToolHost) { this.h = host; }

  get cooldown() { return this.load.fraction; }

  get busy() { return this.pulling; }
  get effects() { return this.balls.length > 0 || this.snap > 0; }
  get anchor() { return this.pulling ? this.pouch : this.rest; }

  equip() { this.pulling = false; this.rest.copy(this.h.ptr); }
  reset() { if (this.pulling) { this.pulling = false; this.h.emit('tool-stop', this.fork, 0); } }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  tap() { /* a tap comes through useStart/useEnd (holdUse) */ }
  swipeHit(): boolean { return false; }

  private clampInRoom(v: THREE.Vector3, m = 0.08) {
    const b = getRoomBounds();
    v.x = Math.min(b.right - m, Math.max(b.left + m, v.x));
    v.y = Math.min(b.ceiling - m, Math.max(b.floor + m, v.y));
    return v;
  }

  useStart(point: THREE.Vector3, entity: Entity | null) {
    this.pulling = true;
    this.pullT = 0;
    this.target = entity;
    this.clampInRoom(this.fork.copy(point).setZ(0), 0.12);
    this.pouch.copy(this.fork);
    this.snap = 0;
    this.h.emit('tool-start', this.fork, 0);
  }

  /** The pull from the fork to the pouch, clamped to the longest pull. */
  private pullVec(out: THREE.Vector3) {
    out.copy(this.pouch).sub(this.fork);
    if (out.length() > SLING.maxPull) out.setLength(SLING.maxPull);
    return out;
  }

  /** Launch velocity for the current pull: opposite the pull, faster the further it's pulled. */
  private launchVel(out: THREE.Vector3) {
    const pull = this.pullVec(this.tmp2);
    const k = pull.length() / SLING.maxPull;
    const speed = SLING.minSpeed + (SLING.maxSpeed - SLING.minSpeed) * k;
    return out.copy(pull).normalize().multiplyScalar(-speed);
  }

  useEnd() {
    if (!this.pulling) return;
    this.pulling = false;
    this.h.emit('tool-stop', this.fork, 0);
    const pull = this.pullVec(this.tmp).length();
    if (!this.load.trigger()) { this.h.emit('whiff', this.fork, 0); return; } // the pouch is still empty
    const v = new THREE.Vector3();
    const from = this.fork.clone();
    if (pull < SLING.minPull) {
      // a tap: flick a ball straight at the creature (or straight up-and-away if there's none)
      const e = this.target ?? this.nearest();
      const c = e ? this.centreOf(e) : null;
      if (!c) { this.load.reset(); return; }
      if (this.target) {
        // tapped right on it: point-blank, from a little to the side
        from.x += c.x > from.x ? -0.35 : 0.35;
        from.y += 0.1;
        this.clampInRoom(from, 0.1);
      }
      flickVelocity(from, c, SLING.flickSpeed, SLING.gravity, v);
    } else {
      this.launchVel(v);
    }
    if (this.balls.length >= SLING.maxBalls) this.balls.shift();
    this.balls.push({ p: from, v, t: 0, spin: 0, bounces: 0, hit: false });
    this.snap = 1;
    this.snapFrom.copy(this.pouch);
    this.h.emit('swing', from, v.length());
  }

  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  private nearest(): Entity | null {
    for (const e of this.h.entities) if (e.receiveHit && e.pick && this.centreOf(e)) return e;
    return null;
  }

  /** Is the ball (centre + rim) over a creature? */
  private touching(p: THREE.Vector3): { e: Entity; x: number; y: number } | null {
    const r = SLING.radius;
    for (const e of this.h.entities) {
      if (!e.receiveHit || !e.pick) continue;
      for (const [ox, oy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
        if (pickAtPoint(e, p.x + ox, p.y + oy)) return { e, x: p.x + ox, y: p.y + oy };
      }
    }
    return null;
  }

  private strike(b: Ball, at: { e: Entity; x: number; y: number }) {
    const h = this.h;
    const speed = b.v.length();
    const bank = b.bounces > 0;
    const raw = SLING.strengthBase + SLING.strengthSpan * clamp01((speed - SLING.minSpeed) / (SLING.maxSpeed - SLING.minSpeed));
    // a bank shot is a trick shot: it lands at least solidly, whatever it lost on the bounce
    const s = Math.min(1, bank ? Math.max(SLING.bankFloor, raw + SLING.bankBonus) : raw);
    const point = new THREE.Vector3(at.x, at.y, 0);
    const dir = b.v.clone().normalize();
    const res: HitResult | null = h.hit(at.e, { kind: 'punch', point, direction: dir, speed, strength: s }, {
      shake: 0.6, hitStop: 0.6, burst: 'impact', burstAhead: 0.02,
      impact: (r) => slingImpact(r.strength, bank),
    });
    h.emit('punch', point, speed);
    b.hit = true;
    // bounce back off it and drop
    b.v.multiplyScalar(-0.3);
    b.v.y = Math.abs(b.v.y) + 1.5;
    if (res && bank) h.burst('sparkle', point);
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    const animDt = frozen ? 0 : dt;
    this.load.tick(animDt);
    if (this.pulling) {
      this.pullT += dt;
      this.pouch.copy(h.ptr).setZ(0);
    }
    this.rest.lerp(h.ptr, damp(40, dt));
    if (this.snap > 0) this.snap = Math.max(0, this.snap - dt * 9);
    if (animDt <= 0) return;
    const b = getRoomBounds();
    const r = SLING.radius;
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const ball = this.balls[i];
      ball.t += animDt;
      const steps = Math.max(1, Math.ceil(ball.v.length() * animDt / 0.03));
      const sdt = animDt / steps;
      for (let k = 0; k < steps; k++) {
        ball.v.y -= SLING.gravity * sdt;
        ball.p.addScaledVector(ball.v, sdt);
        if (!ball.hit && ball.bounces <= SLING.maxBankBounces && ball.t <= SLING.liveTime) {
          const at = this.touching(ball.p);
          if (at) { this.strike(ball, at); break; }
        }
        let bounced = false;
        if (ball.p.y - r < b.floor) { ball.p.y = b.floor + r; ball.v.y = -ball.v.y * SLING.restitution; ball.v.x *= SLING.friction; bounced = Math.abs(ball.v.y) > 0.8; }
        if (ball.p.y + r > b.ceiling) { ball.p.y = b.ceiling - r; ball.v.y = -Math.abs(ball.v.y) * SLING.restitution; bounced = true; }
        if (ball.p.x - r < b.left) { ball.p.x = b.left + r; ball.v.x = Math.abs(ball.v.x) * SLING.restitution; bounced = true; }
        if (ball.p.x + r > b.right) { ball.p.x = b.right - r; ball.v.x = -Math.abs(ball.v.x) * SLING.restitution; bounced = true; }
        if (bounced) {
          ball.bounces++;
          if (ball.v.length() > 2.5) h.emit('whiff', ball.p, ball.v.length());
        }
      }
      ball.spin += ball.v.x * animDt / r * 0.5;
      const resting = ball.p.y - r <= b.floor + 0.002 && Math.abs(ball.v.y) < 0.5 && Math.abs(ball.v.x) < 0.3;
      if (ball.t > SLING.life || (resting && ball.t > 0.8)) this.balls.splice(i, 1);
    }
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const unit = h.unitCss();
    const ppm = getRoomBounds().pxPerMeter;
    // the balls in flight
    const ballPx = SLING.radius * ppm;
    const ballSprite = this.cache.get('ball', ballPx * dpr, BALL_BOX, drawBall);
    for (const b of this.balls) {
      h.toScreen(b.p.x, b.p.y, this.scr);
      const fade = b.t > SLING.life - 0.3 ? clamp01((SLING.life - b.t) / 0.3) : 1;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.translate(this.scr.x, this.scr.y);
      g.rotate(b.spin);
      g.globalAlpha = fade;
      g.drawImage(ballSprite.canvas, -ballSprite.ox / dpr, -ballSprite.oy / dpr, ballSprite.canvas.width / dpr, ballSprite.canvas.height / dpr);
      g.globalAlpha = 1;
    }
    if (h.appear <= 0.01 && !this.pulling) return;
    const s = this.pulling ? 1 : h.appear;
    // the fork: planted where the press began (pulling), else held at the pointer
    const forkAt = this.pulling ? this.fork : this.rest;
    h.toScreen(forkAt.x, forkAt.y, this.scr);
    const fu = unit * 0.62 * s;
    // fork origin = the handle's bottom: put the band's rest point (between the tips) on the pointer
    const ox = this.scr.x, oy = this.scr.y + fu * 1.12;
    const tipL = { x: ox + TIP_L.x * fu, y: oy + TIP_L.y * fu };
    const tipR = { x: ox + TIP_R.x * fu, y: oy + TIP_R.y * fu };
    // the pouch: at the finger while pulling, springing back after a shot, else resting between the tips
    let px = (tipL.x + tipR.x) / 2, py = tipL.y + fu * 0.06;
    if (this.pulling) {
      const pull = this.pullVec(this.tmp);
      h.toScreen(this.fork.x + pull.x, this.fork.y + pull.y, this.scr2);
      px = this.scr2.x; py = this.scr2.y;
    } else if (this.snap > 0) {
      h.toScreen(this.snapFrom.x, this.snapFrom.y, this.scr2);
      const k = this.snap * this.snap;
      // overshoot past the fork a little as it snaps
      px = px + (this.scr2.x - px) * k * Math.cos((1 - this.snap) * 4);
      py = py + (this.scr2.y - py) * k * Math.cos((1 - this.snap) * 4);
    }
    // aim: the dotted arc the ball will follow
    if (this.pulling && this.pullVec(this.tmp).length() >= SLING.minPull) this.drawAim(g, dpr, ppm);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // back half of the band, the fork, then the front half and the pouch
    const bandW = Math.max(3, fu * 0.09);
    const band = (x0: number, y0: number) => {
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(px, py);
      g.lineWidth = bandW + 3; g.strokeStyle = OUTLINE; g.stroke();
      g.lineWidth = bandW; g.strokeStyle = '#ff5a4e'; g.stroke();
    };
    band(tipR.x, tipR.y);
    const fork = this.cache.get('fork', fu * dpr, FORK_BOX, drawFork);
    g.drawImage(fork.canvas, ox - fork.ox / dpr, oy - fork.oy / dpr, fork.canvas.width / dpr, fork.canvas.height / dpr);
    if (!this.pulling) h.drawFist(g, ox, oy - fu * 0.2, -Math.PI / 2, 1, s * 0.9);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    band(tipL.x, tipL.y);
    // the pouch (with a ball in it while loaded)
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    ellipse(g, px, py, bandW * 1.9, bandW * 1.3);
    g.fillStyle = '#7a3b2a'; g.fill(); g.lineWidth = 2; g.strokeStyle = OUTLINE; g.stroke();
    if (this.load.ready && (this.pulling || this.snap <= 0)) {
      const bs = this.cache.get('ballc', Math.max(4, ballPx) * dpr, BALL_BOX, drawBall);
      g.drawImage(bs.canvas, px - bs.ox / dpr, py - bs.oy / dpr, bs.canvas.width / dpr, bs.canvas.height / dpr);
    }
    // the gloved fingers pinching the pouch while pulling
    if (this.pulling) h.drawFist(g, px, py, Math.atan2(py - (tipL.y + tipR.y) / 2, px - ox) + Math.PI / 2, 1, 0.8);
  }

  /** Dots along the flight the current pull would give (the first ~1.8 m of it, stopping at the room's edge). */
  private drawAim(g: CanvasRenderingContext2D, dpr: number, ppm: number) {
    const h = this.h;
    const b = getRoomBounds();
    const v = this.launchVel(new THREE.Vector3());
    const p = this.fork.clone();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const step = 1 / 240, gap = 0.14, len = 1.8;
    const r = Math.max(3.5, ppm * 0.024);
    let run = 0, next = gap * 0.6;
    for (let i = 0; i < 600 && run < len; i++) {
      v.y -= SLING.gravity * step;
      const dx = v.x * step, dy = v.y * step;
      p.x += dx; p.y += dy;
      run += Math.hypot(dx, dy);
      if (p.y < b.floor || p.x < b.left || p.x > b.right || p.y > b.ceiling) break;
      if (run < next) continue;
      next += gap;
      h.toScreen(p.x, p.y, this.scr2);
      const a = 0.95 * (1 - run / (len + 0.2));
      const rr = r * (1 - 0.35 * run / len);
      ellipse(g, this.scr2.x, this.scr2.y, rr, rr);
      g.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`; g.fill();
      g.lineWidth = 2; g.strokeStyle = `rgba(42,33,64,${a.toFixed(2)})`; g.stroke();
    }
  }
}

export const slingshotTool: ToolDef = {
  info: {
    id: 'slingshot',
    group: 'throw',
    name: 'Slingshot',
    blurb: 'Pull back, let fly. Bank it off a wall for a trick shot.',
    howTo: {
      mouse: 'Press, pull back and let go to fire · bounce it off a wall for a bank shot · click it to flick one',
      touch: 'Press, pull back and let go to fire · bounce it off a wall for a bank shot · tap it to flick one',
    },
  },
  create: (host) => new SlingshotTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ICON_BOX, 0.35, (gg, u) => {
      // the band, slung between the tips round the ball
      gg.lineCap = 'round';
      for (const [w, c] of [[0.16, OUTLINE], [0.09, '#ff5a4e']] as const) {
        gg.beginPath(); gg.moveTo(TIP_L.x, TIP_L.y); gg.quadraticCurveTo(0, -0.86, TIP_R.x, TIP_R.y);
        gg.lineWidth = w; gg.strokeStyle = c; gg.stroke();
      }
      drawFork(gg, u);
      // a ball resting in the band
      gg.save();
      gg.translate(0, -1.02);
      gg.scale(0.17, 0.17);
      drawBall(gg, u * 0.17);
      gg.restore();
    });
  },
};
