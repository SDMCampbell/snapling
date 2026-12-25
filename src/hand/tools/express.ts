/**
 * The Doodle Express: press and drag to draw a line through the room; it becomes a railway track as you
 * draw. Let go and a tunnel pops open at each end, a little express train bursts out of the first one and
 * thunders along the track you drew (round your loops, up your hills) into the second. If the track runs
 * through the creature the train hits it (CHOO-CHOO!!), carries it off on its cowcatcher to the end of the
 * line and hurls it on from there. One train at a time: the cursor and the belt icon show a sweep until
 * the line is clear. A stroke too short to be a railway only gets a sad little toot.
 */
import * as THREE from 'three';
import type { Entity, GrabHandle, ToolId } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { pickAtPoint } from '../pick';
import {
  OUTLINE, SpriteCache, clamp01, crease, ellipse, hex, iconFit, inkCapsule, inkFill, linear, outlineW, rrect, shine, type Box,
} from './art';
import { expressImpact } from './impact-tuning';
import type { ToolController, ToolDef, ToolHost } from './types';

/** Tuning (metres, seconds). */
export const EXPRESS = {
  /** A stroke shorter than this is no railway (a toot); the track stops growing at `maxLen`. */
  minLen: 0.6,
  maxLen: 7,
  /** A new point is taken every `sample` m of finger travel; the laid track is resampled every `step` m. */
  sample: 0.05,
  step: 0.05,
  /** Keep the track this far inside the walls, floor and ceiling. */
  margin: 0.12,
  /** The tunnels open for this long before the train comes; it's gone this long before the next can be drawn. */
  open: 0.22,
  after: 0.4,
  /** Train speed: out of the tunnel at `speed`, gaining `accel` m/s each second up to `maxSpeed`. */
  speed: 5,
  accel: 5,
  maxSpeed: 7.5,
  /** One art unit (m): the engine is about 2.4 units long and 1.5 tall. */
  unit: 0.3,
  /** Carriages behind the engine. */
  cars: 2,
  /** Half the track gauge (m), and a sleeper every this many resampled points. */
  gauge: 0.07,
  sleeperEvery: 2,
  /** Tunnel mouth radius (m). */
  portal: 0.27,
  /** The blow, where the cowcatcher holds it (ahead of the nose, above the rail), and the throw at the end of the line. */
  strength: 0.9,
  carryAhead: 0.34,
  carryUp: 0.22,
  throwSpeed: 11,
  throwLift: 2.2,
};

export interface Pt { x: number; y: number }
/** A laid track: points every EXPRESS.step m, the distance along it at each point, and its length. */
export interface Track { pts: Pt[]; cum: number[]; total: number }

/** Length of a polyline. */
export function pathLength(pts: readonly Pt[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
}

/** Round the corners of a doodle (Chaikin's corner cutting), keeping both ends. */
export function smoothPath(pts: readonly Pt[], passes = 2): Pt[] {
  let p: Pt[] = pts.map((q) => ({ x: q.x, y: q.y }));
  for (let k = 0; k < passes && p.length >= 3; k++) {
    const out: Pt[] = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}

/** Lay a track along a polyline: points every `step` m (the last one exactly at the end). */
export function layTrack(pts: readonly Pt[], step = EXPRESS.step): Track {
  const out: Pt[] = [];
  const cum: number[] = [];
  if (pts.length === 0) return { pts: out, cum, total: 0 };
  out.push({ x: pts[0].x, y: pts[0].y }); cum.push(0);
  let need = step, run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (seg < 1e-9) continue;
    let at = 0;
    while (seg - at >= need) {
      at += need;
      run += need;
      need = step;
      out.push({ x: a.x + (b.x - a.x) * (at / seg), y: a.y + (b.y - a.y) * (at / seg) });
      cum.push(run);
    }
    need -= seg - at;
    run += seg - at;
  }
  const last = pts[pts.length - 1], tail = out[out.length - 1];
  const rest = Math.hypot(last.x - tail.x, last.y - tail.y);
  if (rest > 1e-6) { out.push({ x: last.x, y: last.y }); cum.push(cum[cum.length - 1] + rest); }
  return { pts: out, cum, total: cum[cum.length - 1] };
}

/** The point `s` m along a track and the direction of travel there (unit). Clamped to the track's ends. */
export function trackAt(tr: Track, s: number, out: { x: number; y: number; tx: number; ty: number } = { x: 0, y: 0, tx: 1, ty: 0 }) {
  const n = tr.pts.length;
  if (n === 0) { out.x = out.y = 0; out.tx = 1; out.ty = 0; return out; }
  if (n === 1) { out.x = tr.pts[0].x; out.y = tr.pts[0].y; out.tx = 1; out.ty = 0; return out; }
  const d = Math.max(0, Math.min(tr.total, s));
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr.cum[mid] <= d) lo = mid; else hi = mid;
  }
  const a = tr.pts[lo], b = tr.pts[hi];
  const seg = tr.cum[hi] - tr.cum[lo] || 1e-9;
  const k = (d - tr.cum[lo]) / seg;
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k;
  // direction: across the neighbouring points, so it turns smoothly through the joints
  const p0 = tr.pts[Math.max(0, lo - 1)], p1 = tr.pts[Math.min(n - 1, hi + 1)];
  const l = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1e-9;
  out.tx = (p1.x - p0.x) / l; out.ty = (p1.y - p0.y) / l;
  return out;
}

const C = {
  boiler: 0x3ec9b6, boilerLight: 0x9cf0e0, boilerShade: 0x1f8f86,
  cab: 0xff5a4e, cabLight: 0xff9a8c, cabShade: 0xc2334a,
  dark: 0x3d3357, darker: 0x2a2140, roof: 0x4b3f78,
  brass: 0xffd23f, brassShade: 0xe29a1c,
  glass: 0xfff3b0, glassBlue: 0xd9f4ff,
  wheel: 0x4b3f78, hub: 0xffd23f,
  rail: '#8d95ab', railShade: '#5d6478', sleeper: '#a8703f',
  stone: 0xb9b3c9, stoneShade: 0x8a83a3,
  carA: 0xffc94d, carAShade: 0xe29a1c, carB: 0xff8fb3, carBShade: 0xd9567f,
  pencil: 0xffd23f, pencilShade: 0xe29a1c, eraser: 0xff8fb3, wood: 0xf3cb92, lead: 0x3d3357,
};

const wheel = (g: CanvasRenderingContext2D, x: number, r: number, ow: number) => {
  ellipse(g, x, -r, r, r);
  inkFill(g, hex(C.wheel), ow);
  ellipse(g, x, -r, r * 0.42, r * 0.42);
  g.fillStyle = hex(C.hub); g.fill();
};

/** The engine in its own units (see EXPRESS.unit): origin on the rail under its middle, front toward +x, y down. */
const LOCO_BOX: Box = { x0: -1.18, y0: -1.62, x1: 1.52, y1: 0.08 };
export function drawLoco(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx) * 1.1;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // the cowcatcher: a striped wedge out front
  g.beginPath();
  g.moveTo(0.93, -0.44); g.lineTo(1.44, -0.03); g.lineTo(0.93, -0.03); g.closePath();
  inkFill(g, linear(g, 0.93, -0.44, 1.3, 0, [[0, C.brass], [1, C.brassShade]]), ow);
  crease(g, C.darker, 0.045, 0.9, () => { g.moveTo(1.06, -0.33); g.lineTo(1.06, -0.03); g.moveTo(1.2, -0.22); g.lineTo(1.2, -0.03); });
  // chimney, behind the boiler's top
  g.beginPath();
  g.moveTo(0.5, -0.9); g.lineTo(0.52, -1.36); g.lineTo(0.4, -1.52); g.lineTo(0.86, -1.52); g.lineTo(0.74, -1.36); g.lineTo(0.76, -0.9); g.closePath();
  inkFill(g, linear(g, 0.4, 0, 0.86, 0, [[0, C.roof], [1, C.darker]]), ow);
  crease(g, C.brass, 0.06, 1, () => { g.moveTo(0.53, -1.3); g.lineTo(0.73, -1.3); });
  // the cab
  rrect(g, -0.98, -1.3, -0.12, -0.38, 0.06);
  inkFill(g, linear(g, -0.98, -1.3, -0.12, -0.38, [[0, C.cabLight], [0.4, C.cab], [1, C.cabShade]]), ow);
  rrect(g, -0.8, -1.14, -0.34, -0.76, 0.06);
  inkFill(g, linear(g, -0.8, -1.14, -0.34, -0.76, [[0, 0xffffff], [1, C.glass]]), ow * 0.8);
  // the boiler, with brass bands
  rrect(g, -0.16, -0.98, 0.96, -0.38, 0.28);
  inkFill(g, linear(g, 0, -0.98, 0, -0.38, [[0, C.boilerLight], [0.35, C.boiler], [1, C.boilerShade]]), ow);
  crease(g, C.brass, 0.055, 1, () => { g.moveTo(0.16, -0.95); g.lineTo(0.16, -0.41); g.moveTo(0.46, -0.96); g.lineTo(0.46, -0.4); });
  shine(g, 0.05, 0.8, () => { g.moveTo(0.02, -0.86); g.lineTo(0.78, -0.86); });
  // steam dome and the lamp
  g.beginPath(); g.arc(-0.02, -0.98, 0.14, Math.PI, 0); g.closePath();
  inkFill(g, hex(C.brass), ow * 0.9);
  ellipse(g, 0.98, -0.78, 0.1, 0.1);
  inkFill(g, hex(C.glass), ow * 0.9);
  // the roof over the cab
  rrect(g, -1.1, -1.46, -0.02, -1.28, 0.07);
  inkFill(g, linear(g, 0, -1.46, 0, -1.28, [[0, C.roof], [1, C.darker]]), ow);
  // frame, wheels, coupling rod
  rrect(g, -1.0, -0.44, 0.98, -0.26, 0.05);
  inkFill(g, hex(C.dark), ow);
  for (const x of [-0.66, -0.04, 0.58]) wheel(g, x, 0.23, ow);
  inkCapsule(g, -0.66, -0.2, 0.58, -0.2, 0.035, hex(C.brass), ow * 0.6);
}

/** A carriage in the same units: origin on the rail under its middle, the coupling toward +x. */
const CAR_BOX: Box = { x0: -1.1, y0: -1.34, x1: 1.22, y1: 0.08 };
export function drawCar(g: CanvasRenderingContext2D, unitPx: number, body: number, shade: number) {
  const ow = outlineW(unitPx) * 1.1;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // coupling
  inkCapsule(g, 0.9, -0.46, 1.14, -0.46, 0.04, hex(C.dark), ow * 0.8);
  rrect(g, -0.96, -1.12, 0.96, -0.34, 0.1);
  inkFill(g, linear(g, 0, -1.12, 0, -0.34, [[0, body], [1, shade]]), ow);
  for (const x of [-0.62, 0, 0.62]) {
    rrect(g, x - 0.2, -0.98, x + 0.2, -0.68, 0.05);
    inkFill(g, linear(g, 0, -0.98, 0, -0.68, [[0, 0xffffff], [1, C.glassBlue]]), ow * 0.7);
  }
  crease(g, 0xffffff, 0.06, 0.8, () => { g.moveTo(-0.86, -0.52); g.lineTo(0.86, -0.52); });
  rrect(g, -1.04, -1.26, 1.04, -1.08, 0.07);
  inkFill(g, linear(g, 0, -1.26, 0, -1.08, [[0, C.roof], [1, C.darker]]), ow);
  for (const x of [-0.56, 0.56]) wheel(g, x, 0.2, ow);
}

/** A tunnel mouth in units of its radius, centred on the origin: a ring of stones round the dark. */
const PORTAL_BOX: Box = { x0: -1.2, y0: -1.2, x1: 1.2, y1: 1.2 };
export function drawPortal(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = Math.max(1.6 / unitPx, 0.05);
  ellipse(g, 0, 0, 1.08, 1.08);
  inkFill(g, linear(g, -1, -1, 1, 1, [[0, C.stone], [1, C.stoneShade]]), ow);
  // mortar between the stones
  g.strokeStyle = OUTLINE; g.lineWidth = ow * 1.1; g.globalAlpha = 0.7;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.2;
    g.beginPath(); g.moveTo(Math.cos(a) * 0.76, Math.sin(a) * 0.76); g.lineTo(Math.cos(a) * 1.08, Math.sin(a) * 1.08); g.stroke();
  }
  g.globalAlpha = 1;
  ellipse(g, 0, 0, 0.76, 0.76);
  const dark = g.createRadialGradient(0, 0, 0.05, 0, 0, 0.76);
  dark.addColorStop(0, '#3d2f5c'); dark.addColorStop(1, '#120b1f');
  inkFill(g, dark, ow);
}

/** The pencil the track is doodled with: its point on the origin, the barrel running up to the right. */
const PENCIL_BOX: Box = { x0: -0.1, y0: -1.24, x1: 1.24, y1: 0.1 };
export function drawPencil(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.save();
  g.rotate(-Math.PI / 4);
  // barrel along +x from 0.3 to 1.35, the sharpened cone from the point at 0
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(0.34, -0.13); g.lineTo(0.34, 0.13); g.closePath();
  inkFill(g, hex(C.wood), ow);
  g.beginPath(); g.moveTo(0, 0); g.lineTo(0.13, -0.05); g.lineTo(0.13, 0.05); g.closePath();
  g.fillStyle = hex(C.lead); g.fill();
  rrect(g, 0.34, -0.13, 1.3, 0.13, 0.02);
  inkFill(g, linear(g, 0, -0.13, 0, 0.13, [[0, 0xffec8a], [0.5, C.pencil], [1, C.pencilShade]]), ow);
  rrect(g, 1.3, -0.14, 1.42, 0.14, 0.02);
  inkFill(g, hex(0xc9d3ea), ow);
  rrect(g, 1.42, -0.13, 1.6, 0.13, 0.07);
  inkFill(g, hex(C.eraser), ow);
  shine(g, 0.035, 0.8, () => { g.moveTo(0.42, -0.06); g.lineTo(1.2, -0.06); });
  g.restore();
}

interface Run {
  track: Track;
  t: number;
  /** How far the engine's nose has come along the track (m; past `total` it is in the far tunnel). */
  s: number;
  speed: number;
  /** Leftward lines are drawn mirrored, so the train still rides on top of the rail. */
  flip: boolean;
  hit: boolean;
  carry: { e: Entity; handle: GrabHandle | null } | null;
  smokeT: number;
  /** Closing: the train is gone, the tunnels shrink away. */
  closing: number;
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** The engine's art origin sits this far behind its nose, each carriage this far behind the one ahead (units). */
const NOSE = 1.44, LOCO_TO_CAR = 2.26, CAR_TO_CAR = 2.2, CAR_REAR = 1.06;
const TRAIN_LEN = (NOSE + LOCO_TO_CAR + CAR_TO_CAR * (EXPRESS.cars - 1) + CAR_REAR) * EXPRESS.unit;

export class ExpressTool implements ToolController {
  readonly id: ToolId = 'express';
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = true;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(8);
  private readonly cursor = new THREE.Vector3();
  private readonly anchorV = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();
  private readonly pos = { x: 0, y: 0, tx: 1, ty: 0 };
  /** The doodle in progress (raw finger points) and its length. */
  private drawing = false;
  private raw: Pt[] = [];
  private rawLen = 0;
  /** A doodle too short to be a railway fades away. */
  private fizzle: { track: Track; t: number } | null = null;
  private run: Run | null = null;
  /** Cooldown shown on the cursor / belt: seconds left and the length it started at. */
  private coolLeft = 0;
  private coolLen = 1;
  private readyPing = 0;
  private count = 0;
  private lastKind: 'mouse' | 'touch' = 'mouse';

  constructor(host: ToolHost) { this.h = host; }

  get busy() { return this.drawing || (!!this.run && this.run.closing <= 0); }
  get effects() { return !!this.run || !!this.fizzle; }
  get anchor() {
    const r = this.run;
    if (!r) return this.cursor;
    const p = trackAt(r.track, r.s, this.pos);
    return this.anchorV.set(p.x, p.y, 0);
  }
  get cooldown() { return this.coolLen > 0 ? clamp01(this.coolLeft / this.coolLen) : 0; }

  effectRect(out: { l: number; t: number; r: number; b: number }): boolean {
    const r = this.run;
    if (!r || r.closing > 0 || r.t < EXPRESS.open) return false;
    const p = trackAt(r.track, r.s - TRAIN_LEN * 0.3, this.pos);
    const ppm = getRoomBounds().pxPerMeter;
    this.h.toScreen(p.x, p.y, this.scr2);
    const R = EXPRESS.unit * ppm * 2.2;
    out.l = this.scr2.x - R; out.r = this.scr2.x + R; out.t = this.scr2.y - R; out.b = this.scr2.y + R;
    return true;
  }

  equip() { this.cursor.copy(this.h.ptr); }
  /** Switching away / pause: drop the doodle, let go of a passenger gently, take the train away. */
  reset() {
    this.drawing = false;
    this.raw = [];
    this.rawLen = 0;
    const r = this.run;
    if (r?.carry?.handle) { try { r.carry.handle.release(new THREE.Vector3()); } catch { /* gone */ } }
    this.run = null;
    this.fizzle = null;
    this.coolLeft = 0;
  }
  /** The player grabbed it off the cowcatcher: their grab owns it now. */
  grabStart() { if (this.run?.carry) this.run.carry = null; }
  grabEnd() { /* */ }
  tap() { /* holdUse: taps come as useStart + useEnd */ }
  swipeHit(): boolean { return false; }

  private clampPt(p: { x: number; y: number }): Pt {
    const b = getRoomBounds(), m = EXPRESS.margin;
    return { x: Math.min(b.right - m, Math.max(b.left + m, p.x)), y: Math.min(b.ceiling - m, Math.max(b.floor + m, p.y)) };
  }

  useStart(point: THREE.Vector3) {
    if (this.run || this.coolLeft > 0) return; // the line isn't clear yet
    this.lastKind = this.h.kind;
    this.drawing = true;
    this.fizzle = null;
    this.raw = [this.clampPt(point)];
    this.rawLen = 0;
    this.h.emit('tool-start', point, 0);
  }

  /** Follow the finger: a new point every EXPRESS.sample m, until the track is as long as it gets. */
  private extend() {
    const p = this.clampPt(this.h.ptr);
    const last = this.raw[this.raw.length - 1];
    let d = Math.hypot(p.x - last.x, p.y - last.y);
    if (d < EXPRESS.sample || this.rawLen >= EXPRESS.maxLen) return;
    const room = EXPRESS.maxLen - this.rawLen;
    if (d > room) { p.x = last.x + (p.x - last.x) * (room / d); p.y = last.y + (p.y - last.y) * (room / d); d = room; }
    this.raw.push(p);
    this.rawLen += d;
  }

  useEnd() {
    if (!this.drawing) return;
    this.extend();
    this.drawing = false;
    const h = this.h;
    h.emit('tool-stop', h.ptr, 0);
    const track = layTrack(smoothPath(this.raw, 2));
    this.raw = [];
    this.rawLen = 0;
    if (track.total < EXPRESS.minLen) {
      // too short to be a railway: a sad little toot, and the doodle fades
      if (track.pts.length > 1) this.fizzle = { track, t: 0 };
      h.emit('whiff', this.at.set(track.pts[0].x, track.pts[0].y, 0), 0);
      return;
    }
    const a = track.pts[0], z = track.pts[track.pts.length - 1];
    this.run = {
      track, t: 0, s: 0, speed: EXPRESS.speed, flip: z.x < a.x, hit: false, carry: null, smokeT: 0, closing: 0,
    };
    // how long the line is busy: the tunnels open, the whole train passes, the tunnels close
    let est = EXPRESS.open + EXPRESS.after, s = 0, v = EXPRESS.speed;
    while (s < track.total + TRAIN_LEN) { v = Math.min(EXPRESS.maxSpeed, v + EXPRESS.accel / 60); s += v / 60; est += 1 / 60; }
    this.coolLen = this.coolLeft = est;
    // 'swing' = the whistle (speed carries how long the train runs, for the chuffing)
    h.emit('swing', this.at.set(a.x, a.y, 0), est - EXPRESS.after);
    h.shake(0.2);
  }

  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  /** "Up" off the rail at a point of the track (the side the train rides on). */
  private upAt(r: Run, p: { tx: number; ty: number }, out: Pt): Pt {
    const k = r.flip ? -1 : 1;
    out.x = -p.ty * k; out.y = p.tx * k;
    return out;
  }

  /** The cowcatcher and the boiler's face, checked against every creature: the first touched is hit. */
  private contact(r: Run, s: number): { e: Entity; x: number; y: number } | null {
    const p = trackAt(r.track, s, this.pos);
    const up = this.upAt(r, p, { x: 0, y: 0 });
    for (const e of this.h.entities) {
      if (!e.receiveHit || !e.pick || (e as { stowed?: boolean }).stowed) continue;
      for (const k of [0.2, 0.04, 0.38]) {
        const x = p.x + up.x * k, y = p.y + up.y * k;
        if (pickAtPoint(e, x, y)) return { e, x, y };
      }
    }
    return null;
  }

  private strike(r: Run, c: { e: Entity; x: number; y: number }) {
    const h = this.h;
    const p = trackAt(r.track, r.s, this.pos);
    const dir = new THREE.Vector3(p.tx, p.ty, 0);
    const point = new THREE.Vector3(c.x, c.y, 0);
    const n = this.count++;
    r.hit = true;
    const res = h.hit(c.e, { kind: 'whack', point, direction: dir, speed: r.speed, strength: EXPRESS.strength }, {
      shake: 1.5, hitStop: 1.3, burst: 'impact', burstAhead: 0.04, impact: (x) => expressImpact(x.ko, n),
    });
    h.emit('punch', point, r.speed);
    if (!res || res.blocked || !c.e.pick) return;
    // up onto the cowcatcher (the same soft grab the hand uses)
    const m = this.centreOf(c.e) ?? point;
    let handle: GrabHandle | null = null;
    try {
      const cand = c.e.pick(new THREE.Ray(new THREE.Vector3(m.x, m.y, 50), new THREE.Vector3(0, 0, -1)));
      handle = cand ? cand.begin() : null;
    } catch { handle = null; }
    if (handle) r.carry = { e: c.e, handle };
  }

  /** End of the line: the train dives into the tunnel, its passenger carries on without it. */
  private throwOff(r: Run) {
    const c = r.carry;
    r.carry = null;
    if (!c || !c.handle) return;
    const h = this.h;
    const p = trackAt(r.track, r.track.total, this.pos);
    const vx = p.tx * EXPRESS.throwSpeed, vy = p.ty * EXPRESS.throwSpeed + EXPRESS.throwLift;
    const launch = (c.e as { launch?: (vx: number, vy: number, spin?: number, opts?: { shot?: boolean; tool?: ToolId }) => void }).launch;
    try {
      if (launch) { c.handle.release(new THREE.Vector3()); launch.call(c.e, vx, vy, -Math.sign(p.tx || 1) * 8, { shot: false, tool: 'express' }); }
      else c.handle.release(new THREE.Vector3(vx, vy, 0));
    } catch { /* gone */ }
    h.burst('sparkle', this.at.set(p.x, p.y, 0));
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    const live = frozen ? 0 : dt;
    this.cursor.lerp(h.ptr, damp(40, dt));
    if (this.readyPing > 0) this.readyPing = Math.max(0, this.readyPing - dt * 3.5);
    if (this.drawing) {
      if (!h.down) { this.useEnd(); } else this.extend();
    }
    if (this.fizzle) { this.fizzle.t += dt; if (this.fizzle.t > 0.35) this.fizzle = null; }
    if (live <= 0) return;
    if (this.coolLeft > 0 && !this.run) {
      this.coolLeft = Math.max(0, this.coolLeft - live);
      if (this.coolLeft === 0) this.readyPing = 1;
    }
    const r = this.run;
    if (!r) return;
    r.t += live;
    this.coolLeft = Math.max(EXPRESS.after, this.coolLeft - live);
    if (r.closing > 0) {
      r.closing += live;
      if (r.closing > 0.25) { this.run = null; this.coolLeft = Math.min(this.coolLeft, EXPRESS.after); }
      return;
    }
    if (r.t < EXPRESS.open) return;
    r.speed = Math.min(EXPRESS.maxSpeed, r.speed + EXPRESS.accel * live);
    const s0 = r.s;
    r.s += r.speed * live;
    const total = r.track.total;
    if (!r.hit) {
      // sweep the nose along what it covered this frame
      const to = Math.min(r.s, total);
      const steps = Math.max(1, Math.ceil((to - s0) / 0.05));
      for (let i = 1; i <= steps && !r.hit; i++) {
        const s = s0 + (to - s0) * (i / steps);
        const c = this.contact(r, s);
        if (c) { r.s = s; this.strike(r, c); }
      }
    }
    if (r.carry) {
      if (!r.carry.handle) r.carry = null;
      else if (r.s >= total) this.throwOff(r);
      else {
        const p = trackAt(r.track, r.s, this.pos);
        const up = this.upAt(r, p, { x: 0, y: 0 });
        const b = getRoomBounds();
        this.at.set(
          Math.min(b.right - 0.15, Math.max(b.left + 0.15, p.x + p.tx * EXPRESS.carryAhead + up.x * EXPRESS.carryUp)),
          Math.min(b.ceiling - 0.15, Math.max(b.floor + 0.05, p.y + p.ty * EXPRESS.carryAhead + up.y * EXPRESS.carryUp)), 0);
        try { r.carry.handle.move(this.at); } catch { r.carry = null; }
      }
    }
    // smoke from the chimney while the engine is out of the tunnels
    r.smokeT -= live;
    if (r.smokeT <= 0 && r.s > NOSE * EXPRESS.unit && r.s < total) {
      r.smokeT = 0.085;
      const p = trackAt(r.track, r.s - (NOSE - 0.63) * EXPRESS.unit, this.pos);
      const up = this.upAt(r, p, { x: 0, y: 0 });
      h.burst('dust', this.at.set(p.x + up.x * EXPRESS.unit * 1.55, p.y + up.y * EXPRESS.unit * 1.55, 0));
    }
    if (r.s >= total + TRAIN_LEN) r.closing = 1e-6;
  }

  // ---------------------------------------------------------------------------------- drawing

  /** Rails and sleepers along a track from `from` m to its end (screen space). */
  private drawTrack(g: CanvasRenderingContext2D, tr: Track, from: number, alpha: number) {
    const n = tr.pts.length;
    if (n < 2 || alpha <= 0) return;
    const h = this.h;
    const dpr = h.dpr;
    const ppm = getRoomBounds().pxPerMeter;
    const gp = EXPRESS.gauge * ppm;
    const L: number[] = [], R: number[] = [], S: number[] = [];
    const p = this.pos;
    for (let i = 0; i < n; i++) {
      if (tr.cum[i] < from) continue;
      trackAt(tr, tr.cum[i], p);
      h.toScreen(p.x, p.y, this.scr);
      // screen normal (y flips)
      const nx = -p.ty, ny = -p.tx;
      L.push(this.scr.x + nx * gp, this.scr.y + ny * gp);
      R.push(this.scr.x - nx * gp, this.scr.y - ny * gp);
      if (i % EXPRESS.sleeperEvery === 0) S.push(this.scr.x + nx * gp * 1.38, this.scr.y + ny * gp * 1.38, this.scr.x - nx * gp * 1.38, this.scr.y - ny * gp * 1.38);
    }
    if (L.length < 4) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = alpha;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const sw = Math.max(3, gp * 0.5);
    for (const [w, c] of [[sw + 2.5, OUTLINE], [sw, C.sleeper]] as const) {
      g.beginPath();
      for (let i = 0; i < S.length; i += 4) { g.moveTo(S[i], S[i + 1]); g.lineTo(S[i + 2], S[i + 3]); }
      g.lineWidth = w; g.strokeStyle = c; g.stroke();
    }
    const rw = Math.max(2.5, gp * 0.36);
    for (const [w, c] of [[rw + 2.5, OUTLINE], [rw, C.rail]] as const) {
      for (const a of [L, R]) {
        g.beginPath();
        g.moveTo(a[0], a[1]);
        for (let i = 2; i < a.length; i += 2) g.lineTo(a[i], a[i + 1]);
        g.lineWidth = w; g.strokeStyle = c; g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  private drawPortalAt(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
    if (k <= 0.01) return;
    const h = this.h;
    const dpr = h.dpr;
    const R = EXPRESS.portal * getRoomBounds().pxPerMeter;
    const sprite = this.cache.get('portal', R * dpr, PORTAL_BOX, drawPortal);
    h.toScreen(x, y, this.scr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(this.scr.x, this.scr.y);
    g.scale(k, k);
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
  }

  /** One vehicle with its art origin `s` m along the track (not drawn while it's inside a tunnel). */
  private drawVehicle(g: CanvasRenderingContext2D, r: Run, s: number, key: string, box: Box, art: (g: CanvasRenderingContext2D, u: number) => void) {
    const total = r.track.total;
    if (s <= 0 || s >= total) return;
    const h = this.h;
    const dpr = h.dpr;
    const u = EXPRESS.unit * getRoomBounds().pxPerMeter;
    const sprite = this.cache.get(key, u * dpr, box, art);
    const p = trackAt(r.track, s, this.pos);
    h.toScreen(p.x, p.y, this.scr);
    // it swells out of one tunnel mouth and shrinks into the other
    const k = Math.min(1, 0.45 + s / (EXPRESS.unit * 0.9), 0.45 + (total - s) / (EXPRESS.unit * 0.9));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(this.scr.x, this.scr.y);
    g.rotate(Math.atan2(-p.ty, p.tx));
    g.scale(k, r.flip ? -k : k);
    // a little rattle
    g.translate(0, Math.sin(r.t * 46 + s * 9) * u * 0.018);
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
  }

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    if (this.fizzle) this.drawTrack(g, this.fizzle.track, 0, 1 - this.fizzle.t / 0.35);
    if (this.drawing && this.raw.length > 1) {
      // the doodle so far, already as track (dimmer until it's long enough to be a railway)
      const tr = layTrack(this.raw);
      this.drawTrack(g, tr, 0, tr.total >= EXPRESS.minLen ? 1 : 0.55);
    }
    const r = this.run;
    if (r) {
      const a = r.track.pts[0], z = r.track.pts[r.track.pts.length - 1];
      const open = r.closing > 0 ? clamp01(1 - r.closing / 0.25) : clamp01(r.t / EXPRESS.open);
      const pop = open < 1 && r.closing <= 0 ? open * (1.25 - 0.25 * open) : open;
      // the track is eaten up behind the last carriage
      const tail = r.s - TRAIN_LEN;
      this.drawTrack(g, r.track, Math.max(0, tail), r.closing > 0 ? open : 1);
      this.drawPortalAt(g, a.x, a.y, tail > 0 ? clamp01(1 - (tail / 0.4)) * pop : pop);
      this.drawPortalAt(g, z.x, z.y, pop);
      if (r.closing <= 0 && r.t >= EXPRESS.open) {
        const u = EXPRESS.unit;
        // carriages first (the engine overlaps their couplings)
        for (let i = EXPRESS.cars - 1; i >= 0; i--) {
          const s = r.s - (NOSE + LOCO_TO_CAR + CAR_TO_CAR * i) * u;
          const odd = i % 2 === 1;
          this.drawVehicle(g, r, s, odd ? 'carB' : 'carA', CAR_BOX, (gg, uu) => drawCar(gg, uu, odd ? C.carB : C.carA, odd ? C.carBShade : C.carAShade));
        }
        this.drawVehicle(g, r, r.s - NOSE * u, 'loco', LOCO_BOX, drawLoco);
      }
    }
    if (h.appear > 0.01 && !(r && this.lastKind === 'touch')) this.drawCursor(g, dpr);
  }

  /** The cursor: a pencil in the glove, its point on the pointer (dimmed, with a sweep, until the line is clear). */
  private drawCursor(g: CanvasRenderingContext2D, dpr: number) {
    const h = this.h;
    const unit = h.unitCss() * h.appear;
    const p = this.drawing ? h.ptr : this.cursor;
    h.toScreen(p.x, p.y, this.scr);
    const x = this.scr.x, y = this.scr.y;
    const cooling = this.coolLeft > 0;
    const pu = unit * 0.62;
    const sprite = this.cache.get('pencil', pu * dpr, PENCIL_BOX, drawPencil);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = cooling ? 0.55 : 1;
    const wig = this.drawing ? Math.sin(h.time * 40) * 0.04 : 0;
    g.translate(x, y);
    g.rotate(wig);
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.globalAlpha = 1;
    h.drawFist(g, x + pu * 0.62, y - pu * 0.62, -Math.PI / 4, 1, h.appear * 0.8);
    if (cooling || this.readyPing > 0) this.drawCooldown(g, x, y, unit, dpr);
  }

  private drawCooldown(g: CanvasRenderingContext2D, x: number, y: number, unit: number, dpr: number) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = Math.max(14, unit * 0.5);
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

const ICON_BOX: Box = { x0: -1.3, y0: -1.66, x1: 1.6, y1: 0.3 };

export const expressTool: ToolDef = {
  info: {
    id: 'express',
    group: 'over',
    name: 'Doodle Express',
    blurb: 'Draw a railway through the room. A train comes. It does not stop.',
    howTo: {
      mouse: 'Press and drag to draw a track through it · let go and the train comes · it rides the cowcatcher to the end of the line',
      touch: 'Press and drag to draw a track through it · let go and the train comes · it rides the cowcatcher to the end of the line',
    },
  },
  create: (host) => new ExpressTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ICON_BOX, -0.14, (gg, u) => {
      // a bit of track under it
      const ow = outlineW(u);
      gg.lineCap = 'round';
      for (const x of [-1.05, -0.5, 0.05, 0.6, 1.15]) inkCapsule(gg, x, 0.12, x + 0.12, 0.12, 0.07, C.sleeper, ow * 0.8);
      inkCapsule(gg, -1.22, 0.04, 1.5, 0.04, 0.045, C.rail, ow * 0.8);
      // a puff of smoke
      for (const [x, y, r] of [[0.52, -1.72, 0.16], [0.28, -1.9, 0.2], [-0.04, -1.98, 0.15]] as const) {
        ellipse(gg, x, y + 0.42, r, r);
        inkFill(gg, '#ffffff', ow * 0.8);
      }
      drawLoco(gg, u);
    });
  },
};
