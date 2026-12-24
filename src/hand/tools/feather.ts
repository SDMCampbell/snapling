/**
 * A big fluffy feather. Hold it on the creature and wiggle: 'tickle' ticks (no damage), stronger
 * the faster you wiggle. The plume sways and trails behind the motion.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import {
  SpriteCache, blit, crease, hex, iconFit, inkCapsule, inkFill, linear, localToScreen, outlineW, placement, shine,
  type Box,
} from './art';
import type { ToolController, ToolDef, ToolHost } from './types';

export const FEATHER = {
  tickInterval: 0.1,
  /** strength = base + wiggle speed (m/s) * perSpeed, capped. */
  base: 0.06,
  perSpeed: 0.07,
  max: 0.45,
  /** Holding still still tickles a little (the feather quivers on its own). */
  idleWiggle: 0.5,
  reach: 0.09,
};

const C = {
  vane: 0xd3a6ff,
  vaneLight: 0xf6e6ff,
  vaneShade: 0xa874e6,
  tip: 0xff9ccf,
  shaft: 0xfff6e8,
  shaftShade: 0xe8d6bd,
  barb: 0x8f5bd6,
};

const LEN = 1.75;
const BOX: Box = { x0: -0.42, y0: -0.08, x1: 0.42, y1: LEN + 0.08 };

/** Feather art: tip at the origin, shaft running down +y to the quill end at (0, LEN). */
export function drawFeather(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const vane = () => {
    g.beginPath();
    g.moveTo(0, 0);
    // left side with two notches
    g.bezierCurveTo(-0.2, 0.08, -0.33, 0.3, -0.31, 0.5);
    g.lineTo(-0.2, 0.52);
    g.lineTo(-0.3, 0.6);
    g.bezierCurveTo(-0.29, 0.78, -0.22, 0.9, -0.17, 0.98);
    g.lineTo(-0.1, 0.97);
    g.lineTo(-0.15, 1.06);
    g.quadraticCurveTo(-0.1, 1.2, -0.03, 1.27);
    g.lineTo(0.03, 1.27);
    // right side with one notch
    g.quadraticCurveTo(0.12, 1.12, 0.18, 0.92);
    g.lineTo(0.11, 0.86);
    g.lineTo(0.22, 0.8);
    g.bezierCurveTo(0.29, 0.55, 0.26, 0.24, 0, 0);
    g.closePath();
  };
  vane();
  inkFill(g, linear(g, -0.3, 0.1, 0.3, 1.2, [[0, C.vaneLight], [0.45, C.vane], [1, C.vaneShade]]), ow);
  g.save();
  vane();
  g.clip();
  // pink tip blush
  const tipGrad = g.createRadialGradient(0, 0.02, 0, 0, 0.02, 0.4);
  tipGrad.addColorStop(0, hex(C.tip));
  tipGrad.addColorStop(1, 'rgba(255,156,207,0)');
  g.fillStyle = tipGrad;
  g.fillRect(-0.4, -0.1, 0.8, 0.5);
  // barbs
  g.strokeStyle = hex(C.barb);
  g.globalAlpha = 0.28;
  g.lineWidth = 0.014;
  for (let y = 0.12; y < 1.25; y += 0.07) {
    g.beginPath();
    g.moveTo(0, y);
    g.quadraticCurveTo(-0.15, y - 0.02, -0.34, y - 0.14);
    g.moveTo(0, y + 0.02);
    g.quadraticCurveTo(0.14, y, 0.32, y - 0.12);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.restore();
  shine(g, 0.04, 0.6, () => { g.moveTo(-0.08, 0.14); g.quadraticCurveTo(-0.22, 0.32, -0.21, 0.48); });
  // downy fluff at the base
  g.save();
  g.lineWidth = 0.035;
  for (const [x, y, a] of [[-0.12, 1.22, -2.2], [0.1, 1.2, -0.9], [-0.07, 1.3, -2.6], [0.07, 1.31, -0.5]] as const) {
    g.strokeStyle = hex(C.vaneLight);
    g.beginPath();
    g.moveTo(0, y - 0.02);
    g.quadraticCurveTo(x * 0.6, y + 0.02, x + Math.cos(a) * 0.06, y + Math.sin(a) * -0.06);
    g.stroke();
  }
  g.restore();
  // shaft + quill
  inkCapsule(g, 0, 0.06, 0, LEN, 0.026, linear(g, -0.03, 0, 0.03, 0, [[0, C.shaft], [1, C.shaftShade]]), ow * 0.8);
  crease(g, C.shaftShade, 0.012, 0.8, () => { g.moveTo(0.008, 1.35); g.lineTo(0.008, LEN - 0.04); });
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = THREE.MathUtils.clamp;

class FeatherTool implements ToolController {
  readonly id = 'feather' as const;
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = false;
  readonly effects = false;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(2);
  private readonly pl = placement();
  private active = false;
  private tickling = false;
  private tickT = 0;
  private wiggle = 0;
  private readonly contact = new THREE.Vector3();
  /** Rotation spring (screen rad). */
  private rot = -0.6;
  private rotV = 0;
  private quiver = 0;

  private readonly scr = new THREE.Vector2();
  private readonly pt = { x: 0, y: 0 };

  constructor(host: ToolHost) {
    this.h = host;
  }

  get busy() { return this.active; }
  get anchor(): THREE.Vector3 { return this.h.ptr; }

  equip() {
    this.rot = -0.6;
    this.rotV = 0;
  }
  reset() {
    this.useEnd();
  }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  swipeHit() { return false; }

  tap(point: THREE.Vector3, entity: Entity | null) {
    this.useStart(point, entity);
    this.useEnd();
  }

  useStart(_point: THREE.Vector3, _entity: Entity | null) {
    if (!this.active) {
      this.active = true;
      this.h.emit('tool-start', this.h.ptr, 0);
    }
    this.tickT = FEATHER.tickInterval; // the first touch tickles right away
    this.tick();
  }

  useEnd() {
    if (!this.active) return;
    this.active = false;
    this.tickling = false;
    this.h.emit('tool-stop', this.h.ptr, 0);
  }

  private findContact(): Entity | null {
    const h = this.h;
    const p = h.ptr;
    let e = h.entityAt(p.x, p.y);
    if (e) { this.contact.copy(p); return e; }
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const x = p.x + Math.cos(a) * FEATHER.reach, y = p.y + Math.sin(a) * FEATHER.reach;
      e = h.entityAt(x, y);
      if (e) { this.contact.set(x, y, 0); return e; }
    }
    return null;
  }

  private tick() {
    const e = this.findContact();
    this.tickling = !!e;
    if (!e) return;
    const w = this.wiggle + FEATHER.idleWiggle;
    const strength = clamp(FEATHER.base + w * FEATHER.perSpeed, FEATHER.base, FEATHER.max);
    const dir = new THREE.Vector3((Math.random() - 0.5) * 0.6, 1, 0);
    this.h.hit(e, { kind: 'tickle', point: this.contact, direction: dir, speed: w, strength },
      { shake: 0, hitStop: 0, burst: 'feather', burstAhead: 0, burstIfIgnored: true, quiet: true });
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    this.wiggle += (h.speed - this.wiggle) * damp(8, dt);
    if (this.active && !frozen) {
      this.tickT += dt;
      if (this.tickT >= FEATHER.tickInterval) {
        this.tickT = 0;
        this.tick();
      }
    }
    // floppy sway: trails behind the motion
    const target = -0.6 + clamp(h.vel.x * 0.09, -1.0, 1.0) + clamp(h.vel.y * 0.03, -0.3, 0.3) + Math.sin(h.time * 1.8) * 0.06;
    const a = -95 * (this.rot - target) - 8 * this.rotV;
    this.rotV += a * dt;
    this.rot += this.rotV * dt;
    this.quiver += ((this.tickling ? 1 : this.active ? 0.4 : 0) - this.quiver) * damp(12, dt);
  }

  draw(g: CanvasRenderingContext2D) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss();
    const sprite = this.cache.get('feather', unitCss * dpr, BOX, drawFeather);
    h.toScreen(h.ptr.x, h.ptr.y, this.scr);
    const p = this.pl;
    p.x = this.scr.x;
    p.y = this.scr.y;
    p.ang = this.rot + Math.sin(h.time * 34) * 0.16 * this.quiver;
    p.flip = 1;
    p.scale = h.appear;
    // brushing squash while tickling
    const sq = 1 - 0.08 * this.quiver * (0.5 + 0.5 * Math.sin(h.time * 34));
    p.axis = p.ang + Math.PI / 2; p.along = sq; p.perp = 1;
    blit(g, sprite, p, dpr, unitCss);
    localToScreen(p, 0, LEN - 0.12, unitCss, this.pt);
    h.drawFist(g, this.pt.x, this.pt.y, p.ang + Math.PI / 2, Math.sin(p.ang) > 0 ? 1 : -1, p.scale * 0.9);
  }
}

export const featherTool: ToolDef = {
  info: {
    id: 'feather',
    group: 'mess',
    name: 'Feather',
    blurb: 'Tickle, tickle… no damage, just giggles',
    howTo: {
      mouse: 'Hold the button on it and wiggle the mouse to tickle',
      touch: 'Hold your finger on it and wiggle to tickle',
    },
  },
  create: (host) => new FeatherTool(host),
  drawIcon(g, size) {
    iconFit(g, size, BOX, 0.65, (gg, u) => drawFeather(gg, u));
  },
};
