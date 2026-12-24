/**
 * A chunky yellow stun gun. Hold on the creature: crackling arcs jump from the prongs to it and
 * it gets 'zap' ticks (~10/s). Overheats after ~3 s of buzzing (meter on the side), 1 s cooldown.
 * Click = one quick, stronger zap.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import {
  OUTLINE, SpriteCache, applyPlacement, blit, boltPath, ellipse, hex, iconFit, inkCapsule, inkFill, linear,
  localToScreen, outlineW, placement, rrect, shine, strokeBolt, type Box,
} from './art';
import type { ToolController, ToolDef, ToolHost } from './types';
import { IMPACT } from './impact-tuning';

export const TASER = {
  tickInterval: 0.1,
  tickStrength: 0.07,
  quickStrength: 0.18,
  /** Seconds of continuous buzzing before it overheats, and the cooldown. */
  heatTime: 3,
  cooldown: 1,
  /** Heat lost per second while idle. */
  coolRate: 0.6,
  /** How far an arc jumps from the prongs to reach the creature (m). */
  arcReach: 0.16,
};

const C = {
  body: 0xffd23f,
  bodyLight: 0xffe98a,
  bodyShade: 0xe0a91f,
  dark: 0x3d3357,
  darkLight: 0x5e5480,
  metal: 0xb9c0cf,
  metalShade: 0x7c8598,
};

const BOX: Box = { x0: -0.08, y0: -0.3, x1: 1.04, y1: 0.8 };
const PRONG_Y = 0.085;
/** The meter window (units). */
const METER = { x0: 0.37, y0: -0.07, x1: 0.79, y1: 0.05 };
const LED = { x: 0.9, y: -0.105, r: 0.036 };

/** Taser art: prong tips at the origin pointing -x, body to the right, grip below. */
export function drawTaser(g: CanvasRenderingContext2D, unitPx: number) {
  const ow = outlineW(unitPx);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const metal = linear(g, 0, -0.03, 0, 0.03, [[0, C.metal], [1, C.metalShade]]);
  // prongs
  for (const y of [-PRONG_Y, PRONG_Y]) {
    inkCapsule(g, 0.02, y, 0.2, y, 0.022, metal, ow);
    ellipse(g, 0.015, y, 0.034, 0.034);
    inkFill(g, metal, ow * 0.8);
  }
  // grip (behind the body)
  const grip = () => {
    g.beginPath();
    g.moveTo(0.6, 0.12);
    g.lineTo(0.9, 0.12);
    g.quadraticCurveTo(0.95, 0.45, 0.94, 0.66);
    g.quadraticCurveTo(0.93, 0.76, 0.83, 0.76);
    g.lineTo(0.73, 0.76);
    g.quadraticCurveTo(0.65, 0.76, 0.66, 0.66);
    g.quadraticCurveTo(0.65, 0.4, 0.6, 0.12);
    g.closePath();
  };
  grip();
  inkFill(g, linear(g, 0.6, 0, 0.95, 0, [[0, C.darkLight], [1, C.dark]]), ow);
  g.save();
  g.strokeStyle = 'rgba(0,0,0,0.3)';
  g.lineWidth = 0.02;
  for (let y = 0.34; y < 0.7; y += 0.09) {
    g.beginPath();
    g.moveTo(0.7, y); g.lineTo(0.9, y - 0.01);
    g.stroke();
  }
  g.restore();
  // trigger + guard
  g.beginPath();
  g.moveTo(0.5, 0.16);
  g.quadraticCurveTo(0.47, 0.3, 0.55, 0.36);
  g.lineTo(0.58, 0.33);
  g.quadraticCurveTo(0.54, 0.26, 0.57, 0.16);
  g.closePath();
  inkFill(g, hex(C.dark), ow * 0.8);
  g.beginPath();
  g.moveTo(0.42, 0.16);
  g.quadraticCurveTo(0.42, 0.44, 0.64, 0.42);
  g.strokeStyle = OUTLINE;
  g.lineWidth = 0.05 + ow;
  g.stroke();
  g.strokeStyle = hex(C.dark);
  g.lineWidth = 0.05;
  g.stroke();
  // nose cap
  rrect(g, 0.14, -0.17, 0.32, 0.17, 0.07);
  inkFill(g, linear(g, 0, -0.17, 0, 0.17, [[0, C.darkLight], [1, C.dark]]), ow);
  // body
  rrect(g, 0.27, -0.215, 0.99, 0.215, 0.12);
  inkFill(g, linear(g, 0, -0.215, 0, 0.215, [[0, C.bodyLight], [0.45, C.body], [1, C.bodyShade]]), ow);
  // hazard stripes on the back end
  g.save();
  rrect(g, 0.27, -0.215, 0.99, 0.215, 0.12);
  g.clip();
  g.fillStyle = hex(C.dark);
  for (let k = 0; k < 3; k++) {
    const x = 0.84 + k * 0.075;
    g.beginPath();
    g.moveTo(x, 0.22); g.lineTo(x + 0.035, 0.22); g.lineTo(x + 0.115, -0.22); g.lineTo(x + 0.08, -0.22);
    g.closePath();
    g.fill();
  }
  g.restore();
  // meter window (inset)
  rrect(g, METER.x0, METER.y0, METER.x1, METER.y1, 0.04);
  inkFill(g, '#2a2333', ow * 0.7);
  // lightning decal under the meter
  g.beginPath();
  g.moveTo(0.52, 0.08); g.lineTo(0.47, 0.15); g.lineTo(0.53, 0.15); g.lineTo(0.49, 0.2);
  g.strokeStyle = hex(C.dark);
  g.lineWidth = 0.025;
  g.stroke();
  // LED socket
  ellipse(g, LED.x, LED.y, LED.r + 0.012, LED.r + 0.012);
  inkFill(g, hex(C.dark), ow * 0.6);
  shine(g, 0.04, 0.6, () => { g.moveTo(0.36, -0.15); g.lineTo(0.8, -0.15); });
  shine(g, 0.03, 0.4, () => { g.moveTo(0.18, -0.11); g.lineTo(0.18, -0.05); });
}

const BOLT_JOINTS = 6;

class TaserTool implements ToolController {
  readonly id = 'taser' as const;
  readonly holdUse = true;
  readonly sweeps = false;
  readonly ownSwing = false;
  readonly effects = false;

  private readonly h: ToolHost;
  private readonly cache = new SpriteCache(2);
  private readonly pl = placement();

  private active = false;     // pressed
  private buzzing = false;    // active, not overheated (tool-start sent)
  private heat = 0;
  private overheat = 0;       // cooldown seconds left
  private tickT = 0;
  private target: Entity | null = null;
  private readonly contact = new THREE.Vector3();
  private hasContact = false;
  private boltT = 0;
  private readonly seeds = new Float32Array(BOLT_JOINTS * 4 + 40);
  private flash = 0;
  private smokeT = 0;

  private side = 1;
  private flipDraw = 1;
  private ang = 0.18;

  private readonly tip = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly pt = { x: 0, y: 0 };
  private readonly pt2 = { x: 0, y: 0 };

  constructor(host: ToolHost) {
    this.h = host;
    this.reseed();
  }

  get busy() { return this.active; }
  get anchor(): THREE.Vector3 { return this.tip; }

  equip() {
    this.pickSide(true);
    this.flipDraw = this.side;
  }

  reset() {
    this.active = false;
    this.stopBuzz();
  }

  grabStart() { /* */ }
  grabEnd() { /* */ }
  swipeHit() { return false; }

  tap(point: THREE.Vector3, entity: Entity | null) {
    // (holdUse: taps come as useStart + useEnd)
    this.useStart(point, entity);
    this.useEnd();
  }

  useStart(_point: THREE.Vector3, entity: Entity | null) {
    this.active = true;
    this.target = entity;
    if (this.overheat > 0) return; // fizzles until it cools
    this.startBuzz();
    // the first touch is a quick, stronger zap
    if (this.findContact()) {
      this.zap(TASER.quickStrength, { shake: 0.6, hitStop: 0.3, burst: 'spark', burstIfIgnored: true, quiet: true, impact: () => IMPACT.taserFirstTouch() });
      this.flash = 1;
    }
    this.tickT = 0;
  }

  useEnd() {
    this.active = false;
    this.stopBuzz();
  }

  private startBuzz() {
    if (this.buzzing) return;
    this.buzzing = true;
    this.h.emit('tool-start', this.h.ptr, 0);
  }

  private stopBuzz() {
    if (!this.buzzing) return;
    this.buzzing = false;
    this.hasContact = false;
    this.h.emit('tool-stop', this.h.ptr, 0);
  }

  private pickSide(force: boolean) {
    const b = getRoomBounds();
    const mid = (b.left + b.right) / 2 + (b.right - b.left) * 0.18;
    const x = this.h.ptr.x;
    if (force) this.side = x < mid ? 1 : -1;
    else if (this.side === 1 && x > mid + 0.15) this.side = -1;
    else if (this.side === -1 && x < mid - 0.15) this.side = 1;
  }

  /** Something hittable within arc reach of the prongs? Leaves the contact point in `contact`. */
  private findContact(): boolean {
    const h = this.h;
    const p = h.ptr;
    const pref = this.target;
    const test = (x: number, y: number) => {
      const e = h.entityAt(x, y);
      if (e) { this.target = e; this.contact.set(x, y, 0); return true; }
      return false;
    };
    if (test(p.x, p.y)) return (this.hasContact = true);
    // aim the search at the prongs' side first
    const base = this.side > 0 ? Math.PI : 0;
    for (let ring = 1; ring <= 3; ring++) {
      const r = (TASER.arcReach * ring) / 3;
      for (let k = 0; k < 12; k++) {
        const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 6);
        if (test(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r)) return (this.hasContact = true);
      }
    }
    this.target = pref;
    return (this.hasContact = false);
  }

  private zap(strength: number, juice: Parameters<ToolHost['hit']>[2]) {
    const h = this.h;
    const dir = this.tmp.copy(this.contact).sub(h.ptr);
    if (dir.lengthSq() < 1e-6) dir.set(-this.side, 0.4, 0);
    dir.y += 0.3;
    h.hit(this.target, { kind: 'zap', point: this.contact, direction: dir, speed: 1, strength }, juice);
  }

  private reseed() {
    for (let i = 0; i < this.seeds.length; i++) this.seeds[i] = Math.random() * 2 - 1;
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    const h = this.h;
    if (!this.active) this.pickSide(false);
    this.flipDraw += (this.side - this.flipDraw) * (1 - Math.exp(-20 * dt));
    this.tip.copy(h.ptr);
    const animDt = frozen ? 0 : dt;

    if (this.overheat > 0) {
      this.overheat -= dt;
      this.heat = Math.max(0, this.overheat / TASER.cooldown);
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.22;
        h.burst('dust', this.tmp.copy(h.ptr).add(new THREE.Vector3(this.side * 0.6 * h.unitWorld(), 0.12 * h.unitWorld(), 0)));
      }
      if (this.overheat <= 0) {
        this.overheat = 0;
        this.heat = 0;
        if (this.active) this.startBuzz();
      }
    } else if (this.buzzing) {
      this.heat += dt / TASER.heatTime;
      if (this.heat >= 1) {
        this.heat = 1;
        this.overheat = TASER.cooldown;
        this.smokeT = 0;
        this.stopBuzz();
        h.burst('spark', h.ptr);
      } else {
        this.findContact();
        this.tickT += animDt;
        if (this.hasContact && this.tickT >= TASER.tickInterval) {
          this.tickT = 0;
          this.zap(TASER.tickStrength, { shake: 0.25, hitStop: 0, burst: 'spark', burstIfIgnored: true, quiet: true });
        }
      }
    } else {
      this.heat = Math.max(0, this.heat - TASER.coolRate * dt);
    }
    this.boltT -= dt;
    if (this.boltT <= 0) {
      this.boltT = 0.045;
      this.reseed();
    }
    this.flash = Math.max(0, this.flash - dt * 6);
    // aim: a slight upward tilt, kicked around a little by motion; rattles while buzzing
    const want = 0.18 * this.side + Math.max(-0.3, Math.min(0.3, -h.vel.y * 0.03)) * this.side;
    this.ang += (want - this.ang) * (1 - Math.exp(-14 * dt));
  }

  draw(g: CanvasRenderingContext2D) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss();
    const sprite = this.cache.get('taser', unitCss * dpr, BOX, drawTaser);
    h.toScreen(h.ptr.x, h.ptr.y, this.scr);
    const p = this.pl;
    const jit = this.buzzing ? 1.6 : 0;
    p.x = this.scr.x + (Math.random() - 0.5) * jit;
    p.y = this.scr.y + (Math.random() - 0.5) * jit;
    p.ang = this.ang + (this.buzzing ? (Math.random() - 0.5) * 0.05 : 0);
    p.flip = this.flipDraw;
    p.scale = h.appear;
    p.axis = 0; p.along = 1; p.perp = 1;
    blit(g, sprite, p, dpr, unitCss);
    this.drawMeter(g, p, dpr);
    // the fist on the grip (wrist toward the back of the taser)
    localToScreen(p, 0.8, 0.46, unitCss, this.pt);
    h.drawFist(g, this.pt.x, this.pt.y, p.ang + Math.PI / 2 + 0.12 * this.side, -Math.sign(p.flip || 1), p.scale * 0.95);
    if (this.buzzing) this.drawArcs(g, p, unitCss, dpr);
  }

  private drawMeter(g: CanvasRenderingContext2D, p: ReturnType<typeof placement>, dpr: number) {
    applyPlacement(g, p, dpr);
    const u = this.h.unitCss();
    g.scale(u, u);
    const w = METER.x1 - METER.x0 - 0.04;
    const k = Math.min(1, this.heat);
    const blink = this.overheat > 0 && Math.sin(this.h.time * 30) > 0;
    const col = this.overheat > 0 ? (blink ? '#ff4d4d' : '#ffb3b3') : k < 0.5 ? '#6ee87a' : k < 0.8 ? '#ffd84a' : '#ff6a4d';
    if (k > 0.01) {
      g.fillStyle = col;
      rrect(g, METER.x0 + 0.02, METER.y0 + 0.025, METER.x0 + 0.02 + w * k, METER.y1 - 0.025, 0.02);
      g.fill();
    }
    // LED
    const led = this.overheat > 0 ? (blink ? '#ff4d4d' : '#7a2a2a') : this.buzzing ? '#fff27a' : '#6ee87a';
    ellipse(g, LED.x, LED.y, LED.r, LED.r);
    g.fillStyle = led;
    g.fill();
    if (this.buzzing || blink) {
      ellipse(g, LED.x, LED.y, LED.r * 2.2, LED.r * 2.2);
      g.fillStyle = this.overheat > 0 ? 'rgba(255,77,77,0.25)' : 'rgba(255,242,122,0.35)';
      g.fill();
    }
  }

  private drawArcs(g: CanvasRenderingContext2D, p: ReturnType<typeof placement>, unitCss: number, dpr: number) {
    const h = this.h;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = Math.max(0.6, Math.min(1.3, unitCss / 80)) * (1 + this.flash * 0.4);
    const a = localToScreen(p, 0.0, -PRONG_Y, unitCss, this.pt);
    const ax = a.x, ay = a.y;
    const b = localToScreen(p, 0.0, PRONG_Y, unitCss, this.pt2);
    const bx = b.x, by = b.y;
    const s = this.seeds;
    if (this.hasContact) {
      h.toScreen(this.contact.x, this.contact.y, this.scr);
      const cx = this.scr.x, cy = this.scr.y;
      const len = Math.hypot(cx - ax, cy - ay);
      const amp = Math.max(4, len * 0.22);
      g.beginPath();
      boltPath(g, ax, ay, cx, cy, s.subarray(0, BOLT_JOINTS), amp);
      boltPath(g, bx, by, cx, cy, s.subarray(BOLT_JOINTS, BOLT_JOINTS * 2), amp);
      // two little forks around the contact
      for (let f = 0; f < 2; f++) {
        const ang = s[BOLT_JOINTS * 2 + f] * Math.PI;
        const r = 7 + Math.abs(s[BOLT_JOINTS * 3 + f]) * 9;
        g.moveTo(cx, cy);
        g.lineTo(cx + Math.cos(ang) * r * 0.5 + s[f] * 3, cy + Math.sin(ang) * r * 0.5 + s[f + 2] * 3);
        g.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
      }
      // electricity crawling over it from the contact
      const R = unitCss * 0.34;
      for (let j = 0; j < 5; j++) {
        const o = BOLT_JOINTS * 4 + j * 8;
        const ang = (j / 5) * Math.PI * 2 + s[o] * 0.6;
        const r = R * (0.55 + 0.45 * Math.abs(s[o + 1]));
        boltPath(g, cx, cy, cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, s.subarray(o + 2, o + 6), r * 0.25);
      }
      strokeBolt(g, k);
      // glow + hot spot
      const glow = g.createRadialGradient(cx, cy, 0, cx, cy, R * 0.9);
      glow.addColorStop(0, 'rgba(255,250,190,0.55)');
      glow.addColorStop(1, 'rgba(160,230,255,0)');
      g.fillStyle = glow;
      g.beginPath();
      g.arc(cx, cy, R * 0.9, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.beginPath();
      g.arc(cx, cy, 3.5 * k * (1 + this.flash), 0, Math.PI * 2);
      g.fill();
    } else {
      // a crackle bridging the prongs
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      const fx = Math.cos(p.ang) * -Math.sign(p.flip || 1), fy = Math.sin(p.ang) * -Math.sign(p.flip || 1);
      const bulge = unitCss * 0.1;
      g.beginPath();
      boltPath(g, ax, ay, mx + fx * bulge, my + fy * bulge, s.subarray(0, 3), 3);
      boltPath(g, mx + fx * bulge, my + fy * bulge, bx, by, s.subarray(3, 6), 3);
      strokeBolt(g, k * 0.7);
    }
  }
}

export const taserTool: ToolDef = {
  info: {
    id: 'taser',
    group: 'mess',
    name: 'Taser',
    blurb: 'Bzzzt! Hold to keep it buzzing (it overheats)',
    howTo: {
      mouse: 'Hold the button on it to zap · click for a quick jolt · watch the heat meter',
      touch: 'Hold your finger on it to zap · tap for a quick jolt · watch the heat meter',
    },
  },
  create: (host) => new TaserTool(host),
  drawIcon(g, size) {
    iconFit(g, size, { ...BOX, x0: -0.34 }, -0.12, (gg, u) => {
      drawTaser(gg, u);
      // a crackle in front of the prongs
      gg.beginPath();
      gg.moveTo(-0.03, -PRONG_Y);
      gg.lineTo(-0.2, -0.06);
      gg.lineTo(-0.12, 0.0);
      gg.lineTo(-0.28, 0.035);
      gg.lineTo(-0.03, PRONG_Y);
      gg.lineJoin = 'round';
      gg.lineCap = 'round';
      gg.strokeStyle = OUTLINE;
      gg.lineWidth = 0.085;
      gg.stroke();
      gg.strokeStyle = '#ffe45c';
      gg.lineWidth = 0.05;
      gg.stroke();
      gg.strokeStyle = '#ffffff';
      gg.lineWidth = 0.018;
      gg.stroke();
    });
  },
};
