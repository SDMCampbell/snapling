/**
 * The bungee plunger: a red rubber plunger on a long bungee cord. Press anywhere and it shoots at the
 * creature and sticks (THWUCK!); keep holding and the cord reels it in toward your finger, so you can
 * drag it round the room from afar and fling it when you let go (the plunger pops off, SHLOOP!).
 * A quick tap is a yank: it sticks, tugs the creature toward you and pops off.
 */
import * as THREE from 'three';
import type { Entity, GrabHandle } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { pickAtPoint } from '../pick';
import { OUTLINE, SpriteCache, clamp01, crease, ellipse, iconFit, inkCapsule, inkFill, linear, outlineW, shine, type Box } from './art';
import type { ToolController, ToolDef, ToolHost } from './types';

export const PLUNGER = {
  /** Flight speed of the plunger head (m/s) and the shortest flight (s). */
  flySpeed: 17,
  minFly: 0.07,
  /** The longest the cord reaches (m): a press further than this from it misses. */
  reach: 6,
  /** Reeling: the cord shortens at `reelIn` m/s down to `minCord` m (it stays on a leash, out at arm's
   *  length, never in your fist); the grab point chases its spot on the leash at `reelRate` x the gap,
   *  at most `reelMax` m/s. */
  reelIn: 2.2,
  minCord: 0.75,
  reelRate: 7,
  reelMax: 9,
  /** It pops off by itself after this long stuck (s). */
  maxHold: 4,
  /** A tap (let go before or right after it sticks) yanks it toward you this fast (m/s). */
  yankSpeed: 6.5,
  yankLift: 2.2,
  /** Stick hit strength, and the fling speed (m/s) from which the pop gets a frame + word. */
  stickStrength: 0.38,
  bigPop: 8,
  /** Let go within this long of it sticking and it counts as a tap (yank). */
  tapWindow: 0.18,
};

/** Where the grab point goes next while reeling: toward `to`, `rate` x the gap per second, at most `max` m/s. */
export function reelStep(from: { x: number; y: number }, to: { x: number; y: number }, dt: number, rate = PLUNGER.reelRate, max = PLUNGER.reelMax) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6 || dt <= 0) return { x: from.x, y: from.y };
  const step = Math.min(d, Math.min(d * rate, max) * dt);
  return { x: from.x + (dx / d) * step, y: from.y + (dy / d) * step };
}

const C = {
  cup: 0xff4f5e,
  cupLight: 0xff9aa2,
  cupShade: 0xb8243a,
  rim: 0x8f1730,
  wood: 0xd9a066,
  woodLight: 0xf3cb92,
  woodShade: 0xa8703f,
  cord: '#ffd23f',
  cordDark: '#c98a12',
};

/** Plunger art: the cup's mouth centred on the origin facing -x, the stick running out along +x to 1.3. */
const PLUNGER_BOX: Box = { x0: -0.12, y0: -0.5, x1: 1.4, y1: 0.5 };
export function drawPlunger(g: CanvasRenderingContext2D, unitPx: number, squash = 0) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // the stick
  inkCapsule(g, 0.4, 0, 1.3, 0, 0.075, linear(g, 0, -0.08, 0, 0.08, [[0, C.woodLight], [0.5, C.wood], [1, C.woodShade]]), ow);
  shine(g, 0.02, 0.6, () => { g.moveTo(0.5, -0.03); g.lineTo(1.2, -0.03); });
  // the knob
  ellipse(g, 1.32, 0, 0.1, 0.1);
  inkFill(g, linear(g, 1.22, -0.1, 1.42, 0.1, [[0, C.woodLight], [1, C.woodShade]]), ow);
  // the cup (squashes flat against whatever it sticks to)
  const w = 0.44 * (1 - 0.25 * squash), r = 0.4 * (1 + 0.12 * squash);
  g.beginPath();
  g.moveTo(0, -r);
  g.quadraticCurveTo(w * 0.55, -r * 0.95, w, -0.08);
  g.lineTo(w + 0.02, 0.08);
  g.quadraticCurveTo(w * 0.55, r * 0.95, 0, r);
  g.closePath();
  inkFill(g, linear(g, 0, -r, 0, r, [[0, C.cupLight], [0.4, C.cup], [1, C.cupShade]]), ow);
  crease(g, C.rim, 0.035, 0.75, () => { g.moveTo(0.05, -r * 0.9); g.quadraticCurveTo(-0.02, 0, 0.05, r * 0.9); });
  shine(g, 0.04, 0.8, () => { g.moveTo(w * 0.25, -r * 0.7); g.quadraticCurveTo(w * 0.6, -r * 0.6, w * 0.8, -0.12); });
}

type Phase = 'idle' | 'fly' | 'stuck' | 'back';

class PlungerTool implements ToolController {
  readonly id = 'plunger' as const;
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = true;
  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(6);
  private phase: Phase = 'idle';
  private t = 0;
  private flyDur = 0.1;
  private held = false;
  /** The plunger head (world). */
  private readonly head = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private target: Entity | null = null;
  /** Where it sticks, relative to the creature's centre. */
  private readonly offset = new THREE.Vector3();
  /** The empty spot it flies at when there's nothing to stick to. */
  private readonly aim = new THREE.Vector3();
  private handle: GrabHandle | null = null;
  private readonly reel = new THREE.Vector3();
  private stuckT = 0;
  private cord = 1;
  private squash = 0;
  private readonly rest = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly scr2 = new THREE.Vector2();

  constructor(host: ToolHost) { this.h = host; }

  get busy() { return this.phase !== 'idle'; }
  get effects() { return this.phase !== 'idle'; }
  get anchor() { return this.phase === 'idle' ? this.rest : this.head; }

  equip() { this.rest.copy(this.h.ptr); }
  reset() { this.letGo(false); this.phase = 'idle'; }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  tap() { /* holdUse: taps come as useStart + useEnd */ }
  swipeHit(): boolean { return false; }

  private centreOf(e: Entity): THREE.Vector3 | null {
    const p = (e as unknown as { position?: THREE.Vector3 }).position;
    return p && Number.isFinite(p.x) ? p : null;
  }

  private nearest(to: THREE.Vector3): Entity | null {
    let best: Entity | null = null, bd = PLUNGER.reach;
    for (const e of this.h.entities) {
      if (!e.receiveHit || !e.pick) continue;
      const c = this.centreOf(e);
      if (!c) continue;
      const d = c.distanceTo(to);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  private headTarget(out: THREE.Vector3) {
    const c = this.target ? this.centreOf(this.target) : null;
    return c ? out.copy(c).add(this.offset).setZ(0) : out.copy(this.aim);
  }

  useStart(point: THREE.Vector3, entity: Entity | null) {
    if (this.phase !== 'idle') return; // one plunger: it has to come back first
    this.held = true;
    const h = this.h;
    this.from.copy(h.ptr).setZ(0);
    this.head.copy(this.from);
    const e = entity ?? this.nearest(point);
    this.target = e;
    const c = e ? this.centreOf(e) : null;
    if (e && c) {
      // pressed on it: stick where pressed; else on the side facing the press, a little in from its centre
      if (entity) this.offset.copy(point).sub(c).setZ(0);
      else this.offset.copy(point).sub(c).setZ(0).setLength(0.12);
    } else {
      this.target = null;
      this.aim.copy(point).setZ(0);
    }
    const to = this.headTarget(new THREE.Vector3());
    this.flyDur = Math.max(PLUNGER.minFly, to.distanceTo(this.from) / PLUNGER.flySpeed);
    this.phase = 'fly';
    this.t = 0;
    h.emit('swing', this.from, PLUNGER.flySpeed);
  }

  useEnd() {
    this.held = false;
    if (this.phase === 'stuck') {
      if (this.stuckT < PLUNGER.tapWindow) this.yank();
      else this.letGo(true);
    }
    // still flying: it yanks when it lands (see stick)
  }

  /** Stick to the creature: a THWUCK hit, then take hold of it (the same soft grab the hand uses). */
  private stick() {
    const h = this.h, e = this.target;
    const at = this.headTarget(new THREE.Vector3());
    if (!e || !e.pick || !pickAtPoint(e, at.x, at.y)) { this.miss(at); return; }
    const c = this.centreOf(e)!;
    const dir = at.clone().sub(this.from).setZ(0);
    if (dir.lengthSq() < 1e-6) dir.set(c.x > this.from.x ? 1 : -1, 0, 0);
    dir.normalize();
    h.hit(e, { kind: 'slap', point: at, direction: dir, speed: PLUNGER.flySpeed, strength: PLUNGER.stickStrength }, {
      shake: 0.35, hitStop: 0.4, burst: 'impact', burstAhead: 0.02,
    });
    h.emit('punch', at, PLUNGER.flySpeed);
    this.squash = 1;
    const cand = e.pick(new THREE.Ray(new THREE.Vector3(at.x, at.y, 50), new THREE.Vector3(0, 0, -1)));
    let handle: GrabHandle | null = null;
    try { handle = cand ? cand.begin() : null; } catch { handle = null; }
    this.phase = 'stuck';
    this.stuckT = 0;
    this.handle = handle;
    this.reel.copy(at);
    this.cord = Math.max(PLUNGER.minCord, at.distanceTo(this.h.ptr));
    handle?.move(this.reel);
    if (!this.held) this.yank();
  }

  /** A tap: tug it toward the finger and pop off. */
  private yank() {
    const h = this.h;
    const to = h.ptr.clone().sub(this.head).setZ(0);
    const v = to.lengthSq() > 1e-6 ? to.normalize().multiplyScalar(PLUNGER.yankSpeed) : new THREE.Vector3();
    v.y += PLUNGER.yankLift;
    this.pop(v);
  }

  private letGo(fling: boolean) {
    if (this.phase !== 'stuck') return;
    const v = fling ? this.h.vel.clone().setZ(0) : new THREE.Vector3();
    if (v.length() > 14) v.setLength(14);
    this.pop(v);
  }

  /** Let go of it with velocity `v` and pop the plunger off. */
  private pop(v: THREE.Vector3) {
    const h = this.h;
    const handle = this.handle;
    this.handle = null;
    try { handle?.release(v); } catch { /* the creature went away */ }
    const s = v.length();
    h.emit('whiff', this.head, Math.max(4, s));
    h.burst('dust', this.head);
    if (s >= PLUNGER.bigPop && this.target) {
      h.impactFrame({ point: this.head.clone(), intensity: 0.4, palette: 'water', frames: 1, word: 'SHLOOP!' }, this.target);
    }
    this.toBack();
  }

  private miss(at: THREE.Vector3) {
    const h = this.h;
    h.burst('dust', at);
    h.emit('whiff', at, 3);
    this.head.copy(at);
    this.toBack();
  }

  private toBack() {
    this.phase = 'back';
    this.t = 0;
    this.from.copy(this.head);
    this.flyDur = Math.max(0.22, this.from.distanceTo(this.h.ptr) / (PLUNGER.flySpeed * 1.3));
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    this.rest.lerp(h.ptr, 1 - Math.exp(-40 * dt));
    if (this.squash > 0) this.squash = Math.max(0, this.squash - dt * 5);
    const live = frozen ? 0 : dt;
    if (live <= 0) return;
    if (this.phase === 'fly') {
      this.t += live;
      const to = this.headTarget(this.scrVec);
      const k = clamp01(this.t / this.flyDur);
      this.head.copy(this.from).lerp(to, k);
      if (k >= 1) {
        if (this.target) this.stick();
        else this.miss(this.head.clone());
      }
    } else if (this.phase === 'stuck') {
      this.stuckT += live;
      const b = getRoomBounds();
      // on the leash: the spot one cord-length from the finger, on the creature's side
      this.cord = Math.max(PLUNGER.minCord, this.cord - PLUNGER.reelIn * live);
      const lx = this.reel.x - h.ptr.x, ly = this.reel.y - h.ptr.y, ll = Math.hypot(lx, ly) || 1;
      const gx = h.ptr.x + (lx / ll) * this.cord, gy = h.ptr.y + (ly / ll) * this.cord;
      const goal = { x: Math.min(b.right - 0.2, Math.max(b.left + 0.2, gx)), y: Math.min(b.ceiling - 0.2, Math.max(b.floor + 0.05, gy)) };
      const n = reelStep(this.reel, goal, live);
      this.reel.set(n.x, n.y, 0);
      this.handle?.move(this.reel);
      this.headTarget(this.head);
      if (!this.handle || this.stuckT > PLUNGER.maxHold) this.letGo(false);
    } else if (this.phase === 'back') {
      this.t += live;
      const k = clamp01(this.t / this.flyDur);
      this.head.copy(this.from).lerp(h.ptr, k * k);
      if (k >= 1) this.phase = 'idle';
    }
  }
  private readonly scrVec = new THREE.Vector3();

  draw(g: CanvasRenderingContext2D, _dt: number) {
    const h = this.h;
    const dpr = h.dpr;
    const unit = h.unitCss();
    if (this.phase === 'idle' && h.appear <= 0.01) return;
    const s = this.phase === 'idle' ? h.appear : 1;
    const pu = unit * 0.5 * s;
    const sprite = this.cache.get(`p${this.squash > 0.5 ? 1 : 0}`, pu * dpr, PLUNGER_BOX, (gg, u) => drawPlunger(gg, u, this.squash > 0.5 ? 1 : 0));
    // the hand, holding the cord's handle
    h.toScreen(h.ptr.x, h.ptr.y, this.scr);
    const hx = this.scr.x, hy = this.scr.y;
    if (this.phase === 'idle') {
      // the plunger held out, cup forward (pointing up-left of the fist)
      const ang = -Math.PI * 0.75;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.translate(hx + Math.cos(ang) * pu * 0.9, hy + Math.sin(ang) * pu * 0.9);
      g.rotate(ang + Math.PI);
      g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
      h.drawFist(g, hx, hy, ang, 1, s * 0.85);
      return;
    }
    // the bungee cord from the fist to the head: taut while stuck (stretchier the further it reaches)
    h.toScreen(this.head.x, this.head.y, this.scr2);
    const px = this.scr2.x, py = this.scr2.y;
    const dx = px - hx, dy = py - hy, d = Math.max(1, Math.hypot(dx, dy));
    const sag = this.phase === 'stuck' ? 0 : Math.min(30, d * 0.12);
    const cw = Math.max(2.5, unit * 0.06) * (this.phase === 'stuck' ? Math.max(0.55, 1 - d / 900) : 1);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = 'round';
    for (const [w, c] of [[cw + 3, OUTLINE], [cw, C.cord]] as const) {
      g.beginPath();
      g.moveTo(hx, hy);
      g.quadraticCurveTo((hx + px) / 2, (hy + py) / 2 + sag, px, py);
      g.lineWidth = w; g.strokeStyle = c; g.stroke();
    }
    if (this.phase === 'stuck') {
      // stretch marks on a taut cord
      g.setLineDash([2, Math.max(6, cw * 3)]);
      g.beginPath(); g.moveTo(hx, hy); g.lineTo(px, py);
      g.lineWidth = cw * 0.5; g.strokeStyle = C.cordDark; g.stroke();
      g.setLineDash([]);
    }
    // the plunger, cup toward where it's going (stuck: toward the creature, stick back along the cord)
    const ang = Math.atan2(py - hy, px - hx);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(px, py);
    g.rotate(ang + Math.PI);
    g.drawImage(sprite.canvas, -sprite.ox / dpr, -sprite.oy / dpr, sprite.canvas.width / dpr, sprite.canvas.height / dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    h.drawFist(g, hx, hy, ang, 1, 0.85);
  }
}

const ICON_BOX: Box = { x0: -0.2, y0: -0.6, x1: 1.5, y1: 0.6 };

export const plungerTool: ToolDef = {
  info: {
    id: 'plunger',
    group: 'throw',
    name: 'Bungee Plunger',
    blurb: 'Shoot a plunger on a bungee, reel it in, fling it.',
    howTo: {
      mouse: 'Press anywhere: it sticks · hold and move to reel it about · let go to fling · click for a yank',
      touch: 'Press anywhere: it sticks · hold and move to reel it about · let go to fling · tap for a yank',
    },
  },
  create: (host) => new PlungerTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ICON_BOX, 0.35, (gg, u) => {
      gg.save();
      gg.translate(0.7, 0);
      gg.rotate(-Math.PI / 4);
      gg.translate(-0.7, 0);
      // a coil of cord off the knob
      gg.lineCap = 'round';
      for (const [w, c] of [[0.13, OUTLINE], [0.07, C.cord]] as const) {
        gg.beginPath(); gg.moveTo(1.4, 0); gg.bezierCurveTo(1.6, 0.4, 1.1, 0.55, 1.2, 0.25);
        gg.lineWidth = w; gg.strokeStyle = c; gg.stroke();
      }
      drawPlunger(gg, u);
      gg.restore();
    });
  },
};
