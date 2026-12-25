/**
 * The Bubble Wand: hold to blow a stream of soap bubbles from the hoop. They drift (toward the creature when
 * it's near, with the wand's swing), and the ones that touch it stick and soap it up (it gets wet: zap it
 * after!). Enough bubbles and they merge into one big bubble round it (BLOOP!) that floats it up, helpless,
 * bobbing toward the ceiling; tap to pop it (POP!) and it drops like a stone. After a pop the hoop has to be
 * dipped again (a short re-dip the belt icon shows as a cooldown), so taps can't machine-gun it.
 */
import * as THREE from 'three';
import type { Entity, GrabHandle } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { OUTLINE, SpriteCache, clamp01, iconFit, inkCapsule, inkFill, linear, outlineW, shine, type Box } from './art';
import { Cooldown } from './cooldown';
import type { ToolController, ToolDef, ToolHost } from './types';

/** Tuning (metres, seconds). */
export const BUBBLE = {
  /** Bubbles per second while held, and the puff a press (or a tap) starts with. */
  rate: 9,
  puff: 2,
  speed: 1.6,
  speedJitter: 0.45,
  /** Share of the wand's own speed the bubbles take on (swing it to throw them). */
  follow: 0.3,
  /** Within this distance (m) of the creature the bubbles drift its way. */
  aimReach: 3.2,
  rMin: 0.06,
  rMax: 0.13,
  buoyancy: 0.32,
  drag: 0.9,
  life: 2.8,
  maxBubbles: 60,
  /** Soap each bubble that sticks adds (1 = engulfed), and how fast it wears off when you stop. */
  soapPerBubble: 0.13,
  soapDecay: 0.22,
  maxStuck: 10,
  /** A 'splash' tick (soapy: it gets wet) at most this often while bubbles keep sticking. */
  tickInterval: 0.15,
  tickStrength: 1,
  /** Floating in the big bubble: rise speed (m/s), how close to the ceiling it gets (m), the bob, and the
   *  longest it floats before it pops by itself; a tap can't pop it before `minFloat`. */
  floatSpeed: 1.0,
  floatTop: 0.95,
  bob: 0.07,
  maxFloat: 3.2,
  minFloat: 0.6,
  /** The pop: it drops this fast (m/s), and the pop's sting, from barely off the floor (`Low`) to the top of
   *  the float: float it off, then pop it, pays (popping it the moment it can be popped barely does). */
  popDropLow: 5,
  popDrop: 13,
  popStrengthLow: 0.25,
  popStrength: 0.85,
};

/** How high the float got, 0 (just lifted) .. 1 (at the top): the pop's payoff. */
export function popHeight(y: number, startY: number, top: number): number {
  const span = top - startY;
  return span <= 0.05 ? 1 : clamp01((y - startY) / span);
}

/** Re-dipping the hoop after a pop (s of live time): no soap builds and nothing sticks until it's done. */
export const BUBBLE_TIMING = { dip: 0.85 };

/** How soapy it is after one more bubble sticks (0..1+; >= 1 = engulfed). */
export function addSoap(soap: number, bubbles = 1, B = BUBBLE): number {
  return Math.max(0, soap) + B.soapPerBubble * Math.max(0, bubbles);
}

/** Where the floating bubble's centre goes `t` s after it engulfed it at `start` (rises, then bobs at the top). */
export function floatPoint(t: number, start: { x: number; y: number }, top: number, B = BUBBLE): { x: number; y: number } {
  const rise = Math.min(Math.max(0, top - start.y), B.floatSpeed * Math.max(0, t));
  const bob = Math.sin(t * 3.4) * B.bob * clamp01(t / 0.5);
  return { x: start.x + Math.sin(t * 1.7) * 0.12 * clamp01(t / 0.8), y: start.y + rise + bob };
}

const C = {
  hoop: 0xff7ab8,
  hoopLight: 0xffb3d6,
  hoopShade: 0xd94a8f,
  stick: 0x7fd0ff,
  stickLight: 0xc4ecff,
  stickShade: 0x3f9fd9,
};

/** Wand art: the hoop centred on the origin (radius 0.3), the stick running out along +x to 1.35. */
const WAND_BOX: Box = { x0: -0.42, y0: -0.42, x1: 1.45, y1: 0.42 };
export function drawWand(g: CanvasRenderingContext2D, unitPx: number, film = 1) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  inkCapsule(g, 0.34, 0, 1.32, 0, 0.06, linear(g, 0, -0.06, 0, 0.06, [[0, C.stickLight], [0.5, C.stick], [1, C.stickShade]]), ow);
  shine(g, 0.018, 0.6, () => { g.moveTo(0.45, -0.025); g.lineTo(1.2, -0.025); });
  // the soap film in the hoop
  if (film > 0.02) {
    g.save();
    g.globalAlpha = 0.55 * film;
    const fg = g.createLinearGradient(-0.25, -0.25, 0.25, 0.25);
    fg.addColorStop(0, '#9ff3ff'); fg.addColorStop(0.5, '#ffd1f0'); fg.addColorStop(1, '#fff3a6');
    g.beginPath(); g.arc(0, 0, 0.27, 0, Math.PI * 2); g.fillStyle = fg; g.fill();
    g.globalAlpha = 0.9 * film;
    g.beginPath(); g.arc(0, 0, 0.2, Math.PI * 1.1, Math.PI * 1.55);
    g.lineWidth = 0.035; g.strokeStyle = '#ffffff'; g.stroke();
    g.restore();
  }
  // the hoop (a thick plastic ring)
  for (const [w, c] of [[0.11 + ow * 2, OUTLINE], [0.11, null]] as const) {
    g.beginPath(); g.arc(0, 0, 0.3, 0, Math.PI * 2);
    g.lineWidth = w;
    g.strokeStyle = c ?? linear(g, -0.3, -0.3, 0.3, 0.3, [[0, C.hoopLight], [0.5, C.hoop], [1, C.hoopShade]]);
    g.stroke();
  }
  g.beginPath(); g.arc(0, 0, 0.3, Math.PI * 1.05, Math.PI * 1.45);
  g.lineWidth = 0.03; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.stroke();
  // the hoop's neck into the stick
  g.beginPath(); g.moveTo(0.28, -0.05); g.lineTo(0.38, -0.05); g.lineTo(0.38, 0.05); g.lineTo(0.28, 0.05); g.closePath();
  inkFill(g, '#ff9fcc', ow * 0.8);
}

/** A soap bubble at canvas px (x, y), radius r px: a clear body, an iridescent rim, a highlight. */
export function drawBubble(g: CanvasRenderingContext2D, x: number, y: number, r: number, alpha = 1, wob = 0) {
  if (r < 0.8) return;
  g.save();
  g.globalAlpha = alpha;
  g.translate(x, y);
  g.scale(1 + wob, 1 - wob);
  const body = g.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  body.addColorStop(0, 'rgba(255,255,255,0.05)');
  body.addColorStop(0.75, 'rgba(210,240,255,0.16)');
  body.addColorStop(1, 'rgba(255,220,250,0.42)');
  g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2);
  g.fillStyle = body; g.fill();
  const rim = g.createLinearGradient(-r, -r, r, r);
  rim.addColorStop(0, '#7fe8ff'); rim.addColorStop(0.45, '#ff9fe0'); rim.addColorStop(1, '#ffe27a');
  g.lineWidth = Math.max(1.2, r * 0.09);
  g.strokeStyle = rim; g.stroke();
  g.globalAlpha = alpha * 0.55;
  g.lineWidth = Math.max(0.8, r * 0.035);
  g.beginPath(); g.arc(0, 0, r + g.lineWidth * 1.5, 0, Math.PI * 2);
  g.strokeStyle = OUTLINE; g.stroke();
  g.globalAlpha = alpha * 0.95;
  g.beginPath(); g.arc(0, 0, r * 0.68, Math.PI * 1.08, Math.PI * 1.42);
  g.lineWidth = Math.max(1.2, r * 0.1); g.lineCap = 'round'; g.strokeStyle = '#ffffff'; g.stroke();
  g.beginPath(); g.arc(r * 0.38, r * 0.4, Math.max(0.8, r * 0.07), 0, Math.PI * 2);
  g.fillStyle = '#ffffff'; g.fill();
  g.restore();
}

interface Bub { x: number; y: number; vx: number; vy: number; r: number; age: number; ph: number }
/** A bubble stuck to the creature (offset from its middle, m). */
interface Stuck { ox: number; oy: number; r: number; ph: number }
/** A cosmetic pop ring (world). */
interface Pop { x: number; y: number; r: number; t: number }

type Phase = 'idle' | 'float';

class BubbleTool implements ToolController {
  readonly id = 'bubble' as const;
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(4);
  private readonly dip = new Cooldown(BUBBLE_TIMING.dip);
  private readonly bubs: Bub[] = [];
  private readonly stuck: Stuck[] = [];
  private readonly pops: Pop[] = [];
  private blowing = false;
  private emitAcc = 0;
  private soap = 0;
  private soapTarget: Entity | null = null;
  private tickT = 0;
  private readonly hoop = new THREE.Vector3();
  private hasHoop = false;
  private phase: Phase = 'idle';
  private floatT = 0;
  private readonly floatStart = { x: 0, y: 0 };
  /** Where the float tops out (world y), for the pop's payoff. */
  private floatTop = 0;
  private handle: GrabHandle | null = null;
  private big = 0.6;
  private wob = 0;
  private readonly at = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly box = new THREE.Box3();

  constructor(host: ToolHost) { this.h = host; }

  get busy() { return this.blowing || this.phase === 'float'; }
  get effects() { return this.bubs.length > 0 || this.pops.length > 0 || this.stuck.length > 0 || this.phase === 'float'; }
  get anchor() { return this.hoop; }
  get cooldown() { return this.dip.fraction; }

  equip() { this.hasHoop = false; }
  reset() {
    this.stopBlow();
    if (this.phase === 'float') this.pop(false);
    this.stuck.length = 0;
    this.soap = 0;
  }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  tap(point: THREE.Vector3, entity: Entity | null) { this.useStart(point, entity); this.useEnd(); }
  swipeHit(): boolean { return false; }

  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  private nearest(x: number, y: number, reach: number): Entity | null {
    let best: Entity | null = null, bd = reach;
    for (const e of this.h.entities) {
      if (!e.receiveHit || !e.pick) continue;
      const c = this.centreOf(e);
      if (!c) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  useStart(_point: THREE.Vector3, _entity: Entity | null) {
    // while it floats in its bubble, a press pops it (once it has had a moment to rise)
    if (this.phase === 'float') {
      if (this.floatT >= BUBBLE.minFloat) this.pop(true);
      return;
    }
    if (!this.hasHoop) this.placeHoop(1);
    if (!this.blowing) {
      this.blowing = true;
      this.h.emit('tool-start', this.hoop, 0);
    }
    if (this.dip.ready) for (let i = 0; i < BUBBLE.puff; i++) this.spawn();
  }

  useEnd() { this.stopBlow(); }

  private stopBlow() {
    if (!this.blowing) return;
    this.blowing = false;
    this.h.emit('tool-stop', this.hoop, 0);
  }

  /** The hoop sits up and out from the fist, on the side away from the room's edge. */
  private placeHoop(k: number) {
    const h = this.h, u = h.unitWorld();
    const b = getRoomBounds();
    const side = h.ptr.x > (b.left + b.right) / 2 ? -1 : 1;
    const tx = h.ptr.x + side * 0.75 * u, ty = h.ptr.y + 0.7 * u;
    if (!this.hasHoop || k >= 1) { this.hoop.set(tx, ty, 0); this.hasHoop = true; }
    else { this.hoop.x += (tx - this.hoop.x) * k; this.hoop.y += (ty - this.hoop.y) * k; }
  }

  private spawn() {
    if (this.bubs.length >= BUBBLE.maxBubbles) return;
    const h = this.h;
    // drift toward the creature when it's near, else up and away from the fist
    let dx = this.hoop.x - h.ptr.x, dy = this.hoop.y - h.ptr.y + 0.2;
    const e = this.nearest(this.hoop.x, this.hoop.y, BUBBLE.aimReach);
    const c = e ? this.centreOf(e) : null;
    if (c) { dx = c.x - this.hoop.x; dy = c.y - this.hoop.y; }
    const l = Math.hypot(dx, dy) || 1;
    const sp = BUBBLE.speed + (Math.random() - 0.5) * 2 * BUBBLE.speedJitter;
    const spread = (Math.random() - 0.5) * 0.7;
    const ux = dx / l, uy = dy / l;
    this.bubs.push({
      x: this.hoop.x + (Math.random() - 0.5) * 0.08, y: this.hoop.y + (Math.random() - 0.5) * 0.08,
      vx: (ux - uy * spread) * sp + h.vel.x * BUBBLE.follow, vy: (uy + ux * spread) * sp + h.vel.y * BUBBLE.follow,
      r: BUBBLE.rMin + Math.random() * (BUBBLE.rMax - BUBBLE.rMin), age: 0, ph: Math.random() * 6,
    });
  }

  /** A bubble touched the creature: it sticks, soaps it up, and enough of them engulf it. */
  private stick(b: Bub, e: Entity) {
    const c = this.centreOf(e);
    if (!c) return;
    this.soapTarget = e;
    if (this.stuck.length < BUBBLE.maxStuck) this.stuck.push({ ox: b.x - c.x, oy: b.y - c.y, r: b.r, ph: b.ph });
    else this.pops.push({ x: b.x, y: b.y, r: b.r, t: 0 });
    this.soap = addSoap(this.soap);
    if (this.tickT <= 0) {
      this.tickT = BUBBLE.tickInterval;
      const dir = new THREE.Vector3(b.vx, b.vy, 0);
      if (dir.lengthSq() < 1e-6) dir.set(0, -1, 0);
      this.h.hit(e, { kind: 'splash', point: new THREE.Vector3(b.x, b.y, 0), direction: dir.normalize(), speed: 1, strength: BUBBLE.tickStrength }, {
        shake: 0, hitStop: 0, burst: null, quiet: true,
      });
    }
    if (this.soap >= 1) this.engulf(e);
  }

  private engulf(e: Entity) {
    const c = this.centreOf(e);
    if (!c || !e.pick) return;
    const cand = e.pick(new THREE.Ray(new THREE.Vector3(c.x, c.y, 50), new THREE.Vector3(0, 0, -1)));
    let handle: GrabHandle | null = null;
    try { handle = cand ? cand.begin() : null; } catch { handle = null; }
    if (!handle) return;
    this.handle = handle;
    this.phase = 'float';
    this.floatT = 0;
    this.floatStart.x = c.x; this.floatStart.y = c.y;
    const wb = (e.object3d.userData?.worldBounds as ((b: THREE.Box3) => THREE.Box3) | undefined)?.(this.box);
    this.big = wb ? Math.max(0.35, 0.58 * Math.hypot(wb.max.x - wb.min.x, wb.max.y - wb.min.y)) : 0.6;
    this.stuck.length = 0;
    this.soap = 0;
    this.wob = 0.18;
    this.h.emit('swing', this.at.set(c.x, c.y, 0), 1);
    this.h.burst('sparkle', this.at);
  }

  /** Pop the big bubble: it drops like a stone (a sting on the way, so the floor smash counts as the wand's). */
  private pop(drop: boolean) {
    const h = this.h, e = this.soapTarget;
    const handle = this.handle;
    this.handle = null;
    this.phase = 'idle';
    this.dip.trigger();
    const c = e ? this.centreOf(e) : null;
    if (c) this.pops.push({ x: c.x, y: c.y, r: this.big, t: 0 });
    const k = c ? popHeight(c.y, this.floatStart.y, this.floatTop) : 0;
    const speed = BUBBLE.popDropLow + (BUBBLE.popDrop - BUBBLE.popDropLow) * k;
    try { handle?.release(new THREE.Vector3(0, drop ? -speed : 0, 0)); } catch { /* gone */ }
    if (drop && e && c) {
      const at = new THREE.Vector3(c.x, c.y + this.big * 0.6, 0);
      h.hit(e, { kind: 'slap', point: at, direction: new THREE.Vector3(0, -1, 0), speed, strength: BUBBLE.popStrengthLow + (BUBBLE.popStrength - BUBBLE.popStrengthLow) * k * k }, {
        shake: 0.4, hitStop: 0.5, burst: 'splash', burstAhead: 0,
        impact: () => ({ intensity: 0.3 + 0.3 * k, palette: 'water', frames: k > 0.7 ? 2 : 1, word: k > 0.7 ? 'KER-POP!' : 'POP!' }),
      });
    } else {
      h.emit('whiff', this.at.set(c?.x ?? 0, c?.y ?? 0, 0), 0);
    }
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    this.placeHoop(1 - Math.exp(-28 * dt));
    const live = frozen ? 0 : dt;
    if (live <= 0) return;
    this.dip.tick(live);
    this.tickT -= live;
    this.wob *= Math.exp(-4 * live);
    if (this.blowing && this.dip.ready && this.phase === 'idle') {
      this.emitAcc += live * BUBBLE.rate;
      while (this.emitAcc >= 1) { this.emitAcc -= 1; this.spawn(); }
    }
    const b = getRoomBounds();
    for (let i = this.bubs.length - 1; i >= 0; i--) {
      const u = this.bubs[i];
      u.age += live;
      u.vy += BUBBLE.buoyancy * live;
      const k = Math.exp(-BUBBLE.drag * live);
      u.vx *= k; u.vy *= k;
      u.x += (u.vx + Math.sin(u.age * 5 + u.ph) * 0.15) * live;
      u.y += u.vy * live;
      let dead = u.age > BUBBLE.life || u.x < b.left + u.r || u.x > b.right - u.r || u.y > b.ceiling - u.r || u.y < b.floor + u.r;
      if (!dead && this.phase === 'idle' && this.dip.ready) {
        const e = h.entityAt(u.x, u.y);
        if (e) { this.bubs.splice(i, 1); this.stick(u, e); continue; }
      } else if (!dead && this.phase === 'float') {
        const c = this.soapTarget ? this.centreOf(this.soapTarget) : null;
        if (c && Math.hypot(u.x - c.x, u.y - c.y) < this.big + u.r) dead = true;
      }
      if (dead) { this.bubs.splice(i, 1); this.pops.push({ x: u.x, y: u.y, r: u.r, t: 0 }); }
    }
    for (let i = this.pops.length - 1; i >= 0; i--) { this.pops[i].t += live; if (this.pops[i].t > 0.18) this.pops.splice(i, 1); }
    // stuck bubbles wear off when you stop (or it got away)
    if (this.phase === 'idle' && this.stuck.length) {
      if (!this.blowing) this.soap = Math.max(0, this.soap - BUBBLE.soapDecay * live);
      const keep = Math.ceil(this.soap / BUBBLE.soapPerBubble);
      while (this.stuck.length > Math.min(keep, BUBBLE.maxStuck)) {
        const s = this.stuck.shift()!;
        const c = this.soapTarget ? this.centreOf(this.soapTarget) : null;
        if (c) this.pops.push({ x: c.x + s.ox, y: c.y + s.oy, r: s.r, t: 0 });
      }
    }
    if (this.phase === 'float') {
      this.floatT += live;
      const top = b.ceiling - BUBBLE.floatTop - this.big * 0.4;
      this.floatTop = top;
      const p = floatPoint(this.floatT, this.floatStart, top);
      try { this.handle?.move(this.at.set(p.x, p.y, 0)); } catch { this.handle = null; }
      if (!this.handle) { this.phase = 'idle'; this.dip.trigger(); }
      else if (this.floatT >= BUBBLE.maxFloat) this.pop(true);
    }
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const ppm = getRoomBounds().pxPerMeter;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const u of this.bubs) {
      h.toScreen(u.x, u.y, this.scr);
      drawBubble(g, this.scr.x, this.scr.y, u.r * ppm * clamp01(u.age / 0.12), 1, Math.sin(u.age * 9 + u.ph) * 0.05);
    }
    const c = this.soapTarget ? this.centreOf(this.soapTarget) : null;
    if (c) {
      for (const s of this.stuck) {
        h.toScreen(c.x + s.ox, c.y + s.oy, this.scr);
        drawBubble(g, this.scr.x, this.scr.y, s.r * ppm, 0.95, Math.sin(h.time * 6 + s.ph) * 0.06);
      }
      if (this.phase === 'float') {
        h.toScreen(c.x, c.y, this.scr);
        const w = this.wob * Math.sin(h.time * 18) + Math.sin(h.time * 3.1) * 0.03;
        drawBubble(g, this.scr.x, this.scr.y, this.big * ppm, 1, w);
      }
    }
    for (const p of this.pops) {
      h.toScreen(p.x, p.y, this.scr);
      const k = clamp01(p.t / 0.18), r = p.r * ppm * (1 + 0.5 * k);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = 1 - k;
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(1, 2.5 * (1 - k));
      g.setLineDash([Math.max(2, r * 0.35), Math.max(2, r * 0.3)]);
      g.beginPath(); g.arc(this.scr.x, this.scr.y, r, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    if (h.appear > 0.01 || this.blowing) this.drawWandCursor(g, dpr);
  }

  /** The fist holding the wand by its stick, the hoop out at the hoop spot (film thin while re-dipping). */
  private drawWandCursor(g: CanvasRenderingContext2D, dpr: number) {
    const h = this.h;
    const unit = h.unitCss() * Math.max(this.blowing ? 1 : 0, h.appear);
    if (unit < 1) return;
    h.toScreen(h.ptr.x, h.ptr.y, this.scr);
    const fx = this.scr.x, fy = this.scr.y;
    const hp = new THREE.Vector2();
    h.toScreen(this.hoop.x, this.hoop.y, hp);
    const ang = Math.atan2(hp.y - fy, hp.x - fx);
    const len = Math.hypot(hp.x - fx, hp.y - fy);
    const pu = Math.max(8, len / 1.1);
    const film = 1 - this.dip.fraction;
    const sprite = this.cache.get(`w${film > 0.5 ? 1 : 0}`, pu * dpr, WAND_BOX, (gg, u) => drawWand(gg, u, film > 0.5 ? 1 : 0.15));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(hp.x, hp.y);
    g.rotate(ang + Math.PI);
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    h.drawFist(g, fx, fy, ang, 1, 0.8 * Math.min(1, unit / Math.max(1, h.unitCss())));
  }
}

export const bubbleTool: ToolDef = {
  info: {
    id: 'bubble',
    group: 'mess',
    name: 'Bubble Wand',
    blurb: 'Blow bubbles until it floats off in one. Then pop it.',
    howTo: {
      mouse: 'Hold to blow bubbles at it · enough and it floats off in a big one · click to pop it · soapy = wet',
      touch: 'Hold to blow bubbles at it · enough and it floats off in a big one · tap to pop it · soapy = wet',
    },
  },
  create: (host) => new BubbleTool(host),
  drawIcon(g, size) {
    iconFit(g, size, { x0: -0.55, y0: -0.75, x1: 1.45, y1: 0.75 }, 0, (gg, u) => {
      gg.save();
      gg.translate(0.45, 0.15);
      gg.rotate(-Math.PI / 4);
      gg.translate(-0.45, 0);
      drawWand(gg, u, 1);
      gg.restore();
      // two bubbles floating off the hoop (drawn in unit space: scale the px-based bubble down)
      for (const [x, y, r] of [[-0.25, -0.55, 0.17], [0.25, -0.62, 0.11]] as const) {
        gg.save();
        gg.translate(x, y);
        gg.scale(1 / u, 1 / u);
        drawBubble(gg, 0, 0, r * u, 1);
        gg.restore();
      }
    });
  },
};
