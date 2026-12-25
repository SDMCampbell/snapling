/**
 * The banana peel: a trap. Tap the floor (or anywhere: it lands on the floor below) and a peel is tossed
 * there; after a moment it's slippery. When the creature steps on it, lands on it or is knocked across it,
 * its feet shoot out from under it (WHOOPS!), it flips heels over head and lands on its back. The faster it
 * was going, the bigger the wipeout. Up to PEEL.max peels lie about at once, and they stay where they are
 * while you pick another tool: lay a few, then bat it into them.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { pickAtPoint } from '../pick';
import { OUTLINE, SpriteCache, clamp01, crease, ellipse, iconFit, inkFill, linear, outlineW, shine, type Box } from './art';
import { Cooldown } from './cooldown';
import { peelImpact } from './impact-tuning';
import type { ToolController, ToolDef, ToolHost } from './types';

/** Tuning (metres, seconds). */
export const PEEL = {
  /** Peels on the floor at once (the oldest goes when another is tossed). */
  max: 3,
  /** One toss per this long. */
  reload: 0.4,
  /** Toss flight: speed along the floor (m/s), shortest and longest flight (s), arc height (m) per metre thrown. */
  tossSpeed: 6.5,
  minFlight: 0.2,
  maxFlight: 0.5,
  arc: 0.28,
  /** It's slippery this long after it lands. */
  arm: 0.3,
  /** It browns and fades away after this long on the floor (the fade takes `fade`). */
  life: 30,
  fade: 0.8,
  /** Half its width on the floor (m) and how high above the floor a foot still counts as on it. */
  half: 0.16,
  feet: 0.04,
  /** The slip: strength standing still, and what running across it at `fullSpeed` m/s (or faster) adds. */
  strength: 0.5,
  speedBonus: 0.5,
  fullSpeed: 3.5,
  /** Slower than this (m/s) and it has no direction of its own: it slips away from the peel's middle. */
  stillSpeed: 0.4,
  /** How long it stays out of every peel's reach after a slip (it's in the air anyway). */
  again: 0.45,
  /** The landing on its back: a thud from the floor, harder the faster it came down and the bigger the slip. */
  landBase: 0.3,
  landPerSpeed: 0.1,
  landSlipBonus: 0.3,
  /** It must have been falling at least this fast (m/s) for the landing to count, within this long of the slip. */
  landMinFall: 1.2,
  landWindow: 2.5,
  /** Bait: an idle creature is told about the nearest slippery peel this often (it wanders over for a look). */
  lureEvery: 2.2,
};

/** How hard a slip is (0..1) for a creature crossing the peel at `speed` m/s along the floor. */
export function slipStrength(speed: number, P = PEEL): number {
  const s = Number.isFinite(speed) ? Math.abs(speed) : 0;
  return Math.min(1, P.strength + P.speedBonus * clamp01(s / P.fullSpeed));
}

/**
 * Which way its feet go (+1 right / -1 left): the way it was travelling; if it was standing, away from the
 * peel's middle; dead centre, `coin` (a random -1 / +1) decides.
 */
export function slipDir(vx: number, offset: number, coin: number, P = PEEL): number {
  if (Math.abs(vx) >= P.stillSpeed) return vx > 0 ? 1 : -1;
  if (Math.abs(offset) > 0.02) return offset > 0 ? 1 : -1;
  return coin >= 0 ? 1 : -1;
}

/** How hard it lands on its back (0..1) after a slip of strength `slip`, coming down at `fall` m/s. */
export function landStrength(fall: number, slip: number, P = PEEL): number {
  const f = Number.isFinite(fall) ? Math.abs(fall) : 0;
  return clamp01(P.landBase + P.landPerSpeed * f + P.landSlipBonus * (clamp01(slip) - P.strength));
}

/** Where a tossed peel is at share k (0..1) of its flight: a low arc from the hand to its spot on the floor. */
export function tossPoint(from: { x: number; y: number }, to: { x: number; y: number }, k: number, P = PEEL): { x: number; y: number } {
  const t = clamp01(k);
  const h = Math.max(0.12, Math.abs(to.x - from.x) * P.arc);
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t + h * 4 * t * (1 - t) };
}

const C = {
  skin: 0xffd23f,
  skinLight: 0xffec8a,
  skinShade: 0xe29a1c,
  inside: 0xfff6c9,
  insideShade: 0xf0d98a,
  stem: 0x8a5a2b,
  stemDark: 0x4f3118,
};

/**
 * A peel lying on the floor, in its own units (1 = half its width). Origin where its middle touches the
 * floor, y down: the stub of the stem sticks up in the middle, three flaps droop left, right and forward.
 */
const LIE_BOX: Box = { x0: -1.16, y0: -1.2, x1: 1.16, y1: 0.2 };
export function drawPeel(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx) * 1.15;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const flap = (s: number, tipY: number) => {
    // a thick band of skin: arcs out from the crown and droops to a point on the floor
    g.beginPath();
    g.moveTo(s * 0.08, -0.9);
    g.bezierCurveTo(s * 0.56, -1.0, s * 1.02, -0.62, s * 1.08, tipY);
    g.bezierCurveTo(s * 0.84, -0.4, s * 0.52, -0.5, s * 0.16, -0.22);
    g.closePath();
    inkFill(g, linear(g, 0, -0.95, s * 0.7, 0, [[0, C.skinLight], [0.45, C.skin], [1, C.skinShade]]), ow);
    // the pale inside showing along its lower edge
    g.beginPath();
    g.moveTo(s * 1.08, tipY);
    g.bezierCurveTo(s * 0.84, -0.4, s * 0.52, -0.5, s * 0.16, -0.22);
    g.bezierCurveTo(s * 0.5, -0.38, s * 0.82, -0.28, s * 1.08, tipY);
    g.closePath();
    g.fillStyle = `#${C.inside.toString(16)}`;
    g.fill();
    shine(g, 0.055, 0.8, () => { g.moveTo(s * 0.34, -0.86); g.quadraticCurveTo(s * 0.74, -0.78, s * 0.92, -0.42); });
  };
  flap(-1, -0.02);
  flap(1, -0.1);
  // the front flap: a pointed tongue hanging toward the viewer, inside out
  g.beginPath();
  g.moveTo(-0.22, -0.74);
  g.bezierCurveTo(-0.34, -0.3, -0.2, 0.02, 0.06, 0.13);
  g.bezierCurveTo(0.26, -0.02, 0.32, -0.36, 0.22, -0.74);
  g.closePath();
  inkFill(g, linear(g, 0, -0.7, 0, 0.12, [[0, C.inside], [1, C.insideShade]]), ow);
  crease(g, C.skinShade, 0.035, 0.7, () => { g.moveTo(0, -0.6); g.quadraticCurveTo(0, -0.3, 0.04, -0.08); });
  // the crown where the flaps meet, and the stub of the stem
  g.beginPath();
  g.moveTo(-0.27, -0.72);
  g.quadraticCurveTo(-0.24, -0.98, 0, -1.0);
  g.quadraticCurveTo(0.24, -0.98, 0.27, -0.72);
  g.quadraticCurveTo(0, -0.62, -0.27, -0.72);
  g.closePath();
  inkFill(g, linear(g, -0.2, -1, 0.2, -0.66, [[0, C.skinLight], [1, C.skin]]), ow);
  g.beginPath();
  g.moveTo(-0.08, -0.98);
  g.lineTo(-0.06, -1.13);
  g.lineTo(0.08, -1.13);
  g.lineTo(0.09, -0.98);
  g.closePath();
  inkFill(g, linear(g, 0, -1.13, 0, -0.98, [[0, C.stemDark], [1, C.stem]]), ow * 0.9);
}

/**
 * A peel held up by its stem (the cursor): origin at the stem, y down, the flaps hanging limp below.
 */
const HELD_BOX: Box = { x0: -0.62, y0: -0.12, x1: 0.62, y1: 1.3 };
export function drawPeelHeld(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx) * 1.15;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const flap = (x0: number, tipX: number, tipY: number, bend: number, inside: boolean) => {
    g.beginPath();
    g.moveTo(x0 - 0.13, 0.2);
    g.bezierCurveTo(x0 - 0.2 + bend, 0.55, tipX - 0.16, tipY - 0.3, tipX, tipY);
    g.bezierCurveTo(tipX + 0.14, tipY - 0.32, x0 + 0.22 + bend, 0.55, x0 + 0.13, 0.2);
    g.closePath();
    inkFill(g, inside
      ? linear(g, 0, 0.2, 0, tipY, [[0, C.inside], [1, C.insideShade]])
      : linear(g, x0 - 0.2, 0.2, x0 + 0.2, tipY, [[0, C.skinLight], [0.5, C.skin], [1, C.skinShade]]), ow);
  };
  flap(-0.16, -0.46, 1.08, -0.12, false);
  flap(0.16, 0.46, 1.04, 0.12, false);
  flap(0, 0.03, 1.22, 0, true);
  shine(g, 0.05, 0.7, () => { g.moveTo(-0.3, 0.42); g.quadraticCurveTo(-0.42, 0.66, -0.44, 0.86); });
  // crown + stem
  g.beginPath();
  g.moveTo(-0.3, 0.26);
  g.quadraticCurveTo(-0.24, 0.04, 0, 0.02);
  g.quadraticCurveTo(0.24, 0.04, 0.3, 0.26);
  g.quadraticCurveTo(0, 0.36, -0.3, 0.26);
  g.closePath();
  inkFill(g, linear(g, -0.2, 0, 0.2, 0.3, [[0, C.skinLight], [1, C.skin]]), ow);
  g.beginPath();
  g.moveTo(-0.08, 0.04);
  g.lineTo(-0.06, -0.09);
  g.lineTo(0.08, -0.09);
  g.lineTo(0.09, 0.04);
  g.closePath();
  inkFill(g, linear(g, 0, -0.09, 0, 0.04, [[0, C.stemDark], [1, C.stem]]), ow * 0.9);
}

type Phase = 'fly' | 'lie' | 'off';

interface Peel {
  phase: Phase;
  t: number;
  /** Where it lies (or will land). */
  x: number;
  /** Flight: from, duration; flying off after a slip: velocity. */
  fx: number; fy: number; dur: number;
  px: number; py: number; vx: number; vy: number;
  rot: number; spin: number;
  /** Mirrored art, so three peels don't look stamped. */
  flip: number;
  /** Landing squash 1 -> 0. */
  squash: number;
}

/** What we know about a creature between frames (for its speed along the floor). */
interface Track {
  x: number; y: number; vx: number; vy: number; seen: number; noSlipUntil: number;
  /** Mid-slip: time since, the fastest it has fallen, how hard the slip was. */
  fall: { t: number; minVy: number; s: number } | null;
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export class PeelTool implements ToolController {
  readonly id = 'peel' as const;
  readonly holdUse = false;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(8);
  private readonly load = new Cooldown(PEEL.reload);
  private readonly peels: Peel[] = [];
  private readonly tracks = new WeakMap<Entity, Track>();
  private readonly cursor = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private live = 0;
  private swing = 0;
  private lureT = 0;

  constructor(host: ToolHost) { this.h = host; }

  get busy() { return false; }
  get effects() { return this.peels.length > 0; }
  get lingers() { return this.peels.length > 0; }
  get anchor() { return this.cursor; }
  /** Peels on the floor that are slippery right now (tests). */
  get armed(): number { return this.peels.filter((p) => p.phase === 'lie' && p.t >= PEEL.arm).length; }

  equip() { this.cursor.copy(this.h.ptr); }
  /** Peels stay where they are (pause, switching tools): they're the point. */
  reset() { /* */ }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  useStart() { /* */ }
  useEnd() { /* */ }
  swipeHit(): boolean { return false; }

  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  tap(point: THREE.Vector3, entity: Entity | null) {
    if (!this.load.trigger()) return;
    const h = this.h;
    const b = getRoomBounds();
    // tapped on it: at its feet
    const c = entity ? this.centreOf(entity) : null;
    const x = Math.min(b.right - PEEL.half, Math.max(b.left + PEEL.half, c ? c.x : point.x));
    const fx = h.ptr.x, fy = Math.max(b.floor + 0.05, h.ptr.y);
    const dist = Math.hypot(x - fx, fy - b.floor);
    const dur = Math.min(PEEL.maxFlight, Math.max(PEEL.minFlight, dist / PEEL.tossSpeed));
    const lying = this.peels.filter((p) => p.phase !== 'off');
    if (lying.length >= PEEL.max) {
      // the oldest one is flicked away
      const old = lying[0];
      old.phase = 'off'; old.t = 0; old.px = old.x; old.py = b.floor + 0.05; old.vx = (Math.random() - 0.5) * 2; old.vy = 3.2; old.spin = 9;
    }
    this.peels.push({
      phase: 'fly', t: 0, x, fx, fy, dur, px: fx, py: fy, vx: 0, vy: 0,
      rot: 0, spin: (x >= fx ? 1 : -1) * (7 + Math.random() * 4), flip: Math.random() < 0.5 ? -1 : 1, squash: 0,
    });
    this.swing = 1;
    h.emit('swing', this.at.set(fx, fy, 0), dist / dur, 'peel');
  }

  /** Is `e` standing on (or sliding across) the peel at x? Returns the contact x, or null. */
  private onPeel(e: Entity, x: number, floor: number): number | null {
    for (const k of [0, -0.7, 0.7]) {
      const px = x + k * PEEL.half;
      if (pickAtPoint(e, px, floor + PEEL.feet)) return px;
    }
    return null;
  }

  private onFloor(e: Entity, x: number, floor: number): boolean {
    for (const k of [0, -1, 1]) if (pickAtPoint(e, x + k * 0.12, floor + 0.05)) return true;
    return false;
  }

  /** It comes down on its back: a thud from the floor (a 'smash', the peel's); a wipeout gets its frame here. */
  private land(e: Entity, x: number, floor: number, fall: number, slip: number) {
    const s = landStrength(fall, slip);
    this.h.hit(e, {
      kind: 'smash', point: new THREE.Vector3(x, floor + 0.03, 0), direction: new THREE.Vector3(0, 1, 0), speed: Math.abs(fall), strength: s, tool: 'peel',
    }, {
      shake: 0.8, hitStop: 0.7, burst: 'dust', burstAhead: 0, impact: () => peelImpact(slip),
    });
  }

  private slip(p: Peel, e: Entity, contactX: number, tr: Track, floor: number) {
    const h = this.h;
    const c = this.centreOf(e)!;
    const dir = slipDir(tr.vx, c.x - p.x, Math.random() - 0.5);
    const s = slipStrength(tr.vx);
    const point = new THREE.Vector3(contactX, floor + PEEL.feet, 0);
    // its feet shoot forward and up; the creature turns it into a backward flip (see TOOLS.peelSpin)
    h.hit(e, {
      kind: 'slap', point, direction: new THREE.Vector3(dir * 0.5, 0.87, 0), speed: Math.max(3, Math.abs(tr.vx)), strength: s, tool: 'peel',
    }, {
      shake: 0.55, hitStop: 0.5, burst: 'dust', burstAhead: 0,
    });
    tr.noSlipUntil = this.live + PEEL.again;
    tr.fall = { t: 0, minVy: 0, s };
    // the peel shoots out the other way
    p.phase = 'off'; p.t = 0; p.px = p.x; p.py = floor + 0.06;
    p.vx = -dir * (3.5 + 3 * s); p.vy = 2.6 + 1.5 * s; p.spin = -dir * 16;
  }

  /** Peels fly, lie, trip things up and fade; the same whether or not the peel is the equipped tool. */
  private step(dt: number, frozen: boolean) {
    const h = this.h;
    const live = frozen ? 0 : dt;
    if (live <= 0) return;
    this.live += live;
    const b = getRoomBounds();
    // the creatures' speed along the floor
    for (const e of h.entities) {
      if (!e.receiveHit || !e.pick) continue;
      const c = this.centreOf(e);
      if (!c) continue;
      let tr = this.tracks.get(e);
      if (!tr || this.live - tr.seen > 0.25) { tr = { x: c.x, y: c.y, vx: 0, vy: 0, seen: this.live, noSlipUntil: tr?.noSlipUntil ?? 0, fall: null }; this.tracks.set(e, tr); continue; }
      const k = damp(18, live);
      tr.vx += ((c.x - tr.x) / live - tr.vx) * k;
      tr.vy += ((c.y - tr.y) / live - tr.vy) * k;
      tr.x = c.x; tr.y = c.y; tr.seen = this.live;
      const f = tr.fall;
      if (f) {
        f.t += live;
        f.minVy = Math.min(f.minVy, tr.vy);
        if (f.t > PEEL.landWindow || h.gripping) tr.fall = null;
        else if (f.t > 0.22 && f.minVy < -PEEL.landMinFall && tr.vy > -0.6 && this.onFloor(e, c.x, b.floor)) {
          tr.fall = null;
          this.land(e, c.x, b.floor, f.minVy, f.s);
        }
      }
    }
    this.lureT -= live;
    if (this.lureT <= 0) { this.lureT = PEEL.lureEvery; this.lure(); }
    for (let i = this.peels.length - 1; i >= 0; i--) {
      const p = this.peels[i];
      p.t += live;
      if (p.squash > 0) p.squash = Math.max(0, p.squash - live * 6);
      if (p.phase === 'fly') {
        const q = tossPoint({ x: p.fx, y: p.fy }, { x: p.x, y: b.floor }, p.t / p.dur);
        p.px = q.x; p.py = q.y;
        p.rot += p.spin * live;
        if (p.t >= p.dur) {
          p.phase = 'lie'; p.t = 0; p.rot = 0; p.squash = 1;
          p.x = Math.min(b.right - PEEL.half, Math.max(b.left + PEEL.half, p.x));
          h.emit('whiff', this.at.set(p.x, b.floor, 0), 2, 'peel');
          this.lureT = Math.min(this.lureT, PEEL.arm);
        }
      } else if (p.phase === 'lie') {
        p.x = Math.min(b.right - PEEL.half, Math.max(b.left + PEEL.half, p.x));
        if (p.t >= PEEL.life + PEEL.fade) { this.peels.splice(i, 1); continue; }
        if (p.t < PEEL.arm || p.t >= PEEL.life) continue;
        for (const e of h.entities) {
          if (!e.receiveHit || !e.pick || (e as { stowed?: boolean }).stowed) continue;
          const tr = this.tracks.get(e);
          if (!tr || this.live < tr.noSlipUntil) continue;
          // in the player's grip it's carried, not walking
          if (h.gripping) continue;
          const cx = this.onPeel(e, p.x, b.floor);
          if (cx === null) continue;
          this.slip(p, e, cx, tr, b.floor);
          break;
        }
      } else {
        p.vy -= 12 * live;
        p.px += p.vx * live; p.py += p.vy * live;
        p.rot += p.spin * live;
        if (p.t > 0.7 || p.py < b.floor - 0.3) this.peels.splice(i, 1);
      }
    }
  }

  /** Bait: tell each creature about the slippery peel nearest to it (an idle one wanders over). */
  private lure() {
    for (const e of this.h.entities) {
      const go = (e as { lure?: (x: number) => void }).lure;
      const c = go && e.receiveHit ? this.centreOf(e) : null;
      if (!go || !c) continue;
      let best: Peel | null = null;
      for (const p of this.peels) {
        if (p.phase !== 'lie' || p.t < PEEL.arm || p.t >= PEEL.life) continue;
        if (!best || Math.abs(p.x - c.x) < Math.abs(best.x - c.x)) best = p;
      }
      if (best) { try { go.call(e, best.x); } catch { /* gone */ } }
    }
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    this.load.tick(frozen ? 0 : dt);
    this.cursor.lerp(this.h.ptr, damp(40, dt));
    if (this.swing > 0) this.swing = Math.max(0, this.swing - dt * 5);
    this.step(dt, frozen);
  }

  linger(dt: number, frozen: boolean, g: CanvasRenderingContext2D) {
    if (dt <= 0) return;
    this.load.tick(frozen ? 0 : dt);
    this.step(dt, frozen);
    this.drawPeels(g);
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    this.drawPeels(g);
    if (this.h.appear > 0.01) this.drawCursor(g);
  }

  private drawPeels(g: CanvasRenderingContext2D) {
    const h = this.h;
    const dpr = h.dpr;
    const b = getRoomBounds();
    const u = PEEL.half * b.pxPerMeter;
    const sprite = this.cache.get('lie', u * dpr, LIE_BOX, drawPeel);
    for (const p of this.peels) {
      let x = p.x, y = b.floor, rot = 0, sx = 1, sy = 1, alpha = 1;
      if (p.phase === 'fly' || p.phase === 'off') {
        x = p.px; y = p.py; rot = p.rot;
        if (p.phase === 'off') alpha = clamp01(1 - (p.t - 0.4) / 0.3);
        if (p.phase === 'fly') { const k = 0.7 + 0.3 * clamp01(p.t / p.dur); sx = sy = k; }
      } else {
        // landing splat, then (once slippery) a slow glint; browning and fading at the end of its life
        sy = 1 - 0.3 * p.squash; sx = 1 + 0.22 * p.squash;
        if (p.t >= PEEL.life) alpha = clamp01(1 - (p.t - PEEL.life) / PEEL.fade);
      }
      h.toScreen(x, y, this.scr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.translate(this.scr.x, this.scr.y);
      if (p.phase === 'lie') {
        // a soft contact shadow
        g.fillStyle = `rgba(42,33,64,${(0.18 * alpha).toFixed(3)})`;
        ellipse(g, 0, u * 0.06, u * 1.02 * sx, u * 0.14);
        g.fill();
      }
      g.rotate(-rot);
      g.scale(sx * p.flip, sy);
      g.globalAlpha = alpha;
      const dy = p.phase === 'lie' ? 0 : u * 0.5; // in the air it turns about its middle
      g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr + dy, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
      g.globalAlpha = 1;
      if (p.phase === 'lie' && p.t >= PEEL.arm && p.t < PEEL.life) {
        // slippery: a glint that comes and goes
        const tw = Math.max(0, Math.sin((p.t - PEEL.arm) * 3.2 + p.x * 7));
        if (tw > 0.55) {
          const k = (tw - 0.55) / 0.45;
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.translate(this.scr.x + p.flip * u * 0.6, this.scr.y - u * 0.82);
          g.strokeStyle = `rgba(255,255,255,${(0.95 * k).toFixed(3)})`;
          g.lineCap = 'round';
          g.lineWidth = Math.max(1.5, u * 0.07);
          const r = u * 0.24 * k;
          g.beginPath(); g.moveTo(-r, 0); g.lineTo(r, 0); g.moveTo(0, -r); g.lineTo(0, r); g.stroke();
        }
      }
    }
  }

  /** The cursor: a peel dangling from the glove's pinch (dimmed while the next one isn't ready), and where it'll land. */
  private drawCursor(g: CanvasRenderingContext2D) {
    const h = this.h;
    const dpr = h.dpr;
    const b = getRoomBounds();
    const unit = h.unitCss() * h.appear;
    const ready = this.load.ready;
    if (h.kind === 'mouse' && ready && !h.gripping && !h.pressed) {
      // the spot on the floor below the pointer
      const x = Math.min(b.right - PEEL.half, Math.max(b.left + PEEL.half, this.cursor.x));
      h.toScreen(x, b.floor, this.scr);
      const u = PEEL.half * b.pxPerMeter;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.setLineDash([u * 0.3, u * 0.22]);
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(42,33,64,0.55)';
      ellipse(g, this.scr.x, this.scr.y, u * 1.05, u * 0.22);
      g.stroke();
      g.setLineDash([]);
    }
    h.toScreen(this.cursor.x, this.cursor.y, this.scr);
    const x = this.scr.x, y = this.scr.y;
    const pu = unit * 0.5;
    const sprite = this.cache.get('held', pu * dpr, HELD_BOX, drawPeelHeld);
    // it swings under the fist as the hand moves, and flicks forward on a toss
    const sway = Math.max(-0.5, Math.min(0.5, -h.vel.x * 0.05)) + Math.sin(h.time * 3) * 0.05 - this.swing * 0.9;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(x, y + unit * 0.12);
    g.rotate(sway);
    const k = ready ? 1 : 0.35 + 0.65 * (1 - this.load.fraction);
    g.scale(k, k);
    g.globalAlpha = ready ? 1 : 0.6;
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.globalAlpha = 1;
    h.drawFist(g, x, y, -Math.PI / 2, 1, h.appear * 0.85);
  }
}

const ICON_BOX: Box = { x0: -1.14, y0: -1.2, x1: 1.14, y1: 0.24 };

export const peelTool: ToolDef = {
  info: {
    id: 'peel',
    group: 'throw',
    name: 'Banana Peel',
    blurb: 'Lay a trap. It slips when it steps on one. Faster means a bigger wipeout.',
    howTo: {
      mouse: 'Click the floor to toss a peel there · it slips when it steps on one · knock it across one for a wipeout · peels stay while you swap tools',
      touch: 'Tap the floor to toss a peel there · it slips when it steps on one · knock it across one for a wipeout · peels stay while you swap tools',
    },
  },
  create: (host) => new PeelTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ICON_BOX, -0.12, (gg, u) => {
      // a little shine of slipperiness on the floor under it
      gg.fillStyle = 'rgba(42,33,64,0.16)';
      ellipse(gg, 0, 0.07, 1.02, 0.13);
      gg.fill();
      drawPeel(gg, u);
      gg.strokeStyle = OUTLINE;
    });
  },
};
