/**
 * A spray bottle. Hold (or click) to spray a stream of droplets from the nozzle toward the
 * pointer; droplets that hit the creature send 'splash' ticks, the rest land in little puddles.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import {
  OUTLINE, SpriteCache, blit, ellipse, hex, iconFit, inkFill, linear, localToScreen, outlineW, placement, rrect, shine,
  type Box,
} from './art';
import type { ToolController, ToolDef, ToolHost } from './types';
import { IMPACT } from './impact-tuning';

export const WATER = {
  /** Droplets per second while spraying, and the opening squirt. */
  rate: 58,
  squirt: 14,
  speed: 5.4,
  speedJitter: 0.8,
  spread: 0.45,
  gravity: -7,
  life: 0.9,
  /** A 'splash' tick at most this often while droplets keep landing on it. */
  tickInterval: 0.12,
  tickBase: 0.03,
  tickPerDrop: 0.008,
  tickMax: 0.1,
  puddleInterval: 0.18,
  maxDrops: 180,
};

const C = {
  bottle: 0x9fe0ff,
  bottleShade: 0x5fb8e8,
  water: 0x3fa9f5,
  waterLight: 0x7fcfff,
  head: 0xff7aa8,
  headLight: 0xffa8c8,
  headShade: 0xe0558a,
  cap: 0xfff7ef,
  capShade: 0xe8dccf,
  drop: 0x6cc6ff,
};

const BOX: Box = { x0: -0.06, y0: -0.22, x1: 0.72, y1: 1.02 };
/** Where the fist holds the bottle (units). */
const GRIP = { x: 0.42, y: 0.3 };

/** Bottle art: nozzle tip at the origin pointing -x, sprayer head to the right, bottle below. */
export function drawBottle(g: CanvasRenderingContext2D, unitPx: number, squeeze = 0) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // bottle body (translucent)
  const body = () => {
    g.beginPath();
    g.moveTo(0.32, 0.18);
    g.lineTo(0.5, 0.18);
    g.quadraticCurveTo(0.52, 0.28, 0.64, 0.36);
    g.quadraticCurveTo(0.68, 0.39, 0.68, 0.46);
    g.lineTo(0.68, 0.88);
    g.quadraticCurveTo(0.68, 0.98, 0.58, 0.98);
    g.lineTo(0.24, 0.98);
    g.quadraticCurveTo(0.14, 0.98, 0.14, 0.88);
    g.lineTo(0.14, 0.46);
    g.quadraticCurveTo(0.14, 0.39, 0.18, 0.36);
    g.quadraticCurveTo(0.3, 0.28, 0.32, 0.18);
    g.closePath();
  };
  body();
  g.lineWidth = ow * 2;
  g.strokeStyle = OUTLINE;
  g.stroke();
  g.globalAlpha = 0.6;
  g.fillStyle = linear(g, 0.14, 0, 0.68, 0, [[0, 0xeaf8ff], [0.5, C.bottle], [1, C.bottleShade]]);
  g.fill();
  g.globalAlpha = 1;
  // water inside + dip tube
  g.save();
  body();
  g.clip();
  g.fillStyle = linear(g, 0, 0.5, 0, 0.98, [[0, C.waterLight], [1, C.water]]);
  g.beginPath();
  g.moveTo(0.1, 0.52);
  g.quadraticCurveTo(0.27, 0.47, 0.41, 0.52);
  g.quadraticCurveTo(0.55, 0.57, 0.72, 0.51);
  g.lineTo(0.72, 1.02);
  g.lineTo(0.1, 1.02);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.7)';
  g.lineWidth = 0.025;
  g.beginPath();
  g.moveTo(0.14, 0.52);
  g.quadraticCurveTo(0.27, 0.47, 0.41, 0.52);
  g.quadraticCurveTo(0.55, 0.57, 0.7, 0.51);
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = 0.018;
  g.beginPath();
  g.moveTo(0.44, 0.2); g.lineTo(0.47, 0.93);
  g.stroke();
  // bubbles
  g.fillStyle = 'rgba(255,255,255,0.6)';
  for (const [x, y, r] of [[0.28, 0.78, 0.022], [0.34, 0.68, 0.015], [0.56, 0.84, 0.018]] as const) {
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  g.restore();
  // label with a drop
  rrect(g, 0.2, 0.6, 0.62, 0.8, 0.05);
  inkFill(g, '#ffffff', ow * 0.7);
  g.beginPath();
  g.moveTo(0.41, 0.63);
  g.quadraticCurveTo(0.47, 0.71, 0.45, 0.74);
  g.arc(0.41, 0.735, 0.042, 0.1, Math.PI - 0.1);
  g.quadraticCurveTo(0.35, 0.71, 0.41, 0.63);
  g.fillStyle = hex(C.water);
  g.fill();
  shine(g, 0.04, 0.7, () => { g.moveTo(0.2, 0.47); g.lineTo(0.2, 0.86); });

  // collar
  rrect(g, 0.27, 0.1, 0.55, 0.2, 0.04);
  inkFill(g, linear(g, 0, 0.1, 0, 0.2, [[0, C.cap], [1, C.capShade]]), ow);
  // trigger (pulled back when squeezing)
  g.save();
  g.translate(0.2, 0.06);
  g.rotate(-0.35 * squeeze);
  g.beginPath();
  g.moveTo(-0.03, 0);
  g.quadraticCurveTo(-0.11, 0.14, -0.06, 0.3);
  g.quadraticCurveTo(-0.03, 0.33, 0.0, 0.3);
  g.quadraticCurveTo(-0.04, 0.16, 0.05, 0.02);
  g.closePath();
  inkFill(g, linear(g, -0.1, 0, 0.05, 0, [[0, C.headLight], [1, C.headShade]]), ow);
  g.restore();
  // sprayer head
  g.beginPath();
  g.moveTo(0.08, -0.07);
  g.lineTo(0.42, -0.17);
  g.quadraticCurveTo(0.56, -0.2, 0.58, -0.06);
  g.lineTo(0.58, 0.06);
  g.quadraticCurveTo(0.58, 0.12, 0.5, 0.12);
  g.lineTo(0.14, 0.12);
  g.quadraticCurveTo(0.08, 0.12, 0.08, 0.06);
  g.closePath();
  inkFill(g, linear(g, 0, -0.18, 0, 0.12, [[0, C.headLight], [0.5, C.head], [1, C.headShade]]), ow);
  shine(g, 0.035, 0.6, () => { g.moveTo(0.18, -0.07); g.lineTo(0.42, -0.135); });
  // nozzle
  rrect(g, -0.01, -0.05, 0.12, 0.05, 0.03);
  inkFill(g, linear(g, 0, -0.05, 0, 0.05, [[0, C.cap], [1, C.capShade]]), ow);
  ellipse(g, 0.0, 0, 0.012, 0.018);
  g.fillStyle = OUTLINE;
  g.fill();
}

interface Drop {
  x: number; y: number; vx: number; vy: number;
  r: number; age: number; landY: number;
}

class WaterTool implements ToolController {
  readonly id = 'water' as const;
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = false;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(4);
  private readonly pl = placement();
  private readonly drops: Drop[] = [];
  private readonly pool: Drop[] = [];

  private spraying = false;
  private emitAcc = 0;
  private squeeze = 0;
  private side = 1;
  private flipDraw = 1;
  /** Nozzle tip (world), lagging slightly behind its ideal spot. */
  private readonly nozzle = new THREE.Vector3();
  private readonly aim = new THREE.Vector3(-1, -0.5, 0);
  private hasNozzle = false;
  private tickT = 0;
  private tickHits = 0;
  private target: Entity | null = null;
  private readonly lastHit = new THREE.Vector3();
  private readonly hitDir = new THREE.Vector3();
  private puddleT = 0;
  /** The soaking impact frame was shown; re-armed once it has dried off a bit. */
  private soakShown = false;

  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();
  private readonly pt = { x: 0, y: 0 };

  constructor(host: ToolHost) {
    this.h = host;
  }

  get busy() { return this.spraying; }
  get effects() { return this.drops.length > 0; }
  get anchor(): THREE.Vector3 { return this.nozzle; }

  equip() {
    this.pickSide(true);
    this.flipDraw = this.side;
    this.hasNozzle = false;
  }

  reset() {
    this.stop();
  }

  /** Once per soaking: a quick water-blue freeze-frame when it goes from damp to drenched. */
  private soakCheck() {
    const wet = Number((this.target as { status?: { wet?: number } } | null)?.status?.wet) || 0;
    if (wet < 0.5) this.soakShown = false;
    if (this.soakShown || wet < 0.9) return null;
    this.soakShown = true;
    return IMPACT.soaked();
  }

  grabStart() { /* */ }
  grabEnd() { /* */ }
  swipeHit() { return false; }

  tap(point: THREE.Vector3, entity: Entity | null) {
    this.useStart(point, entity);
    this.useEnd();
  }

  useStart(_point: THREE.Vector3, entity: Entity | null) {
    this.target = entity;
    if (!this.hasNozzle) this.placeNozzle(1);
    if (!this.spraying) {
      this.spraying = true;
      this.h.emit('tool-start', this.h.ptr, 0);
    }
    for (let i = 0; i < WATER.squirt; i++) this.spawn(i / WATER.squirt);
    this.squeeze = 1;
  }

  useEnd() {
    this.stop();
  }

  private stop() {
    if (!this.spraying) return;
    this.spraying = false;
    this.h.emit('tool-stop', this.h.ptr, 0);
  }

  private pickSide(force: boolean) {
    const b = getRoomBounds();
    const mid = (b.left + b.right) / 2 + (b.right - b.left) * 0.2;
    const x = this.h.ptr.x;
    if (force) this.side = x < mid ? 1 : -1;
    else if (this.side === 1 && x > mid + 0.15) this.side = -1;
    else if (this.side === -1 && x < mid - 0.15) this.side = 1;
  }

  /** Move the nozzle toward its spot up and to the side of the pointer (k = 1: snap). */
  private placeNozzle(k: number) {
    const h = this.h;
    const u = h.unitWorld();
    const tx = h.ptr.x + this.side * 1.0 * u, ty = h.ptr.y + 0.55 * u;
    if (!this.hasNozzle || k >= 1) {
      this.nozzle.set(tx, ty, 0);
      this.hasNozzle = true;
    } else {
      this.nozzle.x += (tx - this.nozzle.x) * k;
      this.nozzle.y += (ty - this.nozzle.y) * k;
    }
    this.aim.copy(h.ptr).sub(this.nozzle);
    if (this.aim.lengthSq() < 1e-6) this.aim.set(-this.side, -0.5, 0);
    this.aim.normalize();
  }

  private spawn(stagger: number) {
    if (this.drops.length >= WATER.maxDrops) return;
    const d = this.pool.pop() ?? { x: 0, y: 0, vx: 0, vy: 0, r: 0, age: 0, landY: 0 };
    const sp = WATER.speed + (Math.random() - 0.5) * 2 * WATER.speedJitter;
    const sideways = (Math.random() + Math.random() - 1) * WATER.spread;
    const ax = this.aim.x, ay = this.aim.y;
    d.vx = ax * sp - ay * sideways;
    d.vy = ay * sp + ax * sideways;
    d.x = this.nozzle.x + d.vx * 0.012 * stagger;
    d.y = this.nozzle.y + d.vy * 0.012 * stagger;
    d.r = 0.018 + Math.random() * 0.018;
    d.age = 0;
    const b = getRoomBounds();
    d.landY = b.floor - 0.03 - Math.random() * 0.12;
    this.drops.push(d);
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    if (!this.spraying) this.pickSide(false);
    this.flipDraw += (this.side - this.flipDraw) * (1 - Math.exp(-18 * dt));
    this.placeNozzle(1 - Math.exp(-28 * dt));
    this.squeeze += ((this.spraying ? 1 : 0) - this.squeeze) * (1 - Math.exp(-25 * dt));

    if (this.spraying && !frozen) {
      this.emitAcc += dt * WATER.rate;
      while (this.emitAcc >= 1) {
        this.emitAcc -= 1;
        this.spawn(Math.random());
      }
    }
    if (frozen) return;
    this.simulate(dt);
  }

  private simulate(dt: number) {
    const h = this.h;
    const b = getRoomBounds();
    let landed = 0;
    let landX = 0;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      d.vy += WATER.gravity * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      let dead = d.age > WATER.life || d.x < b.left - 0.05 || d.x > b.right + 0.05 || d.y > b.ceiling;
      if (!dead) {
        const e = h.entityAt(d.x, d.y);
        if (e) {
          dead = true;
          this.target = e;
          this.tickHits++;
          this.lastHit.set(d.x, d.y, 0);
          this.hitDir.set(d.vx, d.vy, 0);
        } else if (d.y < d.landY && d.vy < 0) {
          dead = true;
          landed++;
          landX = d.x;
        }
      }
      if (dead) {
        this.drops[i] = this.drops[this.drops.length - 1];
        this.drops.pop();
        this.pool.push(d);
      }
    }
    this.tickT += dt;
    if (this.tickHits > 0 && this.tickT >= WATER.tickInterval) {
      this.tickT = 0;
      const strength = Math.min(WATER.tickMax, WATER.tickBase + WATER.tickPerDrop * this.tickHits);
      this.tickHits = 0;
      h.hit(this.target, {
        kind: 'splash', point: this.lastHit, direction: this.hitDir, speed: 1, strength,
      }, { shake: 0, hitStop: 0, burst: 'splash', burstAhead: 0, burstIfIgnored: true, quiet: true, impact: () => this.soakCheck() });
    }
    this.puddleT -= dt;
    if (landed > 0 && this.puddleT <= 0) {
      this.puddleT = WATER.puddleInterval;
      h.puddle(landX, b.floor - 0.04 - Math.random() * 0.1, 0.16 + Math.random() * 0.14);
    }
  }

  draw(g: CanvasRenderingContext2D) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss();
    this.drawDrops(g, dpr);
    const sq = this.squeeze > 0.5 ? 1 : 0;
    const sprite = this.cache.get(`b${sq}`, unitCss * dpr, BOX, (gg, u) => drawBottle(gg, u, sq));
    h.toScreen(this.nozzle.x, this.nozzle.y, this.scr);
    const p = this.pl;
    p.x = this.scr.x;
    p.y = this.scr.y;
    // nozzle (local -x) along the aim; the bottle stays upright-ish
    const sx = this.aim.x, sy = -this.aim.y; // screen
    const aimAng = Math.atan2(sy, sx);
    p.ang = this.side > 0 ? aimAng + Math.PI : aimAng;
    p.flip = this.flipDraw;
    p.scale = h.appear;
    p.axis = 0; p.along = 1; p.perp = 1;
    if (this.spraying) this.drawMist(g, p, dpr, unitCss);
    blit(g, sprite, p, dpr, unitCss);
    localToScreen(p, GRIP.x, GRIP.y, unitCss, this.pt);
    h.drawFist(g, this.pt.x, this.pt.y, p.ang + 0.35 * Math.sign(p.flip || 1), 1, p.scale * 0.95);
  }

  /** A soft fan of mist at the nozzle. */
  private drawMist(g: CanvasRenderingContext2D, p: ReturnType<typeof placement>, dpr: number, unitCss: number) {
    const h = this.h;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sx = this.aim.x, sy = -this.aim.y;
    const L = unitCss * 0.55;
    const nx = -sy, ny = sx;
    const flick = 0.8 + Math.random() * 0.4;
    const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, L);
    gr.addColorStop(0, 'rgba(255,255,255,0.75)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(p.x, p.y);
    g.lineTo(p.x + sx * L + nx * L * 0.32 * flick, p.y + sy * L + ny * L * 0.32 * flick);
    g.lineTo(p.x + sx * L * 1.05, p.y + sy * L * 1.05);
    g.lineTo(p.x + sx * L - nx * L * 0.32 * flick, p.y + sy * L - ny * L * 0.32 * flick);
    g.closePath();
    g.globalAlpha = h.appear;
    g.fill();
    g.globalAlpha = 1;
  }

  private drawDrops(g: CanvasRenderingContext2D, dpr: number) {
    if (this.drops.length === 0) return;
    const h = this.h;
    const ppm = h.unitCss() / h.unitWorld();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const fill = hex(C.drop);
    for (const pass of [0, 1, 2]) {
      g.beginPath();
      for (const d of this.drops) {
        h.toScreen(d.x, d.y, this.scr2);
        const sp = Math.hypot(d.vx, d.vy);
        const r = Math.max(1.6, d.r * ppm);
        const ang = Math.atan2(-d.vy, d.vx);
        const rx = r * (1 + Math.min(1.2, sp * 0.09)) + (pass === 0 ? 1.4 : 0);
        const ry = r + (pass === 0 ? 1.4 : 0);
        if (pass === 2) {
          // glint
          const gx = this.scr2.x - r * 0.3, gy = this.scr2.y - r * 0.35;
          g.moveTo(gx + r * 0.28, gy);
          g.arc(gx, gy, r * 0.28, 0, Math.PI * 2);
        } else {
          g.moveTo(this.scr2.x + Math.cos(ang) * rx, this.scr2.y + Math.sin(ang) * rx);
          g.ellipse(this.scr2.x, this.scr2.y, rx, ry, ang, 0, Math.PI * 2);
        }
      }
      g.fillStyle = pass === 0 ? OUTLINE : pass === 1 ? fill : 'rgba(255,255,255,0.85)';
      g.fill();
    }
  }
}

export const waterTool: ToolDef = {
  info: {
    id: 'water',
    group: 'mess',
    name: 'Spray bottle',
    blurb: 'Pssht! Soak it (wet things zap harder…)',
    howTo: {
      mouse: 'Hold the button to spray where you point · click for a squirt',
      touch: 'Hold to spray where your finger is · tap for a squirt',
    },
  },
  create: (host) => new WaterTool(host),
  drawIcon(g, size) {
    iconFit(g, size, BOX, -0.15, (gg, u) => drawBottle(gg, u, 0));
  },
};
