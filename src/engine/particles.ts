import * as THREE from 'three';
import type { BurstKind } from '../core/contracts';

export type { BurstKind };

const CAPACITY = 512;
const CELL_DUST = 0;
const CELL_SPARKLE = 1;
const CELL_STAR = 2;
const CELL_RING = 3;
const CELL_POW = 4;
const CELL_CHUNK = 5;
const CELLS = 6;

/** Draws the sprite atlas: soft puff, 4-point twinkle, 5-point star, shock ring, comic POW flash, voxel chunk. */
function makeAtlas(): THREE.Texture {
  const cell = 64;
  const canvas = document.createElement('canvas');
  canvas.width = cell * CELLS;
  canvas.height = cell;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, canvas.width, canvas.height);

  // 0: soft puff
  {
    const cx = cell * 0.5, cy = cell * 0.5;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.48);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, cell, cell);
  }
  // 1: four-point twinkle with a glow
  {
    const cx = cell * 1.5, cy = cell * 0.5;
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.3);
    glow.addColorStop(0, 'rgba(255,255,255,0.9)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = glow;
    g.fillRect(cell, 0, cell, cell);
    g.fillStyle = '#fff';
    g.beginPath();
    const R = cell * 0.47, r = cell * 0.08;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const rad = i % 2 === 0 ? R : r;
      const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
  }
  // 2: chunky five-point star with a soft outline
  {
    const cx = cell * 2.5, cy = cell * 0.53;
    const path = () => {
      g.beginPath();
      const R = cell * 0.42, r = cell * 0.2;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const rad = i % 2 === 0 ? R : r;
        const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
    };
    g.lineJoin = 'round';
    g.lineWidth = cell * 0.09;
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    path();
    g.stroke();
    g.fillStyle = '#fff';
    path();
    g.fill();
  }

  // 3: shock ring
  {
    const cx = cell * 3.5, cy = cell * 0.5;
    g.lineWidth = cell * 0.09;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.arc(cx, cy, cell * 0.4, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = cell * 0.04;
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.beginPath();
    g.arc(cx, cy, cell * 0.31, 0, Math.PI * 2);
    g.stroke();
  }
  // 4: comic "POW" flash: irregular spiky burst
  {
    const cx = cell * 4.5, cy = cell * 0.5;
    const spikes = 11;
    g.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2 + 0.2;
      const jag = [1, 0.82, 0.95, 0.75, 1, 0.88][i % 6];
      const rad = (i % 2 === 0 ? cell * 0.48 * jag : cell * 0.24);
      const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.fillStyle = '#fff';
    g.fill();
  }
  // 5: voxel chunk: a little bevelled square (lighter top-left edge reads as a cube)
  {
    const x0 = cell * 5 + cell * 0.2, y0 = cell * 0.2, w = cell * 0.6;
    g.fillStyle = 'rgba(255,255,255,0.78)';
    g.fillRect(x0, y0, w, w);
    g.fillStyle = '#fff';
    g.fillRect(x0, y0, w, w * 0.22);
    g.fillRect(x0, y0, w * 0.22, w);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace; // used as a mask only
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

const vertexShader = /* glsl */ `
attribute vec3 aColor;
attribute float aAlpha;
attribute float aSize;
attribute float aCell;
attribute float aRot;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
varying float vCell;
varying vec2 vRot;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vCell = aCell;
  vRot = vec2(cos(aRot), sin(aRot));
  if (aSize <= 0.0 || aAlpha <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(0.05, -mv.z), 1.0, 256.0);
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D uAtlas;
varying vec3 vColor;
varying float vAlpha;
varying float vCell;
varying vec2 vRot;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  p = vec2(vRot.x * p.x - vRot.y * p.y, vRot.y * p.x + vRot.x * p.y) + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
  vec2 uv = vec2((vCell + p.x) / ${CELLS.toFixed(1)}, 1.0 - p.y);
  float mask = texture2D(uAtlas, uv).r;
  float a = mask * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
  #include <colorspace_fragment>
}
`;

const _c = new THREE.Color();

/** Pooled point-sprite particles. One draw call, CPU-simulated, zero per-frame allocation. */
export class Particles {
  readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.BufferGeometry;

  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly alpha: Float32Array;
  private readonly size: Float32Array;
  private readonly cell: Float32Array;
  private readonly rot: Float32Array;

  private readonly vel = new Float32Array(CAPACITY * 3);
  private readonly age = new Float32Array(CAPACITY);
  private readonly life = new Float32Array(CAPACITY);
  private readonly size0 = new Float32Array(CAPACITY);
  private readonly size1 = new Float32Array(CAPACITY);
  private readonly spin = new Float32Array(CAPACITY);
  private readonly gravity = new Float32Array(CAPACITY);
  private readonly drag = new Float32Array(CAPACITY);
  private readonly twinkle = new Float32Array(CAPACITY);
  private readonly alpha0 = new Float32Array(CAPACITY);
  private readonly kind = new Uint8Array(CAPACITY); // 0 dead, 1 alive
  private cursor = 0;
  private aliveCount = 0;
  private dirty = false;

  private readonly camera: THREE.Camera | null;
  private readonly toCam = new THREE.Vector3();

  constructor(camera?: THREE.Camera) {
    this.camera = camera ?? null;
    this.pos = new Float32Array(CAPACITY * 3);
    this.col = new Float32Array(CAPACITY * 3);
    this.alpha = new Float32Array(CAPACITY);
    this.size = new Float32Array(CAPACITY);
    this.cell = new Float32Array(CAPACITY);
    this.rot = new Float32Array(CAPACITY);

    const g = new THREE.BufferGeometry();
    const mk = (arr: Float32Array, n: number) => {
      const a = new THREE.BufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    g.setAttribute('position', mk(this.pos, 3));
    g.setAttribute('aColor', mk(this.col, 3));
    g.setAttribute('aAlpha', mk(this.alpha, 1));
    g.setAttribute('aSize', mk(this.size, 1));
    g.setAttribute('aCell', mk(this.cell, 1));
    g.setAttribute('aRot', mk(this.rot, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.geometry = g;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: makeAtlas() },
        uScale: { value: 600 },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    this.points.name = 'particles';
  }

  /** Call on resize: pixel height of the drawing buffer and the camera's vertical FOV (degrees). */
  setViewport(heightPx: number, fovDeg: number) {
    this.material.uniforms.uScale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  private spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: number, life: number, s0: number, s1: number, cell: number,
    gravity: number, drag: number, spin: number, twinkle: number, alpha: number,
  ) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % CAPACITY;
    if (this.kind[i] === 0) this.aliveCount++;
    this.kind[i] = 1;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    _c.setHex(color);
    this.col[i3] = _c.r; this.col[i3 + 1] = _c.g; this.col[i3 + 2] = _c.b;
    this.age[i] = 0;
    this.life[i] = life;
    this.size0[i] = s0;
    this.size1[i] = s1;
    this.size[i] = s0;
    this.cell[i] = cell;
    this.gravity[i] = gravity;
    this.drag[i] = drag;
    this.spin[i] = spin;
    this.rot[i] = Math.random() * Math.PI * 2;
    this.twinkle[i] = twinkle;
    this.alpha0[i] = alpha;
    this.alpha[i] = alpha;
    this.dirty = true;
  }

  burst(kind: BurstKind, at: THREE.Vector3) {
    const R = Math.random;
    if (kind === 'dust') {
      const n = 12;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + R() * 0.5;
        const sp = 0.7 + R() * 0.9;
        const tint = R() < 0.5 ? 0xf4e9da : 0xeadccb;
        this.spawn(
          at.x + Math.cos(a) * 0.05, Math.max(0.03, at.y + 0.03), at.z + Math.sin(a) * 0.05,
          Math.cos(a) * sp, 0.25 + R() * 0.45, Math.sin(a) * sp,
          tint, 0.55 + R() * 0.35, 0.07 + R() * 0.04, 0.2 + R() * 0.12, CELL_DUST,
          0.6, 5.5, (R() - 0.5) * 2, 0, 0.75,
        );
      }
    } else if (kind === 'sparkle') {
      const colors = [0xfff2a8, 0xffb8d9, 0xa8ecff, 0xffffff, 0xc9b8ff];
      const n = 16;
      for (let k = 0; k < n; k++) {
        const a = R() * Math.PI * 2;
        const up = 0.25 + R() * 0.9;
        const sp = 0.9 + R() * 1.6;
        this.spawn(
          at.x, at.y, at.z,
          Math.cos(a) * sp * 0.7, up * sp, Math.sin(a) * sp * 0.7,
          colors[k % colors.length], 0.6 + R() * 0.5, 0.09 + R() * 0.06, 0.02, CELL_SPARKLE,
          -2.2, 2.6, (R() - 0.5) * 6, 1, 1,
        );
      }
    } else if (kind === 'impact') {
      // Comic hit flash: pulled toward the camera so the creature doesn't hide it.
      let x = at.x, y = at.y, z = at.z;
      if (this.camera) {
        const d = this.toCam.copy(this.camera.position).sub(at);
        const len = d.length();
        if (len > 1e-4) { d.multiplyScalar(Math.min(0.22, len * 0.5) / len); x += d.x; y += d.y; z += d.z; }
      }
      this.spawn(x, y, z, 0, 0, 0, 0xfff3b0, 0.1, 0.15, 0.22, CELL_POW, 0, 0, (R() - 0.5) * 4, 0, 0.9);
      this.spawn(x, y, z, 0, 0, 0, 0xffffff, 0.22, 0.06, 0.42, CELL_RING, 0, 0, 0, 0, 0.75);
      const n = 7;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + R() * 0.6;
        const b = (R() - 0.3) * 1.2;
        const sp = 3 + R() * 2.5;
        this.spawn(
          x, y, z,
          Math.cos(a) * sp, Math.sin(b) * sp * 0.6 + 0.6, Math.sin(a) * sp,
          k % 2 ? 0xfff1a8 : 0xffffff, 0.16 + R() * 0.08, 0.05, 0.01, CELL_SPARKLE,
          -3, 7, 0, 0, 1,
        );
      }
    } else if (kind === 'debris') {
      const colors = [0xf4efe6, 0xe6dccd, 0xd9cbbb, 0xfffaf2, 0xc9b9a8];
      const n = 10;
      for (let k = 0; k < n; k++) {
        const a = R() * Math.PI * 2;
        const sp = 1.2 + R() * 2.2;
        this.spawn(
          at.x, at.y, at.z,
          Math.cos(a) * sp, 1.2 + R() * 2.4, Math.sin(a) * sp,
          colors[k % colors.length], 0.9 + R() * 0.5, 0.05 + R() * 0.035, 0.04, CELL_CHUNK,
          -9.8, 0.6, (R() - 0.5) * 14, 0, 1,
        );
      }
    } else {
      // dizzy stars: a ring that pops outward and drifts upward while spinning
      const colors = [0xffd84a, 0xffe98a, 0xffc23d];
      const n = 7;
      const phase = R() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2;
        const sp = 0.55 + R() * 0.25;
        // radial + tangential so the ring swirls
        const vx = Math.cos(a) * sp - Math.sin(a) * 0.5;
        const vz = Math.sin(a) * sp + Math.cos(a) * 0.5;
        this.spawn(
          at.x + Math.cos(a) * 0.08, at.y, at.z + Math.sin(a) * 0.08,
          vx, 0.7 + R() * 0.4, vz,
          colors[k % colors.length], 1.1 + R() * 0.3, 0.16, 0.1, CELL_STAR,
          -0.4, 1.6, (R() < 0.5 ? -1 : 1) * (3 + R() * 3), 0, 1,
        );
      }
    }
  }

  update(dt: number, time: number) {
    if (this.aliveCount === 0) {
      if (this.dirty) this.flush();
      return;
    }
    const p = this.pos, v = this.vel;
    for (let i = 0; i < CAPACITY; i++) {
      if (this.kind[i] === 0) continue;
      const age = (this.age[i] += dt);
      const life = this.life[i];
      if (age >= life) {
        this.kind[i] = 0;
        this.alpha[i] = 0;
        this.size[i] = 0;
        this.aliveCount--;
        continue;
      }
      const i3 = i * 3;
      const dragK = Math.exp(-this.drag[i] * dt);
      v[i3] *= dragK;
      v[i3 + 1] = v[i3 + 1] * dragK + this.gravity[i] * dt;
      v[i3 + 2] *= dragK;
      p[i3] += v[i3] * dt;
      p[i3 + 1] += v[i3 + 1] * dt;
      p[i3 + 2] += v[i3 + 2] * dt;
      if (p[i3 + 1] < 0.02) {
        p[i3 + 1] = 0.02;
        v[i3 + 1] = Math.abs(v[i3 + 1]) * 0.35;
        v[i3] *= 0.6;
        v[i3 + 2] *= 0.6;
        this.spin[i] *= 0.5;
      }

      const t = age / life;
      // pop in fast, then ease to the end size
      const c = this.cell[i];
      const popIn = c === CELL_RING || c === CELL_POW ? 1 : Math.min(1, age / 0.08);
      const ease = 1 - (1 - t) * (1 - t);
      let s = (this.size0[i] + (this.size1[i] - this.size0[i]) * ease) * (0.4 + 0.6 * popIn);
      if (this.twinkle[i] > 0) s *= 0.75 + 0.25 * Math.sin(time * 28 + i * 1.7);
      this.size[i] = s;
      const fadeOut = c === CELL_RING ? 1 - t : t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      this.alpha[i] = this.alpha0[i] * fadeOut * fadeOut;
      this.rot[i] += this.spin[i] * dt;
    }
    this.flush();
  }

  private flush() {
    const a = this.geometry.attributes;
    a.position.needsUpdate = true;
    a.aAlpha.needsUpdate = true;
    a.aSize.needsUpdate = true;
    a.aRot.needsUpdate = true;
    if (this.dirty) {
      a.aColor.needsUpdate = true;
      a.aCell.needsUpdate = true;
      this.dirty = false;
    }
  }

  dispose() {
    this.geometry.dispose();
    (this.material.uniforms.uAtlas.value as THREE.Texture).dispose();
    this.material.dispose();
  }
}
