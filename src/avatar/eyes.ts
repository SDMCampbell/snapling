/**
 * 2D googly eyes: flat discs (dark rim, white sclera, black pupil, catch-light) whose pupils roll
 * around with spring physics (they lag behind body acceleration, so the eyes jiggle when the
 * creature moves), blinking lids, and per-mood looks (dizzy swirl, scared jitter, happy squint,
 * sleep, hurt squeeze, angry glare + brows, KO X-eyes, tased wide-eyed, pan-bonk spirals, tickled ^^,
 * soggy droop). Beating wear: one eye swells half shut at
 * mid damage, and the eyes go crooked at high damage.
 * The eyes ride the deforming lattice: every frame the avatar hands each eye a world position, a
 * local rotation and a local scale taken from the bilinear skin at the eye's pixel.
 */
import * as THREE from 'three';
import type { VoxelModel } from '../core/contracts';
import { pixelAt, pixelBounds, type Pixels } from './lattice';

export type EyeMode = 'normal' | 'dizzy' | 'scared' | 'happy' | 'sleep' | 'hurt' | 'angry' | 'ko'
  | 'shocked'  // tased: wide open, tiny pupils whizzing round
  | 'spiral'   // bonked with the pan: hypno spirals
  | 'giggle'   // tickled: happy ^^ eyes
  | 'soggy';   // soaked: droopy, sulky, looking down

export interface EyeAnchors {
  /** Pixel-space eye centers; left = the creature's left = viewer's right (+X). */
  left: THREE.Vector2;
  right: THREE.Vector2;
  /** Eye radius in pixels. */
  radiusPx: number;
}

/** Eye placement from meta.eyeHint, else the upper part of the silhouette. */
export function computeEyeAnchors(model: VoxelModel, p: Pixels): EyeAnchors {
  const hint = model.meta.eyeHint;
  if (hint) {
    const l = new THREE.Vector2(hint.left.x, hint.left.y);
    const r = new THREE.Vector2(hint.right.x, hint.right.y);
    const sep = l.distanceTo(r);
    if (sep > 0.5) return { left: l, right: r, radiusPx: Math.max(1.3, Math.min(5, sep * 0.36)) };
  }
  const b = pixelBounds(p)!;
  const H = b[3] - b[1] + 1;
  for (let attempt = 0; attempt < 12; attempt++) {
    const y = Math.min(b[3], Math.max(b[1], Math.round(b[1] + H * (0.7 - attempt * 0.04))));
    let x0 = Infinity, x1 = -1;
    for (let x = 0; x < p.w; x++) if (pixelAt(p, x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    if (x1 < 0) continue;
    const W = x1 - x0 + 1;
    const rPx = Math.max(1.3, Math.min(5, W * 0.13, H * 0.14));
    const cx = (x0 + x1 + 1) / 2;
    const half = Math.max(rPx * 1.15, W * 0.2);
    if (!pixelAt(p, Math.floor(cx - half), y) || !pixelAt(p, Math.floor(cx + half - 1e-3), y)) continue;
    const top = Math.min(y + 0.5, b[3] + 1 - rPx * 0.9);
    return { left: new THREE.Vector2(cx + half, top), right: new THREE.Vector2(cx - half, top), radiusPx: rPx };
  }
  const cx = (b[0] + b[2] + 1) / 2, y = b[1] + H * 0.7;
  return { left: new THREE.Vector2(cx + 2, y), right: new THREE.Vector2(cx - 2, y), radiusPx: 1.5 };
}

const DISC = new THREE.CircleGeometry(1, 28);
const BAR = new THREE.PlaneGeometry(1, 1);
/** A flat Archimedean spiral ribbon (unit radius), for the bonked hypno eyes. */
const SPIRAL = (() => {
  const turns = 2.4, seg = 90, w = 0.075;
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, a = t * turns * Math.PI * 2, rr = 0.08 + 0.82 * t;
    const c = Math.cos(a), sn = Math.sin(a);
    pos.push(c * (rr - w), sn * (rr - w), 0, c * (rr + w), sn * (rr + w), 0);
    if (i < seg) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
})();

// layer depths inside an eye (meters toward the viewer)
const Z_RIM = 0, Z_SCLERA = 0.0005, Z_PUPIL = 0.001, Z_SHINE = 0.0015, Z_INK = 0.002;

class Eye {
  readonly root = new THREE.Group();
  readonly lid = new THREE.Group();
  readonly rim: THREE.Mesh;
  readonly sclera: THREE.Mesh;
  readonly pupil: THREE.Mesh;
  readonly shine: THREE.Mesh;
  readonly scleraMat: THREE.MeshBasicMaterial;
  /** KO "X" (two crossed bars) and the angry brow. */
  readonly x = new THREE.Group();
  readonly brow: THREE.Mesh;
  /** Pan-bonk hypno spiral and the tickled ^^ caret. */
  readonly spiral: THREE.Mesh;
  readonly caret = new THREE.Group();
  p = new THREE.Vector2();     // pupil offset (units of radius)
  pv = new THREE.Vector2();
  constructor(r: number, pupilMat: THREE.Material, shineMat: THREE.Material, inkMat: THREE.Material) {
    this.scleraMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.rim = new THREE.Mesh(DISC, inkMat);
    this.rim.scale.setScalar(r * 1.16);
    this.rim.position.z = Z_RIM;
    this.sclera = new THREE.Mesh(DISC, this.scleraMat);
    this.sclera.scale.setScalar(r);
    this.sclera.position.z = Z_SCLERA;
    this.pupil = new THREE.Mesh(DISC, pupilMat);
    this.shine = new THREE.Mesh(DISC, shineMat);
    this.shine.scale.setScalar(r * 0.16);
    this.shine.position.set(-r * 0.32, r * 0.36, Z_SHINE);
    this.lid.add(this.rim, this.sclera, this.pupil, this.shine);
    this.root.add(this.lid);
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      const bar = new THREE.Mesh(BAR, inkMat);
      bar.scale.set(r * 1.7, r * 0.34, 1);
      bar.rotation.z = a;
      this.x.add(bar);
    }
    this.x.position.z = Z_INK;
    this.x.visible = false;
    this.brow = new THREE.Mesh(BAR, inkMat);
    this.brow.scale.set(r * 1.6, r * 0.36, 1);
    this.brow.visible = false;
    this.spiral = new THREE.Mesh(SPIRAL, inkMat);
    this.spiral.scale.setScalar(r * 0.95);
    this.spiral.position.z = Z_INK;
    this.spiral.visible = false;
    this.lid.add(this.spiral);
    for (const sgn of [-1, 1]) {
      const bar = new THREE.Mesh(BAR, inkMat);
      bar.scale.set(r * 1.0, r * 0.32, 1);
      bar.rotation.z = -sgn * 0.78;
      bar.position.set(sgn * r * 0.34, 0, 0);
      this.caret.add(bar);
    }
    this.caret.position.z = Z_INK;
    this.caret.visible = false;
    this.root.add(this.x, this.brow, this.caret);
  }
}

const DARK = new THREE.Color(0x2b1e33);
const WHITE = new THREE.Color(0xffffff);
const SWOLLEN = new THREE.Color(0xd98fae);

export interface EyeFrame {
  /** World position of the eye center. */
  pos: THREE.Vector3;
  /** Local rotation of the skin at the eye (rad, CCW). */
  angle: number;
  /** Local scale of the skin at the eye (x, y in the eye's frame). */
  sx: number;
  sy: number;
}

export class GooglyEyes {
  readonly group = new THREE.Group();
  readonly eyes: [Eye, Eye];
  private readonly pupilMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
  private readonly shineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly inkMat = new THREE.MeshBasicMaterial({ color: DARK });
  private squeezeT = 0;
  /** 0 fresh .. 1 KO: drives the swollen / crooked wear. */
  damage = 0;
  private blinkT = 0;
  private nextBlink = 2;
  private closed = 0;           // 0 open .. 1 closed
  private jitterT = 0;
  private readonly jitter = new THREE.Vector2();
  private readonly tmp = new THREE.Vector3();
  mode: EyeMode = 'normal';
  readonly r: number;

  constructor(radius: number) {
    this.r = radius;
    this.eyes = [new Eye(radius, this.pupilMat, this.shineMat, this.inkMat), new Eye(radius, this.pupilMat, this.shineMat, this.inkMat)];
    this.group.add(this.eyes[0].root, this.eyes[1].root);
  }

  /** Force a blink now. */
  blink(): void { this.blinkT = 0.14; }
  /** Squeeze shut for a moment (flinch from a hit). */
  flinch(strength: number): void { this.squeezeT = Math.max(this.squeezeT, 0.12 + 0.3 * strength); }

  /**
   * @param look world point to look at, or null (straight ahead)
   * @param bodyAccel world COM acceleration (pupils lag behind it)
   */
  update(dt: number, time: number, frames: [EyeFrame, EyeFrame], look: THREE.Vector3 | null, bodyAccel: THREE.Vector3): void {
    // --- blinking / lids ---
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.mode !== 'sleep') {
      this.blinkT = 0.14;
      this.nextBlink = Math.max(0.3, 1.8 + Math.random() * 4 - (Math.random() < 0.2 ? 1.5 : 0));
    }
    let lidTarget = 0;
    if (this.blinkT > 0) { this.blinkT -= dt; lidTarget = 1; }
    if (this.squeezeT > 0) { this.squeezeT -= dt; lidTarget = 1; }
    const mode = this.mode;
    if (mode === 'shocked') lidTarget = 0; // can't blink while being tased
    else if (mode === 'soggy') lidTarget = Math.max(lidTarget, 0.5);
    if (this.mode === 'sleep' || this.mode === 'hurt') lidTarget = 1;
    else if (this.mode === 'happy') lidTarget = Math.max(lidTarget, 0.45);
    else if (this.mode === 'dizzy') lidTarget = Math.max(lidTarget, 0.2);
    else if (this.mode === 'angry') lidTarget = Math.max(lidTarget, 0.42);
    else if (this.mode === 'ko') lidTarget = 0;
    const speed = this.mode === 'sleep' ? 3 : 30;
    const ko = this.mode === 'ko';
    const swell = Math.max(0, Math.min(1, (this.damage - 0.4) / 0.25));
    const crook = Math.max(0, Math.min(1, (this.damage - 0.7) / 0.25));
    this.closed += (lidTarget - this.closed) * Math.min(1, speed * dt);

    this.jitterT -= dt;
    if (this.jitterT <= 0) { this.jitterT = 0.06; this.jitter.set(Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5); }

    const r = this.r;
    for (let e = 0; e < 2; e++) {
      const eye = this.eyes[e];
      const f = frames[e];
      const cs = Math.cos(f.angle), sn = Math.sin(f.angle);
      eye.root.position.set(f.pos.x, f.pos.y, 0.012 + e * 0.004);
      eye.root.rotation.z = f.angle;
      const wide = mode === 'shocked' ? 1.22 : 1;
      eye.root.scale.set(f.sx * wide, f.sy * wide, 1);
      if (mode === 'shocked') { eye.root.position.x += this.jitter.x * r * 0.25; eye.root.position.y += this.jitter.y * r * 0.25; }
      // crooked at high damage: the creature's left eye slides down and tilts
      if (e === 0 && crook > 0) {
        eye.root.position.x += (sn * 0.35 + cs * 0.15) * r * crook;
        eye.root.position.y += (-cs * 0.35 + sn * 0.15) * r * crook;
        eye.root.rotation.z += 0.45 * crook;
      }

      // --- pupil target (eye frame) ---
      const maxR = this.mode === 'scared' ? 0.5 : 0.42;
      let tx = 0, ty = 0;
      if (this.mode === 'dizzy') {
        const a = time * 9 * (e === 0 ? 1 : -1);
        tx = Math.cos(a) * maxR * 0.85; ty = Math.sin(a) * maxR * 0.85;
      } else if (mode === 'shocked') {
        const a = time * 26 * (e === 0 ? 1 : -1);
        tx = Math.cos(a) * maxR * 0.9; ty = Math.sin(a) * maxR * 0.9;
      } else if (mode === 'soggy') {
        tx = (e === 0 ? -0.1 : 0.1); ty = -maxR * 0.9;
      } else if (look) {
        const d = this.tmp.set(look.x - eye.root.position.x, look.y - eye.root.position.y, 0);
        const lx = cs * d.x + sn * d.y, ly = -sn * d.x + cs * d.y;
        const l = Math.hypot(lx, ly);
        const k = Math.min(1, l / (r * 3)) * maxR * 1.3 / (l || 1);
        tx = lx * k; ty = ly * k;
      }
      if (this.mode === 'scared') { tx += this.jitter.x * 0.4; ty += this.jitter.y * 0.4; }
      if (this.mode === 'happy') ty += 0.12;
      // body acceleration in eye space (pupils lag behind = googly); gravity pulls them down a bit
      const ax = cs * bodyAccel.x + sn * bodyAccel.y, ay = -sn * bodyAccel.x + cs * bodyAccel.y;
      const gx = sn, gy = cs; // world up in eye space
      const K = this.mode === 'dizzy' ? 60 : mode === 'shocked' ? 400 : 140, D = mode === 'shocked' ? 16 : 9;
      eye.pv.x += (K * (tx - eye.p.x) - D * eye.pv.x - (ax + gx * 4) * 0.9) * dt;
      eye.pv.y += (K * (ty - eye.p.y) - D * eye.pv.y - (ay + gy * 4) * 0.9) * dt;
      eye.p.x += eye.pv.x * dt; eye.p.y += eye.pv.y * dt;
      const pl = eye.p.length();
      if (pl > maxR) {
        eye.p.multiplyScalar(maxR / pl);
        const nx = eye.p.x / maxR, ny = eye.p.y / maxR;
        const vn = eye.pv.x * nx + eye.pv.y * ny;
        if (vn > 0) { eye.pv.x -= 1.4 * vn * nx; eye.pv.y -= 1.4 * vn * ny; }
      }
      if (!Number.isFinite(eye.p.x + eye.p.y)) { eye.p.set(0, 0); eye.pv.set(0, 0); }

      const pr = this.mode === 'scared' ? 0.34 : mode === 'shocked' ? 0.2 : this.mode === 'happy' ? 0.5 : 0.46;
      eye.pupil.position.set(eye.p.x * r, eye.p.y * r, Z_PUPIL);
      const prr = pr * (crook > 0 ? (e === 0 ? 1 + 0.25 * crook : 1 - 0.2 * crook) : 1);
      eye.pupil.scale.setScalar(prr * r);

      // --- lid ---
      // the creature's right eye swells half shut at mid damage
      const sw = e === 1 ? swell : 0;
      const c = Math.max(this.closed, ko ? 0 : sw * 0.55);
      const grow = 1 + 0.22 * sw;
      eye.lid.scale.set(grow, Math.max(0.1, 1 - 0.9 * c) * grow, 1);
      // happy squints from below; soggy droops from above
      eye.lid.position.y = this.mode === 'happy' ? -r * 0.1 * c : mode === 'soggy' ? -r * 0.45 * c : 0;
      // angry: slanted lids (inner corners down) + brows. Inner = toward the other eye.
      const angry = this.mode === 'angry';
      const o = frames[1 - e].pos;
      const side = Math.sign(cs * (f.pos.x - o.x) + sn * (f.pos.y - o.y)) || (e === 0 ? 1 : -1);
      const slant = side * 0.32; // the outer end of each lid goes up
      eye.lid.rotation.z = angry ? slant : 0;
      eye.brow.visible = angry;
      if (angry) {
        eye.brow.position.set(0, r * 0.95, Z_INK);
        eye.brow.rotation.z = slant * 1.3;
      }
      eye.x.visible = ko;
      const spiral = mode === 'spiral' && !ko;
      eye.spiral.visible = spiral;
      if (spiral) eye.spiral.rotation.z = -time * 7 * (e === 0 ? 1 : -1);
      const caret = mode === 'giggle' && !ko;
      eye.caret.visible = caret;
      eye.lid.visible = !caret;
      if (caret) eye.caret.position.y = r * 0.06 * Math.sin(time * 18 + e);
      const hide = c > 0.75 || ko || spiral;
      eye.pupil.visible = !hide;
      eye.shine.visible = !hide;
      eye.scleraMat.color.copy(WHITE).lerp(SWOLLEN, sw * 0.6).lerp(DARK, Math.max(0, Math.min(1, (c - 0.55) / 0.3)));
    }
  }

  dispose(): void {
    this.pupilMat.dispose();
    this.shineMat.dispose();
    this.inkMat.dispose();
    for (const e of this.eyes) e.scleraMat.dispose();
  }
}
