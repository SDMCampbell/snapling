/**
 * A wet towel held by one corner: a verlet rope trailing behind the cursor. Swipe = towel snap:
 * when the tip whips through the creature fast enough it lands a 'whip' (crack!). Dragging the
 * soggy towel over it wets it a little ('splash' ticks). It drips.
 */
import * as THREE from 'three';
import type { Entity } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { OUTLINE, clamp01, hex, iconFit, mixHex, type Box } from './art';
import type { ToolController, ToolDef, ToolHost } from './types';

export const RAG = {
  nodes: 13,
  /** Towel length and width (units). */
  length: 1.9,
  width: 0.5,
  tipWidth: 0.44,
  gravity: -9,
  damping: 0.988,
  iterations: 7,
  substeps: 3,
  /** Tip speed (m/s) for a whip, and for full strength; the crack (whoosh) above crackSpeed. */
  whipMin: 2.9,
  whipFull: 12,
  whipMinStrength: 0.3,
  crackSpeed: 7.5,
  cooldown: 0.22,
  wetInterval: 0.33,
  wetStrength: 0.025,
};

const C = {
  towel: 0x45c79b,
  towelLight: 0x7fe0bf,
  towelShade: 0x2c9a78,
  stripe: 0xfff3e0,
  stripe2: 0xff7aa8,
  drop: 0x6cc6ff,
};

interface Drip { x: number; y: number; vy: number; landY: number }

class RagTool implements ToolController {
  readonly id = 'rag' as const;
  readonly holdUse = false;
  readonly sweeps = false;
  readonly ownSwing = true;
  readonly dragSwings = true;

  private readonly h: ToolHost;
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly ox: Float32Array;
  private readonly oy: Float32Array;
  private placed = false;
  private tipSpeed = 0;
  private readonly tipVel = new THREE.Vector3();
  private readonly cool = new Map<Entity, number>();
  private crackArmed = true;
  private crackT = -1;
  private readonly crackAt = new THREE.Vector2();
  private wetT = 0;
  private readonly drips: Drip[] = [];
  private dripT = 0.5;
  private readonly tip = new THREE.Vector3();

  private readonly tmp = new THREE.Vector3();
  private readonly scr = new THREE.Vector2();
  private readonly sx: Float32Array;
  private readonly sy: Float32Array;

  constructor(host: ToolHost) {
    this.h = host;
    const n = RAG.nodes;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.ox = new Float32Array(n);
    this.oy = new Float32Array(n);
    this.sx = new Float32Array(n);
    this.sy = new Float32Array(n);
  }

  get busy() { return this.tipSpeed > 2.5; }
  get effects() { return this.drips.length > 0; }
  get anchor(): THREE.Vector3 { return this.tip; }

  private seg() { return (RAG.length * this.h.unitWorld()) / (RAG.nodes - 1); }

  /** Hang the towel straight down from the pointer. */
  private place() {
    const p = this.h.ptr;
    const s = this.seg();
    const b = getRoomBounds();
    for (let i = 0; i < RAG.nodes; i++) {
      this.px[i] = this.ox[i] = p.x + i * 0.002;
      this.py[i] = this.oy[i] = Math.max(b.floor + 0.015, p.y - i * s);
    }
    this.placed = true;
  }

  equip() {
    this.place();
    this.cool.clear();
  }
  reset() { /* */ }
  grabStart() { /* */ }
  grabEnd() { /* */ }
  useStart() { /* */ }
  useEnd() { /* */ }
  swipeHit() { return false; }

  /** Click: a little flick of the towel (the snap comes from swiping). */
  tap(point: THREE.Vector3) {
    const n = RAG.nodes;
    for (let i = 1; i < n; i++) {
      const k = i / (n - 1);
      this.ox[i] = this.px[i] + 0.012 * k;
      this.oy[i] = this.py[i] - 0.04 * k;
    }
    this.h.emit('whiff', point, 1);
  }

  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    if (!this.placed) this.place();
    const h = this.h;
    this.updateDrips(dt);
    if (frozen) return;
    const n = RAG.nodes;
    const seg = this.seg();
    const b = getRoomBounds();
    const steps = RAG.substeps;
    const sdt = dt / steps;
    const g = RAG.gravity * sdt * sdt;
    const p = h.ptr;
    const x0 = this.px[0], y0 = this.py[0];
    let tvx = 0, tvy = 0;
    for (let s = 1; s <= steps; s++) {
      // pin the corner to the pointer (interpolated across substeps)
      const f = s / steps;
      this.px[0] = x0 + (p.x - x0) * f;
      this.py[0] = y0 + (p.y - y0) * f;
      this.ox[0] = this.px[0];
      this.oy[0] = this.py[0];
      for (let i = 1; i < n; i++) {
        const vx = (this.px[i] - this.ox[i]) * RAG.damping;
        const vy = (this.py[i] - this.oy[i]) * RAG.damping;
        this.ox[i] = this.px[i];
        this.oy[i] = this.py[i];
        this.px[i] += vx;
        this.py[i] += vy + g;
      }
      for (let it = 0; it < RAG.iterations; it++) {
        for (let i = 0; i < n - 1; i++) {
          const dx = this.px[i + 1] - this.px[i], dy = this.py[i + 1] - this.py[i];
          const d = Math.hypot(dx, dy) || 1e-6;
          const diff = (d - seg) / d;
          if (i === 0) {
            this.px[1] -= dx * diff;
            this.py[1] -= dy * diff;
          } else {
            this.px[i] += dx * diff * 0.5;
            this.py[i] += dy * diff * 0.5;
            this.px[i + 1] -= dx * diff * 0.5;
            this.py[i + 1] -= dy * diff * 0.5;
          }
        }
        // the floor and walls
        for (let i = 1; i < n; i++) {
          if (this.py[i] < b.floor + 0.015) {
            this.py[i] = b.floor + 0.015;
            this.ox[i] = this.px[i] - (this.px[i] - this.ox[i]) * 0.6; // floor friction
          }
          if (this.px[i] < b.left + 0.01) this.px[i] = b.left + 0.01;
          else if (this.px[i] > b.right - 0.01) this.px[i] = b.right - 0.01;
        }
      }
      tvx = (this.px[n - 1] - this.ox[n - 1]) / sdt;
      tvy = (this.py[n - 1] - this.oy[n - 1]) / sdt;
    }
    this.tipVel.set(tvx, tvy, 0);
    this.tipSpeed = Math.hypot(tvx, tvy);
    this.tip.set(this.px[n - 1], this.py[n - 1], 0);

    // crack (whoosh)
    const active = h.down && !h.gripping;
    if (this.crackArmed && active && this.tipSpeed > RAG.crackSpeed) {
      this.crackArmed = false;
      this.crackT = 0;
      h.toScreen(this.tip.x, this.tip.y, this.scr);
      this.crackAt.copy(this.scr);
      h.emit('swing', this.tip, this.tipSpeed);
    } else if (this.tipSpeed < 4) this.crackArmed = true;
    if (this.crackT >= 0) {
      this.crackT += dt;
      if (this.crackT > 0.1) this.crackT = -1;
    }

    for (const [e, t] of this.cool) {
      const left = t - dt;
      if (left <= 0) this.cool.delete(e);
      else this.cool.set(e, left);
    }
    if (active) this.collide(dt);
  }

  private collide(dt: number) {
    const h = this.h;
    const n = RAG.nodes;
    // the snap: the last few nodes moving fast through it
    for (let i = n - 1; i >= n - 3; i--) {
      const e = h.entityAt(this.px[i], this.py[i]);
      if (!e || this.cool.has(e)) continue;
      const vx = (this.px[i] - this.ox[i]) / (dt / RAG.substeps);
      const vy = (this.py[i] - this.oy[i]) / (dt / RAG.substeps);
      const speed = Math.max(Math.hypot(vx, vy), this.tipSpeed * (i === n - 1 ? 1 : 0.8));
      if (speed < RAG.whipMin) continue;
      const strength = RAG.whipMinStrength + (1 - RAG.whipMinStrength) * clamp01((speed - RAG.whipMin) / (RAG.whipFull - RAG.whipMin));
      const dir = this.tmp.set(vx, vy, 0);
      if (dir.lengthSq() < 1e-6) dir.copy(this.tipVel);
      dir.normalize();
      dir.y += 0.2;
      h.hit(e, { kind: 'whip', point: new THREE.Vector3(this.px[i], this.py[i], 0), direction: dir, speed, strength },
        { shake: 0.6, hitStop: 0.7, burst: 'impact', burstAhead: 0.03 });
      this.cool.set(e, RAG.cooldown);
      this.crackT = 0;
      h.toScreen(this.px[i], this.py[i], this.scr);
      this.crackAt.copy(this.scr);
      return;
    }
    // soggy contact: dragging the towel over it wets it
    this.wetT -= dt;
    if (this.wetT > 0) return;
    for (let i = 2; i < n; i += 2) {
      const e = h.entityAt(this.px[i], this.py[i]);
      if (!e) continue;
      this.wetT = RAG.wetInterval;
      h.hit(e, {
        kind: 'splash', point: new THREE.Vector3(this.px[i], this.py[i], 0), direction: new THREE.Vector3(0, -1, 0),
        speed: 0.5, strength: RAG.wetStrength,
      }, { shake: 0, hitStop: 0, burst: 'splash', burstAhead: 0, burstIfIgnored: true, quiet: true });
      return;
    }
  }

  private updateDrips(dt: number) {
    const b = getRoomBounds();
    this.dripT -= dt;
    if (this.dripT <= 0 && this.placed) {
      this.dripT = 0.35 + Math.random() * 0.5;
      const i = 3 + Math.floor(Math.random() * (RAG.nodes - 3));
      this.drips.push({ x: this.px[i], y: this.py[i] - 0.02, vy: 0, landY: b.floor - 0.03 - Math.random() * 0.1 });
    }
    for (let i = this.drips.length - 1; i >= 0; i--) {
      const d = this.drips[i];
      d.vy -= 9 * dt;
      d.y += d.vy * dt;
      if (d.y < d.landY) {
        if (Math.random() < 0.35) this.h.puddle(d.x, d.landY, 0.08 + Math.random() * 0.06);
        this.drips[i] = this.drips[this.drips.length - 1];
        this.drips.pop();
      }
    }
  }

  draw(g: CanvasRenderingContext2D) {
    const h = this.h;
    const dpr = h.dpr;
    const unitCss = h.unitCss();
    const n = RAG.nodes;
    for (let i = 0; i < n; i++) {
      h.toScreen(this.px[i], this.py[i], this.scr);
      this.sx[i] = this.scr.x;
      this.sy[i] = this.scr.y;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawDrips(g, unitCss);
    drawTowelStrip(g, this.sx, this.sy, unitCss, h.appear);
    // the fist pinching the top corner
    const ang = Math.atan2(this.sy[1] - this.sy[0], this.sx[1] - this.sx[0]);
    h.drawFist(g, this.sx[0], this.sy[0], ang, Math.cos(ang) >= 0 ? -1 : 1, h.appear);
    if (this.crackT >= 0) this.drawCrack(g, dpr);
  }

  private drawDrips(g: CanvasRenderingContext2D, unitCss: number) {
    if (this.drips.length === 0) return;
    const h = this.h;
    const r = Math.max(2, unitCss * 0.035);
    for (const d of this.drips) {
      h.toScreen(d.x, d.y, this.scr);
      g.beginPath();
      g.moveTo(this.scr.x, this.scr.y - r * 2.2);
      g.quadraticCurveTo(this.scr.x + r, this.scr.y - r * 0.4, this.scr.x + r, this.scr.y + r * 0.2);
      g.arc(this.scr.x, this.scr.y + r * 0.2, r, 0, Math.PI);
      g.quadraticCurveTo(this.scr.x - r, this.scr.y - r * 0.4, this.scr.x, this.scr.y - r * 2.2);
      g.lineWidth = 2.4;
      g.strokeStyle = OUTLINE;
      g.stroke();
      g.fillStyle = hex(C.drop);
      g.fill();
    }
  }

  private drawCrack(g: CanvasRenderingContext2D, dpr: number) {
    const k = 1 - this.crackT / 0.1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = 'round';
    const x = this.crackAt.x, y = this.crackAt.y;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const r0 = 6 + (1 - k) * 10, r1 = r0 + 10 * k + 4;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      g.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
      g.strokeStyle = OUTLINE;
      g.lineWidth = 5;
      g.stroke();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 2.6;
      g.stroke();
    }
  }
}

/**
 * The towel as a ribbon along screen points (sx, sy): outline, fold shading per segment, two
 * stripes near the end, a fringe, wet glints. Shared by the cursor and the icon.
 */
export function drawTowelStrip(g: CanvasRenderingContext2D, sx: ArrayLike<number>, sy: ArrayLike<number>, unitCss: number, scale = 1) {
  const n = sx.length;
  if (n < 2) return;
  const L: number[] = [], R: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let tx = sx[b] - sx[a], ty = sy[b] - sy[a];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    const w = unitCss * scale * (RAG.width + (RAG.tipWidth - RAG.width) * (i / (n - 1))) * 0.5;
    // a gentle twist: the ribbon narrows where it folds
    const twist = 0.88 + 0.12 * Math.cos(i * 0.9);
    L.push(sx[i] - ty * w * twist, sy[i] + tx * w * twist);
    R.push(sx[i] + ty * w * twist, sy[i] - tx * w * twist);
  }
  const outline = () => {
    g.beginPath();
    g.moveTo(L[0], L[1]);
    for (let i = 1; i < n; i++) g.lineTo(L[i * 2], L[i * 2 + 1]);
    for (let i = n - 1; i >= 0; i--) g.lineTo(R[i * 2], R[i * 2 + 1]);
    g.closePath();
  };
  g.lineJoin = 'round';
  g.lineCap = 'round';
  outline();
  g.lineWidth = Math.max(3.2, unitCss * 0.068);
  g.strokeStyle = OUTLINE;
  g.stroke();
  g.fillStyle = hex(C.towel);
  g.fill();
  // folds: shade each segment by how it faces the light
  for (let i = 0; i < n - 1; i++) {
    const dx = sx[i + 1] - sx[i], dy = sy[i + 1] - sy[i];
    const lit = Math.cos(Math.atan2(dy, dx) * 2 + i * 0.9);
    const stripe = i === n - 3 || i === 1;
    const stripe2 = i === n - 4 || i === 2;
    let col = lit > 0 ? mixHex(C.towel, C.towelLight, lit * 0.7) : mixHex(C.towel, C.towelShade, -lit * 0.7);
    if (stripe) col = mixHex(C.stripe, C.towelShade, lit < 0 ? -lit * 0.25 : 0);
    if (stripe2) col = mixHex(C.stripe2, C.towelShade, lit < 0 ? -lit * 0.25 : 0);
    g.beginPath();
    g.moveTo(L[i * 2], L[i * 2 + 1]);
    g.lineTo(L[i * 2 + 2], L[i * 2 + 3]);
    g.lineTo(R[i * 2 + 2], R[i * 2 + 3]);
    g.lineTo(R[i * 2], R[i * 2 + 1]);
    g.closePath();
    g.fillStyle = hex(col);
    g.fill();
    g.strokeStyle = hex(col);
    g.lineWidth = 1;
    g.stroke();
  }
  // soggy patches
  g.fillStyle = 'rgba(20,96,74,0.22)';
  for (let i = 3; i < n - 4; i += 3) {
    const cx = (L[i * 2] + R[i * 2]) / 2 + (R[i * 2] - L[i * 2]) * 0.15, cy = (L[i * 2 + 1] + R[i * 2 + 1]) / 2;
    g.beginPath();
    g.ellipse(cx, cy, unitCss * scale * 0.09, unitCss * scale * 0.06, i, 0, Math.PI * 2);
    g.fill();
  }
  // fold creases
  g.strokeStyle = 'rgba(31,110,86,0.55)';
  g.lineWidth = Math.max(1.2, unitCss * 0.02);
  g.beginPath();
  for (let i = 2; i < n - 1; i += 3) {
    g.moveTo(L[i * 2], L[i * 2 + 1]);
    g.lineTo(R[i * 2], R[i * 2 + 1]);
  }
  g.stroke();
  // wet glints along one edge
  g.strokeStyle = 'rgba(255,255,255,0.65)';
  g.lineWidth = Math.max(1.5, unitCss * 0.03);
  g.beginPath();
  for (let i = 1; i < n - 2; i += 2) {
    const mx = L[i * 2] * 0.7 + R[i * 2] * 0.3, my = L[i * 2 + 1] * 0.7 + R[i * 2 + 1] * 0.3;
    const nx = L[i * 2 + 2] * 0.7 + R[i * 2 + 2] * 0.3, ny = L[i * 2 + 3] * 0.7 + R[i * 2 + 3] * 0.3;
    g.moveTo(mx, my);
    g.lineTo(mx + (nx - mx) * 0.5, my + (ny - my) * 0.5);
  }
  g.stroke();
  // re-stroke the outline crisply over the shading
  outline();
  g.lineWidth = Math.max(1.6, unitCss * 0.034);
  g.strokeStyle = OUTLINE;
  g.stroke();
  // fringe at the end
  const ex = sx[n - 1] - sx[n - 2], ey = sy[n - 1] - sy[n - 2];
  const el = Math.hypot(ex, ey) || 1;
  const fx = ex / el, fy = ey / el;
  const fl = unitCss * scale * 0.09;
  g.lineWidth = Math.max(2, unitCss * 0.036);
  for (let k = 0; k <= 4; k++) {
    const t = k / 4;
    const x = L[(n - 1) * 2] + (R[(n - 1) * 2] - L[(n - 1) * 2]) * t;
    const y = L[(n - 1) * 2 + 1] + (R[(n - 1) * 2 + 1] - L[(n - 1) * 2 + 1]) * t;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + fx * fl, y + fy * fl);
    g.strokeStyle = OUTLINE;
    g.stroke();
  }
}

const ICON_BOX: Box = { x0: -0.25, y0: -0.2, x1: 1.65, y1: 1.4 };

export const ragTool: ToolDef = {
  info: {
    id: 'rag',
    group: 'mess',
    name: 'Wet rag',
    blurb: 'Twist it, snap it. Crack!',
    howTo: {
      mouse: 'Drag and flick back and forth to snap the towel · the tip stings · hold to grab',
      touch: 'Swipe and flick back and forth to snap the towel · the tip stings · hold to grab',
    },
  },
  create: (host) => new RagTool(host),
  drawIcon(g, size) {
    iconFit(g, size, ICON_BOX, 0, (gg, u) => {
      // a towel hanging in an S-curve (unit space: 1 = glove unit)
      const n = 9;
      const xs: number[] = [], ys: number[] = [];
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        xs.push(0.05 + t * 1.3);
        ys.push(0.1 + Math.sin(t * Math.PI * 1.2) * 0.35 + t * 0.55);
      }
      gg.save();
      gg.scale(1 / u, 1 / u);
      drawTowelStrip(gg, xs.map((x) => x * u), ys.map((y) => y * u), u * 0.95);
      // drips
      for (const [x, y, r] of [[0.55, 1.12, 0.05], [1.05, 1.24, 0.04]] as const) {
        const X = x * u, Y = y * u, rr = r * u;
        gg.beginPath();
        gg.moveTo(X, Y - rr * 2.2);
        gg.quadraticCurveTo(X + rr, Y - rr * 0.4, X + rr, Y + rr * 0.2);
        gg.arc(X, Y + rr * 0.2, rr, 0, Math.PI);
        gg.quadraticCurveTo(X - rr, Y - rr * 0.4, X, Y - rr * 2.2);
        gg.lineWidth = Math.max(1.5, u * 0.05);
        gg.strokeStyle = OUTLINE;
        gg.stroke();
        gg.fillStyle = hex(C.drop);
        gg.fill();
      }
      gg.restore();
    });
  },
};

