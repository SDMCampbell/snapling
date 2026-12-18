import * as THREE from 'three';
import type { BurstKind } from '../core/contracts';
import { getRoomBounds } from './bounds';

export type { BurstKind };

const CAPACITY = 512;
const CELL_DUST = 0;
const CELL_SPARKLE = 1;
const CELL_STAR = 2;
const CELL_RING = 3;
const CELL_POW = 4;
const CELL_CHUNK = 5;
const CELL_STREAK = 6;
const CELL_BOLT = 7;
const CELL_DROP = 8;
const CELL_FEATHER = 9;
const CELL_PUDDLE = 10;
const CELLS = 11;

/** Per-particle behaviour. */
const MODE_NORMAL = 0;
/** Rotated along the velocity; dies when it reaches its landing height (droplets, sparks). */
const MODE_ALIGN = 1;
/** Drifts and rocks like a falling feather. */
const MODE_SWAY = 2;
/** Spreads quickly, then lies still and fades (floor puddles). */
const MODE_PUDDLE = 3;
/** Particles draw a little in front of the z = 0 plane (in front of creatures, behind the hand overlay). */
const FRONT_Z = 0.3;

/**
 * Sprite atlas. Channel R = fill mask, channel G = outline mask (drawn in the outline colour,
 * under the fill), so stars, impact stars and chunks get a dark cartoon outline like the creature.
 */
function makeAtlas(): THREE.Texture {
  const cell = 96;
  const canvas = document.createElement('canvas');
  canvas.width = cell * CELLS;
  canvas.height = cell;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'lighter';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const FILL = '#ff0000';
  const LINE = '#00ff00';

  const starPath = (cx: number, cy: number, R: number, r: number, n: number, rot = -Math.PI / 2, jag?: number[]) => {
    g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 + rot;
      const k = jag ? jag[i % jag.length] : 1;
      const rad = i % 2 === 0 ? R * k : r;
      const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
  };

  // 0: soft puff (no outline)
  {
    const cx = cell * 0.5, cy = cell * 0.5;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.48);
    grad.addColorStop(0, 'rgba(255,0,0,1)');
    grad.addColorStop(0.5, 'rgba(255,0,0,0.85)');
    grad.addColorStop(1, 'rgba(255,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, cell, cell);
  }
  // 1: four-point twinkle (no outline)
  {
    const cx = cell * 1.5, cy = cell * 0.5;
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.28);
    glow.addColorStop(0, 'rgba(255,0,0,0.8)');
    glow.addColorStop(1, 'rgba(255,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(cell, 0, cell, cell);
    starPath(cx, cy, cell * 0.47, cell * 0.08, 4);
    g.fillStyle = FILL;
    g.fill();
  }
  // 2: chunky five-point star, outlined
  {
    const cx = cell * 2.5, cy = cell * 0.53;
    starPath(cx, cy, cell * 0.36, cell * 0.17, 5);
    g.lineWidth = cell * 0.13;
    g.strokeStyle = LINE;
    g.stroke();
    g.fillStyle = FILL;
    starPath(cx, cy, cell * 0.36, cell * 0.17, 5);
    g.fill();
  }
  // 3: shock ring, thinly outlined so it reads on the pale wall
  {
    const cx = cell * 3.5, cy = cell * 0.5;
    g.beginPath();
    g.arc(cx, cy, cell * 0.4, 0, Math.PI * 2);
    g.lineWidth = cell * 0.1;
    g.strokeStyle = LINE;
    g.stroke();
    g.lineWidth = cell * 0.06;
    g.strokeStyle = FILL;
    g.stroke();
  }
  // 4: comic impact star (irregular spikes), outlined
  {
    const cx = cell * 4.5, cy = cell * 0.5;
    const jag = [1, 0.78, 0.95, 0.7, 1, 0.84];
    starPath(cx, cy, cell * 0.4, cell * 0.2, 9, 0.2, jag);
    g.lineWidth = cell * 0.1;
    g.strokeStyle = LINE;
    g.stroke();
    starPath(cx, cy, cell * 0.4, cell * 0.2, 9, 0.2, jag);
    g.fillStyle = FILL;
    g.fill();
  }
  // 5: pixel chunk: a square with a lighter bevel, outlined
  {
    const w = cell * 0.5, x0 = cell * 5.5 - w / 2, y0 = cell * 0.5 - w / 2;
    g.lineWidth = cell * 0.12;
    g.strokeStyle = LINE;
    g.strokeRect(x0, y0, w, w);
    g.fillStyle = 'rgba(255,0,0,0.82)';
    g.fillRect(x0, y0, w, w);
    g.fillStyle = 'rgba(255,0,0,0.18)';
    g.fillRect(x0, y0, w, w * 0.25);
    g.fillRect(x0, y0, w * 0.25, w);
  }
  // 6: speed streak (a tapered line along +X)
  {
    const cx = cell * 6.5, cy = cell * 0.5;
    g.beginPath();
    g.moveTo(cx - cell * 0.46, cy);
    g.quadraticCurveTo(cx, cy - cell * 0.09, cx + cell * 0.46, cy);
    g.quadraticCurveTo(cx, cy + cell * 0.09, cx - cell * 0.46, cy);
    g.fillStyle = FILL;
    g.fill();
  }

  // 7: zig-zag electric bit (along +X), outlined
  {
    const cx = cell * 7.5, cy = cell * 0.5;
    const pts = [[-0.44, 0.06], [-0.14, -0.16], [-0.02, 0.1], [0.2, -0.12], [0.44, 0.04]];
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(cx + x * cell, cy + y * cell) : g.moveTo(cx + x * cell, cy + y * cell)));
    g.lineWidth = cell * 0.2;
    g.strokeStyle = LINE;
    g.stroke();
    g.lineWidth = cell * 0.1;
    g.strokeStyle = FILL;
    g.stroke();
  }
  // 8: water droplet: round head at +X, pointed tail at -X, outlined, with a glint
  {
    const cx = cell * 8.5, cy = cell * 0.5;
    const drop = () => {
      g.beginPath();
      g.moveTo(cx - cell * 0.42, cy);
      g.quadraticCurveTo(cx - cell * 0.05, cy - cell * 0.2, cx + cell * 0.12, cy - cell * 0.2);
      g.arc(cx + cell * 0.12, cy, cell * 0.2, -Math.PI / 2, Math.PI / 2);
      g.quadraticCurveTo(cx - cell * 0.05, cy + cell * 0.2, cx - cell * 0.42, cy);
      g.closePath();
    };
    drop();
    g.lineWidth = cell * 0.1;
    g.strokeStyle = LINE;
    g.stroke();
    drop();
    g.fillStyle = 'rgba(255,0,0,0.85)';
    g.fill();
    g.beginPath();
    g.arc(cx + cell * 0.16, cy - cell * 0.07, cell * 0.06, 0, Math.PI * 2);
    g.fillStyle = FILL;
    g.fill();
  }
  // 9: feather (vane along +X with a quill), outlined
  {
    const cx = cell * 9.5, cy = cell * 0.5;
    const vane = () => {
      g.beginPath();
      g.moveTo(cx + cell * 0.42, cy);
      g.bezierCurveTo(cx + cell * 0.2, cy - cell * 0.2, cx - cell * 0.2, cy - cell * 0.18, cx - cell * 0.3, cy - cell * 0.02);
      g.lineTo(cx - cell * 0.3, cy + cell * 0.02);
      g.bezierCurveTo(cx - cell * 0.2, cy + cell * 0.16, cx + cell * 0.2, cy + cell * 0.18, cx + cell * 0.42, cy);
      g.closePath();
    };
    vane();
    g.lineWidth = cell * 0.09;
    g.strokeStyle = LINE;
    g.stroke();
    vane();
    g.fillStyle = 'rgba(255,0,0,0.9)';
    g.fill();
    g.beginPath();
    g.moveTo(cx - cell * 0.44, cy);
    g.lineTo(cx + cell * 0.36, cy);
    g.lineWidth = cell * 0.035;
    g.strokeStyle = LINE;
    g.stroke();
  }
  // 10: puddle: a flat outlined ellipse with a lighter glint
  {
    const cx = cell * 10.5, cy = cell * 0.5;
    g.beginPath();
    g.ellipse(cx, cy, cell * 0.44, cell * 0.12, 0, 0, Math.PI * 2);
    g.lineWidth = cell * 0.05;
    g.strokeStyle = LINE;
    g.stroke();
    g.fillStyle = 'rgba(255,0,0,0.7)';
    g.fill();
    g.beginPath();
    g.ellipse(cx - cell * 0.12, cy - cell * 0.03, cell * 0.14, cell * 0.035, 0, 0, Math.PI * 2);
    g.fillStyle = FILL;
    g.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace; // masks only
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
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale, 1.0, 256.0);
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uOutline;
varying vec3 vColor;
varying float vAlpha;
varying float vCell;
varying vec2 vRot;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  p = vec2(vRot.x * p.x - vRot.y * p.y, vRot.y * p.x + vRot.x * p.y) + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
  vec2 uv = vec2((vCell + p.x) / ${CELLS.toFixed(1)}, 1.0 - p.y);
  vec4 t = texture2D(uAtlas, uv);
  float m = max(t.r, t.g);
  float a = m * vAlpha;
  if (a < 0.01) discard;
  vec3 col = mix(uOutline, vColor, clamp(t.r / max(1e-3, m), 0.0, 1.0));
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}
`;

const _c = new THREE.Color();

/**
 * Pooled 2D point-sprite particles in the XY plane. One draw call, CPU-simulated, zero
 * per-frame allocation. Sizes are in world meters; chunks bounce on the floor and side walls.
 */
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

  private readonly vel = new Float32Array(CAPACITY * 2);
  private readonly age = new Float32Array(CAPACITY);
  private readonly life = new Float32Array(CAPACITY);
  private readonly size0 = new Float32Array(CAPACITY);
  private readonly size1 = new Float32Array(CAPACITY);
  private readonly spin = new Float32Array(CAPACITY);
  private readonly gravity = new Float32Array(CAPACITY);
  private readonly drag = new Float32Array(CAPACITY);
  private readonly twinkle = new Float32Array(CAPACITY);
  private readonly alpha0 = new Float32Array(CAPACITY);
  private readonly bounce = new Uint8Array(CAPACITY);
  private readonly mode = new Uint8Array(CAPACITY);
  /** MODE_ALIGN: landing height; MODE_SWAY: base rotation. */
  private readonly param = new Float32Array(CAPACITY);
  private readonly kind = new Uint8Array(CAPACITY); // 0 dead, 1 alive
  private cursor = 0;
  private aliveCount = 0;
  private dirty = false;

  constructor() {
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
        uScale: { value: 300 },
        uOutline: { value: new THREE.Color(0x4a2c3a) },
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

  /** Call on resize: drawing-buffer pixels per world meter. */
  setPixelsPerMeter(bufferPxPerMeter: number) {
    this.material.uniforms.uScale.value = bufferPxPerMeter;
  }

  private spawn(
    x: number, y: number,
    vx: number, vy: number,
    color: number, life: number, s0: number, s1: number, cell: number,
    gravity: number, drag: number, spin: number, twinkle: number, alpha: number,
    rot = Math.random() * Math.PI * 2, bounce = 0, z = FRONT_Z, mode = MODE_NORMAL, param = 0,
  ) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % CAPACITY;
    if (this.kind[i] === 0) this.aliveCount++;
    this.kind[i] = 1;
    const i3 = i * 3, i2 = i * 2;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z + (i % 64) * 1e-4;
    this.vel[i2] = vx; this.vel[i2 + 1] = vy;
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
    this.rot[i] = rot;
    this.twinkle[i] = twinkle;
    this.alpha0[i] = alpha;
    this.alpha[i] = alpha;
    this.bounce[i] = bounce;
    this.mode[i] = mode;
    this.param[i] = param;
    this.dirty = true;
  }

  /** A little water puddle on the floor band at (x, y), `size` m wide (cosmetic, behind creatures). */
  puddle(x: number, y: number, size: number) {
    if (!Number.isFinite(x + y + size)) return;
    const R = Math.random;
    const tint = R() < 0.5 ? 0x8fd3ff : 0x7cc8f5;
    this.spawn(x, y, 0, 0, tint, 5 + R() * 3, size * 0.3, size, CELL_PUDDLE, 0, 0, 0, 0, 0.7, 0, 0, -0.12 - R() * 0.02, MODE_PUDDLE);
  }

  burst(kind: BurstKind, at: THREE.Vector3) {
    const R = Math.random;
    const x = at.x, y = at.y;
    if (kind === 'dust') {
      // puffs rolling out sideways along the floor
      const n = 10;
      for (let k = 0; k < n; k++) {
        const side = k % 2 ? 1 : -1;
        const sp = 0.6 + R() * 1.1;
        const tint = R() < 0.5 ? 0xfbf1e6 : 0xf1e2d3;
        this.spawn(
          x + side * (0.04 + R() * 0.06), Math.max(0.04, y + 0.02 + R() * 0.04),
          side * sp, 0.15 + R() * 0.5,
          tint, 0.5 + R() * 0.35, 0.08 + R() * 0.05, 0.2 + R() * 0.12, CELL_DUST,
          0.5, 4.5, (R() - 0.5) * 2, 0, 0.85, undefined, 0, FRONT_Z - 0.2,
        );
      }
    } else if (kind === 'sparkle') {
      const colors = [0xfff2a8, 0xffb8d9, 0xa8ecff, 0xffffff, 0xc9b8ff];
      const n = 14;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + R() * 0.4;
        const sp = 1 + R() * 1.4;
        this.spawn(
          x, y,
          Math.cos(a) * sp, Math.sin(a) * sp * 0.8 + 0.6,
          colors[k % colors.length], 0.55 + R() * 0.45, 0.1 + R() * 0.06, 0.02, CELL_SPARKLE,
          -2, 2.6, (R() - 0.5) * 6, 1, 1,
        );
      }
    } else if (kind === 'impact') {
      // Comic hit: outlined spiky star that pops, a shock ring, speed streaks flying out.
      this.spawn(x, y, 0, 0, 0xffe066, 0.17, 0.4, 0.28, CELL_POW, 0, 0, (R() - 0.5) * 3, 0, 1, R() * 6.28, 0, FRONT_Z + 0.05);
      this.spawn(x, y, 0, 0, 0xffffff, 0.09, 0.2, 0.3, CELL_POW, 0, 0, 0, 0, 0.95, R() * 6.28, 0, FRONT_Z + 0.06);
      this.spawn(x, y, 0, 0, 0xfff7d6, 0.22, 0.14, 0.6, CELL_RING, 0, 0, 0, 0, 0.75, 0, 0, FRONT_Z + 0.04);
      const n = 6;
      const phase = R() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2 + (R() - 0.5) * 0.4;
        const sp = 3.2 + R() * 2;
        this.spawn(
          x + Math.cos(a) * 0.12, y + Math.sin(a) * 0.12,
          Math.cos(a) * sp, Math.sin(a) * sp,
          k % 2 ? 0xfff1a8 : 0xffffff, 0.14 + R() * 0.06, 0.2, 0.08, CELL_STREAK,
          0, 6, 0, 0, 1, a, 0, FRONT_Z + 0.03,
        );
      }
    } else if (kind === 'debris') {
      const colors = [0xf4efe6, 0xe6dccd, 0xd9cbbb, 0xfffaf2, 0xc9b9a8];
      const n = 9;
      for (let k = 0; k < n; k++) {
        const a = Math.PI * (0.15 + 0.7 * R());
        const sp = 1.6 + R() * 2.4;
        this.spawn(
          x, y,
          Math.cos(a) * sp, Math.sin(a) * sp,
          colors[k % colors.length], 1 + R() * 0.5, 0.06 + R() * 0.04, 0.05, CELL_CHUNK,
          -9.8, 0.4, (R() - 0.5) * 14, 0, 1, undefined, 1,
        );
      }
    } else if (kind === 'spark') {
      // electric: a white flash, zig-zag bits flying out fast, a couple of twinkles
      this.spawn(x, y, 0, 0, 0xfffbe0, 0.1, 0.34, 0.12, CELL_SPARKLE, 0, 0, 0, 0, 1, R() * 6.28, 0, FRONT_Z + 0.05);
      const colors = [0xfff27a, 0xffffff, 0x9ff3ff, 0xffe04a];
      const n = 9;
      const phase = R() * Math.PI * 2;
      const b = getRoomBounds();
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2 + (R() - 0.5) * 0.5;
        const sp = 2 + R() * 2.6;
        this.spawn(
          x + Math.cos(a) * 0.03, y + Math.sin(a) * 0.03,
          Math.cos(a) * sp, Math.sin(a) * sp,
          colors[k % colors.length], 0.16 + R() * 0.16, 0.13 + R() * 0.05, 0.05, CELL_BOLT,
          -3, 3.5, 0, 0, 1, a, 0, FRONT_Z + 0.04, MODE_ALIGN, b.floor - 0.05,
        );
      }
      for (let k = 0; k < 2; k++) {
        this.spawn(x + (R() - 0.5) * 0.12, y + (R() - 0.5) * 0.12, 0, 0.3, 0xffffff, 0.25 + R() * 0.15, 0.1, 0.02, CELL_SPARKLE, 0, 1, 0, 1, 1);
      }
    } else if (kind === 'splash') {
      // water: droplets thrown up and out, a splash ring
      this.spawn(x, y, 0, 0, 0xc9ecff, 0.2, 0.1, 0.36, CELL_RING, 0, 0, 0, 0, 0.8, 0, 0, FRONT_Z + 0.04);
      const colors = [0x6cc6ff, 0x9fdcff, 0xd6f2ff, 0x4fb3f5];
      const n = 10;
      const b = getRoomBounds();
      for (let k = 0; k < n; k++) {
        const a = Math.PI * (0.12 + 0.76 * R());
        const sp = 1.2 + R() * 1.8;
        this.spawn(
          x, y,
          Math.cos(a) * sp, Math.sin(a) * sp,
          colors[k % colors.length], 0.5 + R() * 0.35, 0.06 + R() * 0.04, 0.05, CELL_DROP,
          -9.8, 0.3, 0, 0, 1, a, 0, FRONT_Z + 0.03, MODE_ALIGN, b.floor - 0.03 - R() * 0.1,
        );
      }
    } else if (kind === 'feather') {
      // floaty feathers drifting down, rocking side to side
      const colors = [0xffffff, 0xf3d9ff, 0xffd1ea, 0xe3c8ff];
      const n = 4;
      for (let k = 0; k < n; k++) {
        const base = (R() - 0.5) * 1.4;
        this.spawn(
          x + (R() - 0.5) * 0.08, y + (R() - 0.5) * 0.08,
          (R() - 0.5) * 1.4, 0.5 + R() * 0.7,
          colors[k % colors.length], 1.6 + R() * 0.9, 0.11 + R() * 0.04, 0.1, CELL_FEATHER,
          -1.2, 2.4, 0, 0, 1, base, 0, FRONT_Z + 0.02, MODE_SWAY, base,
        );
      }
    } else {
      // dizzy stars: pop out in a ring and drift up while spinning
      const colors = [0xffd84a, 0xffe98a, 0xffc23d];
      const n = 6;
      const phase = R() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2;
        const sp = 0.7 + R() * 0.3;
        this.spawn(
          x + Math.cos(a) * 0.06, y + Math.sin(a) * 0.06,
          Math.cos(a) * sp, Math.sin(a) * sp * 0.6 + 0.6,
          colors[k % colors.length], 1 + R() * 0.3, 0.17, 0.11, CELL_STAR,
          -0.5, 1.8, (R() < 0.5 ? -1 : 1) * (3 + R() * 3), 0, 1,
        );
      }
    }
  }

  update(dt: number, time: number) {
    if (this.aliveCount === 0) {
      if (this.dirty) this.flush();
      return;
    }
    const b = getRoomBounds();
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
      const i3 = i * 3, i2 = i * 2;
      const dragK = Math.exp(-this.drag[i] * dt);
      v[i2] *= dragK;
      v[i2 + 1] = v[i2 + 1] * dragK + this.gravity[i] * dt;
      p[i3] += v[i2] * dt;
      p[i3 + 1] += v[i2 + 1] * dt;
      const md = this.mode[i];
      if (md === MODE_SWAY) {
        v[i2] += Math.cos(age * 3.1 + i) * 2.2 * dt;
        this.rot[i] = this.param[i] + Math.sin(age * 4.2 + i) * 0.7;
      } else if (md === MODE_ALIGN) {
        this.rot[i] = Math.atan2(v[i2 + 1], v[i2]);
        if (p[i3 + 1] < this.param[i] && v[i2 + 1] < 0) {
          this.age[i] = life; // landed: gone next frame
        }
      }
      const r = this.size[i] * 0.3;
      if (md !== MODE_ALIGN && md !== MODE_PUDDLE && p[i3 + 1] < b.floor + r && v[i2 + 1] < 0) {
        p[i3 + 1] = b.floor + r;
        v[i2 + 1] = this.bounce[i] ? Math.abs(v[i2 + 1]) * 0.38 : 0;
        v[i2] *= 0.65;
        this.spin[i] *= 0.5;
      }
      if (this.bounce[i]) {
        if (p[i3] < b.left + r) { p[i3] = b.left + r; v[i2] = Math.abs(v[i2]) * 0.4; }
        else if (p[i3] > b.right - r) { p[i3] = b.right - r; v[i2] = -Math.abs(v[i2]) * 0.4; }
      }

      const t = age / life;
      const c = this.cell[i];
      if (md === MODE_PUDDLE) {
        this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.min(1, age / 0.3);
        this.alpha[i] = this.alpha0[i] * (t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3);
        continue;
      }
      const instant = c === CELL_RING || c === CELL_POW || c === CELL_STREAK;
      const popIn = instant ? 1 : Math.min(1, age / 0.08);
      const ease = 1 - (1 - t) * (1 - t);
      let s = (this.size0[i] + (this.size1[i] - this.size0[i]) * ease) * (0.4 + 0.6 * popIn);
      if (c === CELL_POW && t < 0.25) s *= 0.75 + t; // overshoot pop
      if (this.twinkle[i] > 0) s *= 0.75 + 0.25 * Math.sin(time * 28 + i * 1.7);
      this.size[i] = s;
      const fadeOut = c === CELL_RING ? 1 - t : t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      this.alpha[i] = this.alpha0[i] * fadeOut * (c === CELL_RING ? 1 : fadeOut);
      if (c !== CELL_STREAK && md === MODE_NORMAL) this.rot[i] += this.spin[i] * dt;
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
