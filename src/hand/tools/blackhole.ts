/**
 * The Pocket Black Hole: tap anywhere and a tiny black hole tears open there (tap on the creature and it
 * opens just above it). The room's light bends into it: the edges darken, streaks and loose pixel bits
 * spiral in, and the creature is dragged in along a tightening spiral, stretched round the event horizon.
 * Then the hole can't take any more and spits it out (PTOOIE!) at full speed across the room into the far
 * wall, collapsing with a shock ring. One hole at a time, and a cooldown (BLACKHOLE_TIMING) after each;
 * the cursor and the belt icon show a sweep until it's ready. A press-and-hold on the creature still
 * grabs it (which tears it out of the pull: the hole fizzles).
 */
import * as THREE from 'three';
import type { Entity, GrabHandle } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { OUTLINE, SpriteCache, clamp01, iconFit, type Box } from './art';
import { Cooldown } from './cooldown';
import { BLACKHOLE_TIMING, blackholeImpact } from './impact-tuning';
import type { ToolController, ToolDef, ToolHost } from './types';

/** Tuning (metres, seconds). */
export const BLACKHOLE = {
  /** Event horizon radius (m). */
  radius: 0.25,
  /** It tears open, then pulls, then (after the spit) collapses. */
  open: 0.2,
  pull: 0.9,
  collapse: 0.3,
  /** Turns of the spiral the creature is dragged along, and how close to the middle it ends (m). */
  turns: 1.25,
  coreR: 0.08,
  /** The swirl starts inside this radius (m); further out it is pulled straight in. */
  swirlR: 0.6,
  /** The spit: speed (m/s) and how much it tilts up (share of the horizontal), and the blow's strength. */
  spitSpeed: 13.5,
  spitLift: 0.42,
  strength: 0.84,
  /** Where the hole may open: this far in from the walls and below the ceiling, and at least this high above
   *  the floor, so the swirl with the creature round it never scrapes the room (narrow rooms: the middle). */
  margin: 1.05,
  topMargin: 1.15,
  minAbove: 1.15,
  /** A tap this close to the creature's middle (m) opens the hole above it, not inside it. */
  nearCreature: 0.75,
  above: 1.0,
};

type Pt = { x: number; y: number };
type Bounds = { left: number; right: number; floor: number; ceiling: number };

/** Where the hole opens for a tap at `tap` (with the creature's middle at `c`, or null), inside the room. */
export function holeSpot(tap: Pt, c: Pt | null, b: Bounds, B = BLACKHOLE): Pt {
  let x = tap.x, y = tap.y;
  if (c && Math.hypot(tap.x - c.x, tap.y - c.y) < B.nearCreature) { x = c.x; y = c.y + B.above; }
  const x0 = b.left + B.margin, x1 = b.right - B.margin;
  const y0 = b.floor + B.minAbove, y1 = Math.max(y0, b.ceiling - B.topMargin);
  return { x: x0 < x1 ? Math.min(x1, Math.max(x0, x)) : (b.left + b.right) / 2, y: Math.min(y1, Math.max(y0, y)) };
}

/**
 * The point on the pull spiral at k (0 = where the creature started .. 1 = the core). The radius closes in
 * fast at first; the swirl only starts inside `swirlR` and winds faster the closer it gets (like water down a
 * drain), so a creature pulled from across the room comes in nearly straight and is never swung round the
 * room on a long arm into the walls. Counter-clockwise.
 */
export function spiralPoint(k: number, hole: Pt, start: Pt, B = BLACKHOLE): Pt {
  const t = clamp01(k);
  const r0 = Math.hypot(start.x - hole.x, start.y - hole.y);
  const a0 = Math.atan2(start.y - hole.y, start.x - hole.x);
  const r = Math.max(B.coreR, B.coreR + (r0 - B.coreR) * Math.pow(1 - t, 1.6));
  const rs = Math.max(B.coreR + 1e-3, Math.min(r0, B.swirlR));
  const w = Math.pow(clamp01((rs - r) / (rs - B.coreR)), 1.3);
  const a = a0 + B.turns * Math.PI * 2 * w;
  return { x: hole.x + Math.cos(a) * r, y: hole.y + Math.sin(a) * r };
}

/** Which way it's spat out: toward the farther wall, tilted up a little (unit vector). */
export function spitDir(holeX: number, b: Bounds, B = BLACKHOLE): Pt {
  const sx = holeX < (b.left + b.right) / 2 ? 1 : -1;
  const l = Math.hypot(1, B.spitLift);
  return { x: sx / l, y: B.spitLift / l };
}

type Phase = 'open' | 'pull' | 'collapse';

interface Hole {
  phase: Phase;
  t: number;
  x: number;
  y: number;
  target: Entity | null;
  handle: GrabHandle | null;
  start: Pt;
  /** It spat something out (the collapse gets a big shock ring), or fizzled. */
  spat: boolean;
  spin: number;
}

/** A pixel bit spiralling in (screen space around the hole; r in units of the hole's radius). */
interface Bit { a: number; r: number; v: number; size: number; col: string; rot: number }

const C = {
  horizon: '#0b0614',
  diskHot: '#fff1c2',
  diskA: '#ffb347',
  diskB: '#ff5f7e',
  diskC: '#a94cff',
  rim: '#ffffff',
  bits: ['#ffffff', '#c9d3ea', '#8fa4d6', '#ffd23f', '#ff7aa8', '#7fd0ff'],
};

/**
 * The hole in its own units (1 = event horizon radius), centred on the origin: the back of the tilted
 * accretion disk, the black disk with its photon ring, then the front of the disk over it.
 */
export function drawHole(g: CanvasRenderingContext2D, unitPx: number, spin = 0, glow = 1) {
  const ow = Math.max(1.6 / unitPx, 0.07);
  const tilt = -0.28;
  const rx = 2.05, ry = 0.62;
  const ring = (from: number, to: number, w: number, style: string | CanvasGradient) => {
    g.beginPath();
    g.ellipse(0, 0, rx, ry, tilt, from, to);
    g.lineWidth = w; g.strokeStyle = style; g.stroke();
  };
  const grad = () => {
    const gr = g.createLinearGradient(-rx, 0, rx, 0);
    gr.addColorStop(0, C.diskC); gr.addColorStop(0.3, C.diskB); gr.addColorStop(0.5, C.diskHot);
    gr.addColorStop(0.7, C.diskA); gr.addColorStop(1, C.diskB);
    return gr;
  };
  g.lineCap = 'round';
  // back half of the disk (behind the hole)
  ring(Math.PI, Math.PI * 2, 0.5 + ow * 2, OUTLINE);
  ring(Math.PI, Math.PI * 2, 0.5, grad());
  // the swirl in the disk: dashes running round
  g.save();
  g.setLineDash([0.35, 0.3]);
  g.lineDashOffset = -spin * 2;
  ring(Math.PI, Math.PI * 2, 0.12, 'rgba(255,255,255,0.75)');
  g.restore();
  // photon ring glow + the event horizon
  g.beginPath(); g.arc(0, 0, 1.22, 0, Math.PI * 2);
  g.fillStyle = `rgba(255,190,120,${(0.35 * glow).toFixed(3)})`; g.fill();
  g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fillStyle = C.horizon; g.fill();
  g.lineWidth = ow * 2; g.strokeStyle = OUTLINE; g.stroke();
  g.beginPath(); g.arc(0, 0, 1.06, -Math.PI * 0.95, -Math.PI * 0.05);
  g.lineWidth = 0.09; g.strokeStyle = C.rim; g.stroke();
  // front half of the disk (over the hole)
  ring(0, Math.PI, 0.5 + ow * 2, OUTLINE);
  ring(0, Math.PI, 0.5, grad());
  g.save();
  g.setLineDash([0.35, 0.3]);
  g.lineDashOffset = -spin * 2;
  ring(0, Math.PI, 0.12, 'rgba(255,255,255,0.8)');
  g.restore();
  // a glint on the front of the disk
  g.beginPath(); g.ellipse(0.55, 0.5, 0.32, 0.07, tilt, 0, Math.PI * 2);
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.fill();
}

const ART_BOX: Box = { x0: -2.4, y0: -1.35, x1: 2.4, y1: 1.35 };
const holeCache = new SpriteCache(4);

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const easeOutBack = (k: number) => { const c = 1.9; const t = k - 1; return 1 + (c + 1) * t * t * t + c * t * t; };

export class BlackHoleTool implements ToolController {
  readonly id = 'blackhole' as const;
  readonly holdUse = false;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cool = new Cooldown(BLACKHOLE_TIMING.cooldown);
  private hole: Hole | null = null;
  private readonly bits: Bit[] = [];
  private readonly cursor = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly anchorV = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readyPing = 0;
  private spin = 0;
  private lastTapKind: 'mouse' | 'touch' = 'mouse';

  constructor(host: ToolHost) { this.h = host; }

  effectRect(out: { l: number; t: number; r: number; b: number }): boolean {
    const o = this.hole;
    if (!o) return false;
    const ppm = getRoomBounds().pxPerMeter;
    this.h.toScreen(o.x, o.y, this.scr);
    const R = BLACKHOLE.radius * ppm * 1.2;
    out.l = this.scr.x - R * 2.3; out.r = this.scr.x + R * 2.3;
    out.t = this.scr.y - R * 1.4; out.b = this.scr.y + R * 1.4;
    return true;
  }

  get busy() { return !!this.hole && this.hole.phase !== 'collapse'; }
  get effects() { return !!this.hole; }
  get anchor() { return this.hole ? this.anchorV.set(this.hole.x, this.hole.y, 0) : this.cursor; }
  get cooldown() { return this.cool.fraction; }

  equip() { this.cursor.copy(this.h.ptr); }
  /** Switching away mid-pull: let go of it gently and close the hole. */
  reset() {
    const o = this.hole;
    if (!o) return;
    const handle = o.handle;
    o.handle = null;
    try { handle?.release(new THREE.Vector3()); } catch { /* gone */ }
    this.hole = null;
    this.bits.length = 0;
  }
  /** The player grabbed it out of the pull: their grab owns it now (don't release theirs); the hole fizzles. */
  grabStart() {
    const o = this.hole;
    if (!o || !o.handle) return;
    o.handle = null;
    this.toCollapse(o, false);
  }
  grabEnd() { /* */ }
  useStart() { /* */ }
  useEnd() { /* */ }
  swipeHit(): boolean { return false; }

  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  /** The hittable creature nearest the tap (the hole pulls from anywhere in the room). */
  private nearest(x: number, y: number): Entity | null {
    let best: Entity | null = null, bd = Infinity;
    for (const e of this.h.entities) {
      if (!e.receiveHit || !e.pick) continue;
      const c = this.centreOf(e);
      if (!c) continue;
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  tap(point: THREE.Vector3, entity: Entity | null) {
    if (this.hole) return;
    if (!this.cool.trigger()) return;
    this.lastTapKind = this.h.kind;
    const b = getRoomBounds();
    const target = entity ?? this.nearest(point.x, point.y);
    const c = target ? this.centreOf(target) : null;
    const spot = holeSpot(point, c, b);
    this.hole = {
      phase: 'open', t: 0, x: spot.x, y: spot.y, target, handle: null,
      start: c ? { x: c.x, y: c.y } : { x: spot.x, y: spot.y }, spat: false, spin: 0,
    };
    this.bits.length = 0;
    for (let i = 0; i < 26; i++) {
      this.bits.push({
        a: Math.random() * Math.PI * 2, r: 3 + Math.random() * 9, v: 0.6 + Math.random() * 0.9,
        size: 3 + Math.random() * 4, col: C.bits[i % C.bits.length], rot: Math.random() * 6,
      });
    }
    // 'swing' opens it (speed = how long it pulls, for the sound)
    this.h.emit('swing', this.at.set(spot.x, spot.y, 0), BLACKHOLE.open + BLACKHOLE.pull);
    this.h.shake(0.25);
  }

  /** Take hold of the creature at its middle (the same soft grab the hand uses). */
  private seize(o: Hole) {
    const e = o.target;
    const c = e ? this.centreOf(e) : null;
    if (!e || !e.pick || !c) return;
    const cand = e.pick(new THREE.Ray(new THREE.Vector3(c.x, c.y, 50), new THREE.Vector3(0, 0, -1)));
    let handle: GrabHandle | null = null;
    try { handle = cand ? cand.begin() : null; } catch { handle = null; }
    o.handle = handle;
    o.start = { x: c.x, y: c.y };
  }

  /** Spit it out across the room: let go at full speed, then the blow (so the wall smash counts as the hole's). */
  private spit(o: Hole) {
    const h = this.h, e = o.target;
    const handle = o.handle;
    o.handle = null;
    if (!e || !handle) { this.toCollapse(o, false); return; }
    const b = getRoomBounds();
    const d = spitDir(o.x, b);
    const dir = new THREE.Vector3(d.x, d.y, 0);
    // the whole body leaves at the spit's velocity (with a tumble); without launch() a fast release does it
    const launch = (e as { launch?: (vx: number, vy: number, spin?: number, opts?: { shot?: boolean }) => void }).launch;
    try {
      if (launch) { handle.release(new THREE.Vector3()); launch.call(e, dir.x * BLACKHOLE.spitSpeed, dir.y * BLACKHOLE.spitSpeed, -d.x * 9, { shot: false }); }
      else handle.release(dir.clone().multiplyScalar(BLACKHOLE.spitSpeed));
    } catch { /* gone */ }
    const c = this.centreOf(e);
    const at = c ? new THREE.Vector3(c.x, c.y, 0) : new THREE.Vector3(o.x, o.y, 0);
    h.hit(e, { kind: 'punch', point: at, direction: dir, speed: BLACKHOLE.spitSpeed, strength: BLACKHOLE.strength }, {
      shake: 1.3, hitStop: 1.2, burst: 'impact', burstAhead: 0.05, impact: (r) => blackholeImpact(r.ko),
    });
    h.emit('punch', at, BLACKHOLE.spitSpeed);
    h.burst('sparkle', this.at.set(o.x, o.y, 0));
    this.toCollapse(o, true);
  }

  private toCollapse(o: Hole, spat: boolean) {
    o.phase = 'collapse';
    o.t = 0;
    o.spat = spat;
    if (!spat) this.h.emit('whiff', this.at.set(o.x, o.y, 0), 0);
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    const live = frozen ? 0 : dt;
    if (this.cool.tick(live)) this.readyPing = 1;
    if (this.readyPing > 0) this.readyPing = Math.max(0, this.readyPing - dt * 3.5);
    this.cursor.lerp(h.ptr, damp(40, dt));
    this.spin += dt * 2.2;
    const o = this.hole;
    if (!o || live <= 0) return;
    o.t += live;
    o.spin += live * (o.phase === 'pull' ? 4 + 6 * clamp01(o.t / BLACKHOLE.pull) : 3);
    // the bits spiral in faster the deeper the pull
    const pullK = o.phase === 'pull' ? clamp01(o.t / BLACKHOLE.pull) : o.phase === 'open' ? 0 : 1;
    for (const bit of this.bits) {
      bit.a += live * bit.v * (2 + 5 * pullK) / Math.max(0.6, bit.r * 0.25);
      bit.r -= live * bit.v * (2.5 + 9 * pullK);
      bit.rot += live * 6;
      if (bit.r < 1 && o.phase !== 'collapse') { bit.r = 7 + Math.random() * 6; bit.a = Math.random() * Math.PI * 2; }
    }
    if (o.phase === 'open') {
      if (o.t >= BLACKHOLE.open) {
        o.phase = 'pull';
        o.t = 0;
        this.seize(o);
      }
    } else if (o.phase === 'pull') {
      const k = clamp01(o.t / BLACKHOLE.pull);
      if (o.handle) {
        const p = spiralPoint(k, o, o.start);
        try { o.handle.move(this.at.set(p.x, p.y, 0)); } catch { o.handle = null; }
      }
      if (k >= 1) this.spit(o);
    } else if (o.t >= BLACKHOLE.collapse) {
      this.hole = null;
      this.bits.length = 0;
    }
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const o = this.hole;
    if (o) this.drawHoleFx(g, o, dpr);
    // on touch the cursor's little hole hides once a hole is open (it would read as a second one)
    const hideCursor = !!o && this.lastTapKind === 'touch';
    if (h.appear > 0.01 && !hideCursor) this.drawCursor(g, dpr);
  }

  /** How open the hole is (0..1+, with an overshoot as it tears open). */
  private openness(o: Hole): number {
    if (o.phase === 'open') return easeOutBack(clamp01(o.t / BLACKHOLE.open));
    if (o.phase === 'pull') return 1 + 0.18 * clamp01(o.t / BLACKHOLE.pull) + 0.05 * Math.sin(o.t * 26);
    const k = clamp01(o.t / BLACKHOLE.collapse);
    return 1.18 * (1 - k) * (1 - k);
  }

  private drawHoleFx(g: CanvasRenderingContext2D, o: Hole, dpr: number) {
    const h = this.h;
    const ppm = getRoomBounds().pxPerMeter;
    h.toScreen(o.x, o.y, this.scr);
    const x = this.scr.x, y = this.scr.y;
    const s = this.openness(o);
    const R = BLACKHOLE.radius * ppm * s;
    const W = g.canvas.width / dpr, H = g.canvas.height / dpr;
    // how strongly the room is being pulled (the darkening and the streaks)
    const pull = o.phase === 'open' ? clamp01(o.t / BLACKHOLE.open) : o.phase === 'pull' ? 1 : 1 - clamp01(o.t / BLACKHOLE.collapse);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 1) the room's light bends into it: everything darkens toward the edges, a clear halo round the hole
    if (pull > 0.01) {
      const far = Math.hypot(Math.max(x, W - x), Math.max(y, H - y));
      const vg = g.createRadialGradient(x, y, Math.max(1, R * 1.6), x, y, far);
      vg.addColorStop(0, 'rgba(24,10,48,0)');
      vg.addColorStop(0.35, `rgba(24,10,48,${(0.18 * pull).toFixed(3)})`);
      vg.addColorStop(1, `rgba(24,10,48,${(0.5 * pull).toFixed(3)})`);
      g.fillStyle = vg;
      g.fillRect(0, 0, W, H);
      // 2) streaks spiralling in from the whole room
      const maxR = far;
      g.lineCap = 'round';
      const N = 18;
      for (let i = 0; i < N; i++) {
        const p = (o.t * (o.phase === 'pull' ? 0.9 : 0.5) + i / N) % 1;
        const r1 = R * 1.3 + (maxR - R * 1.3) * Math.pow(1 - p, 1.4);
        const a1 = (i / N) * Math.PI * 2 + p * 2.4 + o.spin * 0.25;
        g.beginPath();
        for (let j = 0; j <= 5; j++) {
          const q = j / 5;
          const rr = r1 * (1 + 0.28 * q), aa = a1 - 0.22 * q;
          const px = x + Math.cos(aa) * rr, py = y + Math.sin(aa) * rr;
          if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.strokeStyle = `rgba(255,255,255,${(pull * (0.2 + 0.5 * p)).toFixed(3)})`;
        g.lineWidth = 1.5 + 2 * p;
        g.stroke();
      }
      // 3) loose pixel bits torn off the room, shrinking as they fall in
      for (const bit of this.bits) {
        if (bit.r < 0.9) continue;
        const rr = R * bit.r, sz = bit.size * Math.min(1, bit.r / 3) * pull;
        if (sz < 0.6) continue;
        g.save();
        g.translate(x + Math.cos(bit.a) * rr, y + Math.sin(bit.a) * rr);
        g.rotate(bit.rot);
        g.fillStyle = OUTLINE;
        g.fillRect(-sz / 2 - 1, -sz / 2 - 1, sz + 2, sz + 2);
        g.fillStyle = bit.col;
        g.fillRect(-sz / 2, -sz / 2, sz, sz);
        g.restore();
      }
      // 4) a lensing ring wobbling round it
      g.save();
      g.setLineDash([R * 0.5, R * 0.35]);
      g.lineDashOffset = -o.spin * R * 0.3;
      g.beginPath(); g.arc(x, y, R * 2.4 + Math.sin(o.t * 9) * R * 0.08, 0, Math.PI * 2);
      g.strokeStyle = `rgba(255,255,255,${(0.35 * pull).toFixed(3)})`;
      g.lineWidth = 2;
      g.stroke();
      g.restore();
    }
    // 5) the hole itself
    if (R > 1) {
      const sprite = holeCache.get('h', BLACKHOLE.radius * ppm * 1.2 * dpr, ART_BOX, (gg, u) => drawHole(gg, u, 0));
      // the disk spins: redraw the swirl live over the cached art
      const k = s / 1.2;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.translate(x, y);
      g.scale(k, k);
      g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.save();
      g.translate(x, y);
      g.scale(R, R);
      g.setLineDash([0.3, 0.45]);
      g.lineDashOffset = -o.spin;
      g.beginPath(); g.ellipse(0, 0, 2.05, 0.62, -0.28, 0, Math.PI);
      g.lineWidth = 0.16; g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineCap = 'round'; g.stroke();
      g.restore();
    }
    // 6) the collapse: a shock ring
    if (o.phase === 'collapse') {
      const k = clamp01(o.t / BLACKHOLE.collapse);
      const rr = BLACKHOLE.radius * ppm * (1.2 + (o.spat ? 5 : 2) * k);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2);
      g.lineWidth = (o.spat ? 9 : 5) * (1 - k) + 1;
      g.strokeStyle = OUTLINE; g.globalAlpha = 1 - k; g.stroke();
      g.lineWidth = (o.spat ? 5 : 3) * (1 - k) + 0.5;
      g.strokeStyle = '#ffd8a8'; g.stroke();
      g.globalAlpha = 1;
    }
  }

  /** The cursor: a little black hole with its disk (dimmed, with a sweep, while it cools down). */
  private drawCursor(g: CanvasRenderingContext2D, dpr: number) {
    const h = this.h;
    const unit = h.unitCss() * h.appear;
    h.toScreen(this.cursor.x, this.cursor.y, this.scr);
    const x = this.scr.x, y = this.scr.y;
    const cooling = this.cool.fraction > 0;
    const r = unit * 0.2;
    const sprite = holeCache.get('c', r * dpr, ART_BOX, (gg, u) => drawHole(gg, u, 0));
    const bob = Math.sin(h.time * 4) * unit * 0.03;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = cooling ? 0.5 : 1;
    g.translate(x, y - unit * 0.32 + bob);
    g.rotate(Math.sin(h.time * 1.7) * 0.12);
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.globalAlpha = 1;
    // a small crosshair dot where it will open
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.beginPath(); g.arc(x, y, Math.max(3, unit * 0.06), 0, Math.PI * 2);
    g.fillStyle = cooling ? 'rgba(255,255,255,0.5)' : '#ffffff'; g.fill();
    g.lineWidth = 2; g.strokeStyle = OUTLINE; g.stroke();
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

export const blackholeTool: ToolDef = {
  info: {
    id: 'blackhole',
    group: 'over',
    name: 'Pocket Black Hole',
    blurb: 'Open a tiny black hole. It swallows it, then spits it out across the room.',
    howTo: {
      mouse: 'Click anywhere to open a black hole · it sucks it in and spits it into the far wall · hold to grab',
      touch: 'Tap anywhere to open a black hole · it sucks it in and spits it into the far wall · hold to grab',
    },
  },
  create: (host) => new BlackHoleTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ART_BOX, 0, (gg, u) => {
      drawHole(gg, u, 0);
      // a sparkle and a pixel bit falling in
      gg.fillStyle = OUTLINE;
      gg.fillRect(-2.0, -1.25, 0.5, 0.5);
      gg.fillStyle = '#ffd23f';
      gg.fillRect(-1.92, -1.17, 0.34, 0.34);
      gg.beginPath();
      gg.moveTo(1.7, -1.3); gg.lineTo(1.8, -1.0); gg.lineTo(2.1, -0.9); gg.lineTo(1.8, -0.8);
      gg.lineTo(1.7, -0.5); gg.lineTo(1.6, -0.8); gg.lineTo(1.3, -0.9); gg.lineTo(1.6, -1.0); gg.closePath();
      gg.fillStyle = '#ffffff'; gg.fill();
      gg.lineWidth = 0.08; gg.strokeStyle = OUTLINE; gg.stroke();
    });
  },
};

