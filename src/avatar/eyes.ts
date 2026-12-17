/**
 * Googly eyes: a glossy white sclera, a black pupil that rolls around inside it with spring
 * physics (it lags behind body acceleration, so the eyes jiggle when the creature moves), a fixed
 * catch-light, blinking, and per-mood behaviours (dizzy swirl, scared jitter, happy squint, sleep).
 * The eyes ride the deforming surface: the avatar feeds each frame a world position + surface
 * normal computed from the lattice.
 */
import * as THREE from 'three';
import type { VoxelModel } from '../core/contracts';
import { solidBounds } from './lattice';

export type EyeMode = 'normal' | 'dizzy' | 'scared' | 'happy' | 'sleep';

export interface EyeAnchors {
  /** Voxel-space points on the front surface. */
  left: THREE.Vector3;
  right: THREE.Vector3;
  /** Eye radius in voxels. */
  radiusVox: number;
}

/** Eye placement from meta.eyeHint, else the top-front of the silhouette. */
export function computeEyeAnchors(model: VoxelModel): EyeAnchors {
  const { x: sx, y: sy, z: sz } = model.size;
  const solid = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < sx && y < sy && z < sz && model.data[x + y * sx + z * sx * sy] !== 0;
  const frontZ = (x: number, y: number) => { for (let z = sz - 1; z >= 0; z--) if (solid(x, y, z)) return z; return -1; };

  const hint = model.meta.eyeHint;
  if (hint) {
    const l = new THREE.Vector3(hint.left.x, hint.left.y, hint.left.z);
    const r = new THREE.Vector3(hint.right.x, hint.right.y, hint.right.z);
    // Snap the hints onto the front surface (hints may be inside or in front of the body).
    for (const p of [l, r]) {
      const fz = frontZ(Math.floor(p.x), Math.floor(p.y));
      if (fz >= 0) p.z = fz + 1;
    }
    const sep = l.distanceTo(r);
    return { left: l, right: r, radiusVox: Math.max(1.2, Math.min(4.5, sep * 0.36)) };
  }

  const b = solidBounds(model)!;
  const H = b[4] - b[1] + 1;
  for (let attempt = 0; attempt < 12; attempt++) {
    const y = Math.min(b[4], Math.max(b[1], Math.round(b[1] + H * (0.7 - attempt * 0.04))));
    // Row extent at this height (any z).
    let x0 = Infinity, x1 = -1;
    for (let x = 0; x < sx; x++) for (let z = 0; z < sz; z++) if (solid(x, y, z)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); break; }
    if (x1 < 0) continue;
    const W = x1 - x0 + 1;
    const rVox = Math.max(1.3, Math.min(4.5, W * 0.13, H * 0.14));
    const cx = (x0 + x1 + 1) / 2;
    const half = Math.max(rVox * 1.15, W * 0.2);
    const lx = Math.floor(cx - half), rx = Math.floor(cx + half - 1e-3);
    const lz = frontZ(Math.max(x0, lx), y), rz = frontZ(Math.min(x1, rx), y);
    if (lz < 0 || rz < 0) continue;
    const top = Math.min(y + 0.5, b[4] + 1 - rVox * 0.8);
    return {
      left: new THREE.Vector3(cx - half, top, lz + 1),
      right: new THREE.Vector3(cx + half, top, rz + 1),
      radiusVox: rVox,
    };
  }
  const cx = (b[0] + b[3] + 1) / 2;
  return { left: new THREE.Vector3(cx - 2, b[4] * 0.7, b[5] + 1), right: new THREE.Vector3(cx + 2, b[4] * 0.7, b[5] + 1), radiusVox: 1.5 };
}

const SCLERA_GEO = new THREE.SphereGeometry(1, 24, 16);
const PUPIL_GEO = new THREE.SphereGeometry(1, 18, 12);
const SHINE_GEO = new THREE.SphereGeometry(1, 10, 8);

class Eye {
  readonly root = new THREE.Group();
  readonly lid = new THREE.Group();
  readonly sclera: THREE.Mesh;
  readonly pupil: THREE.Mesh;
  readonly shine: THREE.Mesh;
  readonly scleraMat: THREE.MeshStandardMaterial;
  p = new THREE.Vector2();     // pupil offset (units of radius)
  pv = new THREE.Vector2();
  readonly r: number;
  constructor(r: number, pupilMat: THREE.Material, shineMat: THREE.Material) {
    this.r = r;
    this.scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.18, metalness: 0 });
    this.sclera = new THREE.Mesh(SCLERA_GEO, this.scleraMat);
    this.sclera.scale.set(r, r, r * 0.62);
    this.pupil = new THREE.Mesh(PUPIL_GEO, pupilMat);
    this.shine = new THREE.Mesh(SHINE_GEO, shineMat);
    this.shine.scale.setScalar(r * 0.15);
    this.shine.position.set(-r * 0.3, r * 0.36, r * 0.6);
    this.sclera.castShadow = true;
    this.lid.add(this.sclera, this.pupil, this.shine);
    this.root.add(this.lid);
  }
}

const tmpM = new THREE.Matrix4();
const tmpX = new THREE.Vector3();
const tmpY = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const DARK = new THREE.Color(0x2a2233);
const WHITE = new THREE.Color(0xffffff);

export interface EyeFrame {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
}

export class GooglyEyes {
  readonly group = new THREE.Group();
  readonly eyes: [Eye, Eye];
  private readonly pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.25 });
  private readonly shineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private blinkT = 0;
  private nextBlink = 2;
  private closed = 0;           // 0 open .. 1 closed
  private jitterT = 0;
  private readonly jitter = new THREE.Vector2();
  mode: EyeMode = 'normal';
  readonly r: number;

  constructor(radius: number) {
    this.r = radius;
    this.eyes = [new Eye(radius, this.pupilMat, this.shineMat), new Eye(radius, this.pupilMat, this.shineMat)];
    this.group.add(this.eyes[0].root, this.eyes[1].root);
  }

  /** Force a blink now. */
  blink(): void { this.blinkT = 0.14; }

  update(dt: number, time: number, frames: [EyeFrame, EyeFrame], up: THREE.Vector3, look: THREE.Vector3 | null, bodyAccel: THREE.Vector3): void {
    // --- blinking / lids ---
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.mode !== 'sleep') {
      this.blinkT = 0.14;
      this.nextBlink = 1.8 + Math.random() * 4 - (Math.random() < 0.2 ? 1.5 : 0);
      if (this.nextBlink < 0.3) this.nextBlink = 0.3;
    }
    let lidTarget = 0;
    if (this.blinkT > 0) { this.blinkT -= dt; lidTarget = 1; }
    if (this.mode === 'sleep') lidTarget = 1;
    else if (this.mode === 'happy') lidTarget = Math.max(lidTarget, 0.45);
    else if (this.mode === 'dizzy') lidTarget = Math.max(lidTarget, 0.2);
    const speed = this.mode === 'sleep' ? 3 : 30;
    this.closed += (lidTarget - this.closed) * Math.min(1, speed * dt);

    this.jitterT -= dt;
    if (this.jitterT <= 0) { this.jitterT = 0.06; this.jitter.set(Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5); }

    const r = this.r;
    for (let e = 0; e < 2; e++) {
      const eye = this.eyes[e];
      const f = frames[e];
      // Frame: z = surface normal, y = body up projected.
      const z = tmpD.copy(f.normal);
      tmpY.copy(up).addScaledVector(z, -up.dot(z));
      if (tmpY.lengthSq() < 1e-6) tmpY.set(0, 1, 0).addScaledVector(z, -z.y);
      tmpY.normalize();
      tmpX.crossVectors(tmpY, z).normalize();
      tmpM.makeBasis(tmpX, tmpY, z);
      eye.root.quaternion.setFromRotationMatrix(tmpM);
      eye.root.position.copy(f.pos).addScaledVector(z, r * 0.22);

      // --- pupil target ---
      const maxR = this.mode === 'scared' ? 0.5 : 0.42;
      let tx = 0, ty = 0;
      if (this.mode === 'dizzy') {
        const a = time * 9 * (e === 0 ? 1 : -1);
        tx = Math.cos(a) * maxR * 0.85; ty = Math.sin(a) * maxR * 0.85;
      } else if (look) {
        tmpA.copy(look).sub(eye.root.position);
        const lx = tmpA.dot(tmpX), ly = tmpA.dot(tmpY), lz = tmpA.dot(z);
        const l = Math.hypot(lx, ly, lz) || 1;
        tx = (lx / l) * maxR * 1.3; ty = (ly / l) * maxR * 1.3;
        if (lz < 0) { tx *= 1.5; ty *= 1.5; }
      }
      if (this.mode === 'scared') { tx += this.jitter.x * 0.4; ty += this.jitter.y * 0.4; }
      if (this.mode === 'happy') ty += 0.12;
      // body acceleration in eye space (pupils lag behind = googly)
      const ax = bodyAccel.dot(tmpX), ay = bodyAccel.dot(tmpY);
      const K = this.mode === 'dizzy' ? 60 : 140, D = 9;
      eye.pv.x += (K * (tx - eye.p.x) - D * eye.pv.x - ax * 0.9) * dt;
      eye.pv.y += (K * (ty - eye.p.y) - D * eye.pv.y - (ay + 4) * 0.9) * dt;
      eye.p.x += eye.pv.x * dt; eye.p.y += eye.pv.y * dt;
      const pl = eye.p.length();
      if (pl > maxR) {
        eye.p.multiplyScalar(maxR / pl);
        const nx = eye.p.x / maxR, ny = eye.p.y / maxR;
        const vn = eye.pv.x * nx + eye.pv.y * ny;
        if (vn > 0) { eye.pv.x -= 1.4 * vn * nx; eye.pv.y -= 1.4 * vn * ny; }
      }
      if (!Number.isFinite(eye.p.x + eye.p.y)) { eye.p.set(0, 0); eye.pv.set(0, 0); }

      const pr = this.mode === 'scared' ? 0.34 : this.mode === 'happy' ? 0.5 : 0.46;
      const px = eye.p.x, py = eye.p.y;
      const zz = Math.sqrt(Math.max(0, 1 - (px * px + py * py))) * 0.62;
      eye.pupil.position.set(px * r, py * r, zz * r * 0.98);
      eye.pupil.scale.set(pr * r, pr * r, pr * r * 0.4);

      // --- lid ---
      const c = this.closed;
      eye.lid.scale.set(1, 1 - 0.88 * c, 1);
      eye.lid.position.y = this.mode === 'happy' ? -r * 0.1 * c : 0;
      const hide = c > 0.75;
      eye.pupil.visible = !hide;
      eye.shine.visible = !hide;
      eye.scleraMat.color.copy(WHITE).lerp(DARK, Math.max(0, Math.min(1, (c - 0.55) / 0.3)));
    }
  }

  dispose(): void {
    this.pupilMat.dispose();
    this.shineMat.dispose();
    for (const e of this.eyes) e.scleraMat.dispose();
  }
}
