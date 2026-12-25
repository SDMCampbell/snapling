/**
 * The Sky Anvil: tap and a red target locks onto the spot (onto the creature, if it's near), a whistle
 * falls, a shadow grows on the floor, and a gigantic iron anvil drops out of the sky and pancakes it
 * (KA-CHUNK!), then sits there a beat, rocks, and poofs away. Drops in a row escalate: each one is
 * bigger than the last (up to a MEGA anvil that cracks the screen), with longer impact frames. A
 * short cooldown (ANVIL_TIMING) keeps it to one drop at a time; the cursor and the belt icon show a
 * sweep until it's ready. A press-and-hold on the creature still grabs it.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { pickAtPoint } from '../pick';
import {
  OUTLINE, SpriteCache, clamp01, crease, ellipse, iconFit, inkFill, linear, outlineW, shine, type Box,
} from './art';
import { Cooldown } from './cooldown';
import { ANVIL_TIMING, anvilImpact } from './impact-tuning';
import type { ToolController, ToolDef, ToolHost } from './types';

const C = {
  steel: 0x5d6478,
  steelLight: 0x9aa3bb,
  steelShade: 0x353a4b,
  face: 0xd7ddea,
  faceShade: 0x8d95ab,
  band: 0xff5148,
  bandShade: 0xb5243a,
};

/**
 * Anvil art in its own units: 1 unit = half the anvil's width. Origin at the middle of its bottom,
 * y down (so the top face is at y = -1.05). Horn to the left.
 */
const ART_BOX: Box = { x0: -1.08, y0: -1.12, x1: 0.86, y1: 0.04 };

export function drawAnvil(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx) * 1.2;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const body = () => {
    g.beginPath();
    // horn tip, top face, heel
    g.moveTo(-1.05, -0.98);
    g.quadraticCurveTo(-0.78, -1.06, -0.5, -1.06);
    g.lineTo(0.8, -1.06);
    g.lineTo(0.8, -0.78);
    // heel underside into the waist
    g.lineTo(0.42, -0.74);
    g.quadraticCurveTo(0.3, -0.56, 0.34, -0.4);
    // base: flare out to the right foot
    g.lineTo(0.62, -0.32);
    g.quadraticCurveTo(0.72, -0.12, 0.74, 0);
    g.lineTo(0.2, 0);
    // the arch between the feet
    g.quadraticCurveTo(0.04, -0.14, -0.12, 0);
    g.lineTo(-0.62, 0);
    g.quadraticCurveTo(-0.6, -0.14, -0.5, -0.32);
    g.lineTo(-0.26, -0.4);
    g.quadraticCurveTo(-0.22, -0.58, -0.36, -0.76);
    // horn underside back to the tip
    g.quadraticCurveTo(-0.7, -0.84, -1.05, -0.98);
    g.closePath();
  };
  body();
  inkFill(g, linear(g, -0.6, -1.06, 0.6, 0, [[0, C.steelLight], [0.4, C.steel], [1, C.steelShade]]), ow);
  g.save();
  body();
  g.clip();
  // the polished striking face along the top
  g.fillStyle = linear(g, 0, -1.08, 0, -0.9, [[0, C.face], [1, C.faceShade]]);
  g.fillRect(-1.2, -1.1, 2.2, 0.17);
  // a red painted band round the waist
  g.fillStyle = linear(g, 0, -0.62, 0, -0.5, [[0, C.band], [1, C.bandShade]]);
  g.fillRect(-0.6, -0.62, 1.2, 0.12);
  g.restore();
  crease(g, 0x232736, ow * 0.9, 0.95, () => {
    g.moveTo(-0.62, -0.93); g.lineTo(0.8, -0.93);
    g.moveTo(-0.32, -0.62); g.lineTo(0.38, -0.62);
    g.moveTo(-0.32, -0.5); g.lineTo(0.38, -0.5);
  });
  // the hardy hole and a pritchel hole on the face
  g.fillStyle = '#232736';
  g.fillRect(0.48, -1.03, 0.1, 0.07);
  ellipse(g, 0.67, -0.995, 0.03, 0.025);
  g.fill();
  shine(g, 0.04, 0.85, () => { g.moveTo(-0.85, -1.0); g.quadraticCurveTo(-0.6, -1.04, -0.3, -1.04); });
  shine(g, 0.035, 0.45, () => { g.moveTo(-0.42, -0.3); g.lineTo(-0.52, -0.08); });
}

const anvilCache = new SpriteCache(6);

type Phase = 'idle' | 'fall' | 'rest' | 'poof';

/** One anvil in flight or resting (world metres; x = centre, y = bottom). */
interface Drop {
  phase: Phase;
  t: number;
  x: number;
  y: number;
  vy: number;
  /** Half the anvil's width (m). */
  half: number;
  /** Where it will land if nothing is in the way. */
  restY: number;
  target: Entity | null;
  /** Follow the target's x until this share of the fall. */
  homing: boolean;
  hit: boolean;
  chain: number;
  rock: number;
  tilt: number;
  fallDur: number;
}

/** Tuning (metres, seconds). */
export const ANVIL = {
  /** Half-width of the first anvil, then the multipliers for drops in a row. */
  half: 0.36,
  grow: [1, 1.25, 1.6] as const,
  gravity: 26,
  startVy: -2.5,
  /** Homing reach (m, horizontal) from the tap to the creature's middle. */
  homingReach: 0.9,
  /** Strength of the blow, + per drop in a row. */
  strength: 0.92,
  strengthStep: 0.04,
  rest: 0.55,
  poof: 0.22,
  /** How far it sinks into the pancake (m above the floor it comes to rest). */
  pancake: 0.16,
};

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class AnvilTool implements ToolController {
  readonly id = 'anvil' as const;
  readonly holdUse = false;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cool = new Cooldown(ANVIL_TIMING.cooldown);
  private drop: Drop | null = null;
  private readonly cursor = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();
  private liveTime = 0;
  private lastDropAt = -10;
  private chain = -1;
  private readyPing = 0;
  private spin = 0;
  /** What the last drop was called with: on touch the cursor's little anvil hides while a drop is in (it read as a second anvil). */
  private lastTapKind: 'mouse' | 'touch' = 'mouse';

  constructor(host: ToolHost) { this.h = host; }

  effectRect(out: { l: number; t: number; r: number; b: number }): boolean {
    const d = this.drop;
    if (!d) return false;
    const ppm = getRoomBounds().pxPerMeter;
    this.h.toScreen(d.x, d.y, this.scr2);
    const hw = d.half * ppm * 1.1;
    out.l = this.scr2.x - hw; out.r = this.scr2.x + hw;
    out.t = this.scr2.y - d.half * ppm * 1.25; out.b = this.scr2.y + 4;
    return true;
  }

  get busy() { return !!this.drop && this.drop.phase === 'fall'; }
  get effects() { return !!this.drop; }
  get anchor() { return this.cursor; }
  get cooldown() { return this.cool.fraction; }

  equip() { this.cursor.copy(this.h.ptr); }
  reset() { /* a drop in flight finishes on its own */ }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  useStart() { /* */ }
  useEnd() { /* */ }
  swipeHit(): boolean { return false; }

  /** The creature's middle, if it has one we can read (the avatar does). */
  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  /** The nearest hittable creature to x (within reach), or null. */
  private nearest(x: number, reach: number): Entity | null {
    let best: Entity | null = null, bd = reach;
    for (const e of this.h.entities) {
      if (!e.receiveHit || !e.pick) continue;
      const c = this.centreOf(e);
      if (!c) continue;
      const d = Math.abs(c.x - x);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  tap(point: THREE.Vector3, entity: Entity | null) {
    if (this.drop && this.drop.phase === 'fall') return;
    if (!this.cool.trigger()) return;
    this.lastTapKind = this.h.kind;
    const b = getRoomBounds();
    // drops in a row grow (live time, so impact frames don't break the chain)
    this.chain = this.liveTime - this.lastDropAt < ANVIL_TIMING.chainWindow ? this.chain + 1 : 0;
    this.lastDropAt = this.liveTime;
    const chain = this.chain;
    const half = ANVIL.half * ANVIL.grow[Math.min(chain, ANVIL.grow.length - 1)];
    const target = entity ?? this.nearest(point.x, ANVIL.homingReach);
    const tc = target ? this.centreOf(target) : null;
    let x = tc ? tc.x : point.x;
    x = Math.min(b.right - half * 0.6, Math.max(b.left + half * 0.6, x));
    const top = b.ceiling + 0.25 + half * 1.2;
    const restY = b.floor;
    const dist = top - restY;
    // fall time from the kinematics (for the whistle and the shadow)
    const v0 = -ANVIL.startVy, g = ANVIL.gravity;
    const fallDur = (-v0 + Math.sqrt(v0 * v0 + 2 * g * dist)) / g;
    this.drop = {
      phase: 'fall', t: 0, x, y: top, vy: ANVIL.startVy, half, restY, target, homing: !!tc,
      hit: false, chain, rock: 0, tilt: 0, fallDur,
    };
    this.h.emit('swing', this.at.set(x, top, 0), fallDur);
  }

  /** Did the anvil's bottom edge (between y0 above and y1 below) touch the target? Returns the contact point. */
  private sweepContact(d: Drop, y0: number, y1: number): THREE.Vector3 | null {
    const cand = d.target ? [d.target] : this.h.entities.filter((e) => e.receiveHit && e.pick);
    const steps = Math.max(1, Math.ceil((y0 - y1) / 0.04));
    for (let s = 1; s <= steps; s++) {
      const y = y0 + (y1 - y0) * (s / steps);
      for (const e of cand) {
        for (const k of [0, -0.45, 0.45, -0.8, 0.8]) {
          const x = d.x + k * d.half;
          if (pickAtPoint(e, x, y)) {
            d.target = e;
            return this.at.set(x, y, 0);
          }
        }
      }
    }
    return null;
  }

  private land(d: Drop, contact: THREE.Vector3 | null) {
    const h = this.h;
    const b = getRoomBounds();
    if (contact && d.target) {
      d.hit = true;
      const s = Math.min(1, ANVIL.strength + ANVIL.strengthStep * d.chain);
      const chain = d.chain;
      const res = h.hit(d.target, {
        kind: 'whack', point: contact.clone(), direction: new THREE.Vector3(0, -1, 0), speed: Math.abs(d.vy), strength: s,
      }, {
        shake: 1.4 + 0.2 * chain, hitStop: 1.4, burst: 'impact', burstAhead: 0, impact: () => anvilImpact(chain),
      });
      h.emit('punch', contact, Math.abs(d.vy));
      h.burst('dust', new THREE.Vector3(d.x - d.half * 0.7, b.floor + 0.02, 0));
      h.burst('dust', new THREE.Vector3(d.x + d.half * 0.7, b.floor + 0.02, 0));
      if (res && !res.blocked) h.burst('stars', contact);
      // it comes to rest on the pancake
      d.restY = b.floor + ANVIL.pancake * (d.half / ANVIL.half);
      d.vy *= 0.35;
    } else {
      // a clean miss: it craters the floor
      d.y = d.restY;
      h.burst('dust', new THREE.Vector3(d.x, b.floor + 0.02, 0));
      h.burst('dust', new THREE.Vector3(d.x - d.half, b.floor + 0.02, 0));
      h.burst('dust', new THREE.Vector3(d.x + d.half, b.floor + 0.02, 0));
      h.shake(0.45 + 0.1 * d.chain);
      h.hitStop(40);
      h.emit('whiff', this.at.set(d.x, b.floor, 0), 0);
      d.phase = 'rest';
      d.t = 0;
      d.rock = 0.5;
    }
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    const animDt = frozen ? 0 : dt;
    this.liveTime += animDt;
    if (this.cool.tick(animDt)) this.readyPing = 1;
    if (this.readyPing > 0) this.readyPing = Math.max(0, this.readyPing - dt * 3.5);
    this.cursor.lerp(h.ptr, damp(40, dt));
    this.spin += dt * 2.2;
    const d = this.drop;
    if (!d || animDt <= 0) return;
    d.t += animDt;
    if (d.phase === 'fall') {
      // home onto the creature for most of the fall, then commit
      if (d.homing && d.target && d.t < d.fallDur * 0.7) {
        const c = this.centreOf(d.target);
        if (c) {
          const b = getRoomBounds();
          const tx = Math.min(b.right - d.half * 0.6, Math.max(b.left + d.half * 0.6, c.x));
          d.x += (tx - d.x) * damp(14, animDt);
        }
      }
      const y0 = d.y;
      d.vy -= ANVIL.gravity * animDt;
      d.y += d.vy * animDt;
      if (!d.hit) {
        const contact = this.sweepContact(d, y0, Math.max(d.y, d.restY));
        if (contact) {
          this.land(d, contact);
          d.y = contact.y;
          return;
        }
      }
      if (d.y <= d.restY) {
        if (!d.hit) this.land(d, null);
        else { d.y = d.restY; d.phase = 'rest'; d.t = 0; d.rock = 0.35; }
      }
    } else if (d.phase === 'rest') {
      d.rock *= Math.exp(-5 * animDt);
      d.tilt = Math.sin(d.t * 16) * 0.08 * d.rock;
      if (d.t >= ANVIL.rest) {
        d.phase = 'poof';
        d.t = 0;
        h.burst('dust', this.at.set(d.x, d.y + d.half * 0.5, 0));
        h.burst('sparkle', this.at.set(d.x, d.y + d.half * 0.9, 0));
      }
    } else if (d.phase === 'poof' && d.t >= ANVIL.poof) {
      this.drop = null;
    }
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const ppm = getRoomBounds().pxPerMeter;
    const d = this.drop;
    if (d) this.drawDrop(g, d, dpr, ppm);
    if (h.appear > 0.01 && !(d && this.lastTapKind === 'touch')) this.drawCursor(g, dpr);
  }

  private drawDrop(g: CanvasRenderingContext2D, d: Drop, dpr: number, ppm: number) {
    const h = this.h;
    const b = getRoomBounds();
    const halfPx = d.half * ppm;
    // the shadow on the floor grows as it falls
    if (d.phase === 'fall') {
      const k = clamp01(d.t / d.fallDur);
      h.toScreen(d.x, b.floor, this.scr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = `rgba(42,33,64,${(0.12 + 0.28 * k * k).toFixed(3)})`;
      ellipse(g, this.scr.x, this.scr.y, halfPx * (0.35 + 0.75 * k), halfPx * 0.12 * (0.5 + 0.5 * k));
      g.fill();
      // the target: a red ring on the creature (or the spot) that tightens as it comes down
      const c = d.target ? this.centreOf(d.target) : null;
      h.toScreen(d.x, c ? c.y : b.floor + 0.2, this.scr2);
      this.drawTarget(g, dpr, this.scr2.x, this.scr2.y, halfPx * (1.1 - 0.5 * k), 0.85, k);
    }
    // the anvil (art units: 1 = half its width)
    const sprite = anvilCache.get('a', halfPx * dpr, ART_BOX, drawAnvil);
    h.toScreen(d.x, d.y, this.scr);
    let sx = 1, sy = 1, alpha = 1;
    if (d.phase === 'fall') { sy = 1.08; sx = 0.95; } // stretched by the speed
    if (d.phase === 'rest' && d.t < 0.12) { const k = 1 - d.t / 0.12; sy = 1 - 0.18 * k; sx = 1 + 0.12 * k; }
    if (d.phase === 'poof') { const k = clamp01(d.t / ANVIL.poof); sx = sy = 1 + 0.25 * k; alpha = 1 - k; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(this.scr.x, this.scr.y);
    g.rotate(d.tilt);
    g.scale(sx, sy);
    g.globalAlpha = alpha;
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.globalAlpha = 1;
    // speed streaks above it while it falls
    if (d.phase === 'fall' && d.vy < -4) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineCap = 'round';
      g.lineWidth = Math.max(2, halfPx * 0.05);
      const len = Math.min(halfPx * 1.6, -d.vy * ppm * 0.05);
      for (const k of [-0.6, -0.15, 0.4]) {
        const x = this.scr.x + k * halfPx, y = this.scr.y - halfPx * 1.15;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - len); g.stroke();
      }
    }
  }

  /** A dashed red-and-white target ring with four ticks. */
  private drawTarget(g: CanvasRenderingContext2D, dpr: number, x: number, y: number, r: number, alpha: number, k: number) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.save();
    g.translate(x, y);
    g.rotate(this.spin * (1 + 2 * k));
    g.globalAlpha = alpha;
    g.lineWidth = Math.max(3, r * 0.1);
    g.strokeStyle = OUTLINE;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
    g.setLineDash([r * 0.35, r * 0.22]);
    g.lineWidth = Math.max(2, r * 0.06);
    g.strokeStyle = '#ff5148';
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    g.lineWidth = Math.max(2.5, r * 0.07);
    g.strokeStyle = '#ffffff';
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      g.beginPath();
      g.moveTo(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72);
      g.lineTo(Math.cos(a) * r * 1.22, Math.sin(a) * r * 1.22);
      g.stroke();
    }
    g.restore();
  }

  /** The cursor: a little anvil bobbing over a target ring (dimmed, with a sweep, while it cools down). */
  private drawCursor(g: CanvasRenderingContext2D, dpr: number) {
    const h = this.h;
    const unit = h.unitCss() * h.appear;
    h.toScreen(this.cursor.x, this.cursor.y, this.scr);
    const x = this.scr.x, y = this.scr.y;
    const cooling = this.cool.fraction > 0;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawTarget(g, dpr, x, y, unit * 0.36, cooling ? 0.45 : 0.95, 0);
    const half = unit * 0.42;
    const sprite = anvilCache.get('c', half * dpr, ART_BOX, drawAnvil);
    const bob = Math.sin(h.time * 5) * unit * 0.04;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = cooling ? 0.55 : 1;
    g.drawImage(sprite.canvas, x - sprite.ox / dpr, y - unit * 0.48 + bob - sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.globalAlpha = 1;
    if (cooling || this.readyPing > 0) this.drawCooldown(g, x, y, unit, dpr);
  }

  private drawCooldown(g: CanvasRenderingContext2D, x: number, y: number, unit: number, dpr: number) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = Math.max(14, unit * 0.5);
    const w = Math.max(3, unit * 0.075);
    const left = this.cool.fraction;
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

export const anvilTool: ToolDef = {
  info: {
    id: 'anvil',
    group: 'over',
    name: 'Sky Anvil',
    blurb: 'Call in a gigantic anvil from the sky. Keep calling: they get bigger.',
    howTo: {
      mouse: 'Click it (or anywhere) to drop an anvil on it · drop again when ready for a bigger one · hold to grab',
      touch: 'Tap it (or anywhere) to drop an anvil on it · drop again when ready for a bigger one · hold to grab',
    },
  },
  create: (host) => new AnvilTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ART_BOX, 0, (gg, u) => drawAnvil(gg, u));
  },
};
