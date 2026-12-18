/**
 * Photo-like fixture scenes for the capture pipeline (served by Vite, driven by
 * tests/fixtures/make-real-fixtures.mjs). Each scene renders:
 *   - a "phone photo": PBR lighting + environment, soft VSM shadows, textured/gradient
 *     backgrounds, optional reflections, distractor objects, then camera-ish post (supersampling,
 *     blur, tint, vignette, sensor noise) and JPEG compression;
 *   - an exact ground-truth mask of the subject only (no shadow, reflection or distractors).
 * window.__scenes: names; window.__render(name) -> { photo, mask (data URLs), rotate, w, h }.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

// ---------------------------------------------------------------------------------------------
// deterministic randomness + procedural textures
let seed = 1;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = () => { let s = 0; for (let i = 0; i < 4; i++) s += rnd(); return (s - 2) * 1.7; };

function tex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = 1, noise = 0): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d')!;
  draw(c);
  if (noise) {
    const id = c.getImageData(0, 0, w, h);
    for (let i = 0; i < id.data.length; i += 4) { const n = gauss() * noise; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; }
    c.putImageData(id, 0, 0);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  return t;
}
const css = (c: number) => '#' + c.toString(16).padStart(6, '0');
const shade = (c: number, k: number) => { const col = new THREE.Color(c); col.multiplyScalar(k); return '#' + col.getHexString(); };

const wood = (base: number, rep = 2) => tex(512, 512, (c) => {
  c.fillStyle = css(base); c.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 2) {
    const k = 0.82 + 0.18 * Math.sin(y * 0.09 + Math.sin(y * 0.013) * 6) + (rnd() - 0.5) * 0.08;
    c.fillStyle = shade(base, k); c.globalAlpha = 0.55; c.fillRect(0, y, 512, 2);
  }
  c.globalAlpha = 1;
  for (let i = 0; i < 8; i++) { c.fillStyle = css(0x000000); c.globalAlpha = 0.25; c.fillRect(0, Math.floor(rnd() * 8) * 64, 512, 2); }
  c.globalAlpha = 1;
}, rep, 5);
const tiles = (base: number, grout: number, n: number, rep = 3) => tex(512, 512, (c) => {
  c.fillStyle = css(grout); c.fillRect(0, 0, 512, 512);
  const s = 512 / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { c.fillStyle = shade(base, 0.95 + rnd() * 0.08); c.fillRect(x * s + 3, y * s + 3, s - 6, s - 6); }
}, rep, 3);
const fabric = (base: number, rep = 4, amp = 10) => tex(256, 256, (c) => {
  c.fillStyle = css(base); c.fillRect(0, 0, 256, 256);
  c.globalAlpha = 0.12;
  for (let i = 0; i < 256; i += 3) { c.fillStyle = '#000'; c.fillRect(i, 0, 1, 256); c.fillStyle = '#fff'; c.fillRect(0, i, 256, 1); }
  c.globalAlpha = 1;
}, rep, amp);
const rug = (rep = 2) => tex(512, 512, (c) => {
  const cols = ['#b8452f', '#e2b04a', '#2f5d8a', '#efe3c8', '#6b2f3a'];
  c.fillStyle = cols[3]; c.fillRect(0, 0, 512, 512);
  for (let y = -64; y < 576; y += 64) for (let x = -64; x < 576; x += 64) {
    c.fillStyle = cols[((x + y) / 64 + 10) % 5 | 0];
    c.beginPath(); c.moveTo(x + 32, y); c.lineTo(x + 64, y + 32); c.lineTo(x + 32, y + 64); c.lineTo(x, y + 32); c.fill();
    c.fillStyle = cols[((x - y) / 64 + 13) % 5 | 0];
    c.beginPath(); c.arc(x + 32, y + 32, 9, 0, 7); c.fill();
  }
}, rep, 8);
const wall = (top: number, bottom: number, amp = 3, pattern = false) => tex(512, 512, (c) => {
  const g = c.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, css(top)); g.addColorStop(1, css(bottom));
  c.fillStyle = g; c.fillRect(0, 0, 512, 512);
  if (pattern) {
    c.globalAlpha = 0.18;
    for (let y = 0; y < 512; y += 48) for (let x = (y / 48) % 2 ? 24 : 0; x < 512; x += 48) { c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, 7, 0, 7); c.fill(); }
    c.globalAlpha = 1;
  }
}, 1, amp);

// ---------------------------------------------------------------------------------------------
// materials + primitives
const std = (color: number, rough = 0.6, metal = 0, map?: THREE.Texture) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, map: map ?? null });
function mesh(g: THREE.BufferGeometry, m: THREE.Material, p: [number, number, number] = [0, 0, 0], s?: [number, number, number], r?: [number, number, number]) {
  const o = new THREE.Mesh(g, m);
  o.position.set(...p);
  if (s) o.scale.set(...s);
  if (r) o.rotation.set(...r);
  o.castShadow = true; o.receiveShadow = true;
  return o;
}
const sph = (r = 1) => new THREE.SphereGeometry(r, 48, 32);

interface Scene {
  w: number; h: number;
  build(s: THREE.Scene): { subject: THREE.Object3D; extras?: THREE.Object3D[]; hideInMask?: THREE.Object3D[] };
  /** Camera: azimuth/elevation (deg), fraction of frame height the subject fills, subject centre in the frame (0..1). */
  cam: { az: number; el: number; fill: number; at?: [number, number]; fov?: number };
  light: { dir: [number, number, number]; key: number; hemi: number; env: number; warm?: number; radius?: number };
  post: { blur?: number; noise?: number; tint?: string; vignette?: number; quality?: number; exposure?: number };
  rotate?: boolean;
}

function room(s: THREE.Scene, floor: THREE.Material, wallMat: THREE.Material, wallZ = -1.2, floorY = 0) {
  s.add(mesh(new THREE.PlaneGeometry(12, 12), floor, [0, floorY, 0], undefined, [-Math.PI / 2, 0, 0]));
  s.add(mesh(new THREE.PlaneGeometry(12, 6), wallMat, [0, floorY + 3, wallZ]));
}

function bear(color: number, light: number): THREE.Group {
  const g = new THREE.Group();
  const fur = std(color, 0.95, 0, fabric(color, 3, 14));
  const lite = std(light, 0.9, 0, fabric(light, 3, 8));
  const dark = std(0x1a1210, 0.3);
  g.add(mesh(sph(), fur, [0, 0.36, 0], [0.3, 0.34, 0.26]));
  g.add(mesh(sph(), lite, [0, 0.32, 0.12], [0.18, 0.2, 0.16]));
  g.add(mesh(sph(0.23), fur, [0, 0.83, 0]));
  for (const sx of [-1, 1]) {
    g.add(mesh(sph(0.08), fur, [sx * 0.17, 1.02, -0.02]));
    g.add(mesh(sph(0.045), lite, [sx * 0.17, 1.02, 0.03]));
    g.add(mesh(sph(0.03), dark, [sx * 0.08, 0.88, 0.2]));
    g.add(mesh(new THREE.CapsuleGeometry(0.075, 0.22, 8, 16), fur, [sx * 0.3, 0.45, 0.06], undefined, [0.3, 0, sx * 0.6]));
    g.add(mesh(sph(), fur, [sx * 0.16, 0.1, 0.14], [0.11, 0.1, 0.16]));
  }
  g.add(mesh(sph(), lite, [0, 0.77, 0.19], [0.1, 0.075, 0.07]));
  g.add(mesh(sph(0.032), dark, [0, 0.79, 0.26]));
  return g;
}

function mug(color: number, inside = 0x3b2313): THREE.Group {
  const g = new THREE.Group();
  const cer = std(color, 0.25);
  g.add(mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.62, 64, 1, true), cer, [0, 0.31, 0]));
  const inner = new THREE.MeshStandardMaterial({ color, roughness: 0.3, side: THREE.BackSide });
  g.add(mesh(new THREE.CylinderGeometry(0.28, 0.26, 0.6, 64, 1, true), inner, [0, 0.32, 0]));
  g.add(mesh(new THREE.TorusGeometry(0.29, 0.012, 8, 64), cer, [0, 0.62, 0], undefined, [Math.PI / 2, 0, 0]));
  g.add(mesh(new THREE.CircleGeometry(0.275, 48), std(inside, 0.2), [0, 0.52, 0], undefined, [-Math.PI / 2, 0, 0]));
  g.add(mesh(new THREE.CircleGeometry(0.27, 48), cer, [0, 0.002, 0], undefined, [Math.PI / 2, 0, 0]));
  g.add(mesh(new THREE.TorusGeometry(0.17, 0.045, 20, 48, Math.PI), cer, [0.27, 0.33, 0], undefined, [0, 0, -Math.PI / 2]));
  return g;
}

function washer(): THREE.Group {
  const g = new THREE.Group();
  const body = std(0xeeeeec, 0.35);
  g.add(mesh(new THREE.BoxGeometry(0.6, 0.85, 0.6), body, [0, 0.445, 0]));
  g.add(mesh(new THREE.BoxGeometry(0.6, 0.14, 0.02), std(0xd8d9db, 0.3), [0, 0.8, 0.305]));
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.07, 0.01), std(0x22303a, 0.2), [0.05, 0.8, 0.317]));
  g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 24), std(0xb0b4b8, 0.3, 0.8), [0.2, 0.8, 0.32], undefined, [Math.PI / 2, 0, 0]));
  g.add(mesh(new THREE.BoxGeometry(0.18, 0.08, 0.01), std(0xe2e2e2, 0.4), [-0.18, 0.8, 0.317]));
  g.add(mesh(new THREE.TorusGeometry(0.2, 0.035, 20, 64), std(0xa9adb2, 0.25, 0.9), [0, 0.4, 0.31]));
  g.add(mesh(new THREE.CircleGeometry(0.19, 64), new THREE.MeshPhysicalMaterial({ color: 0x1b2633, roughness: 0.05, clearcoat: 1 }), [0, 0.4, 0.306]));
  for (const x of [-0.25, 0.25]) g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16), std(0x333333), [x, 0.01, 0.25]));
  return g;
}

function sneaker(): THREE.Group {
  const g = new THREE.Group();
  const red = std(0xc8322b, 0.7, 0, fabric(0xc8322b, 6, 6));
  g.add(mesh(new THREE.CapsuleGeometry(0.09, 0.5, 8, 24), std(0xf4f1ea, 0.6), [0, 0.05, 0], [1, 0.55, 1.15], [0, 0, Math.PI / 2]));
  g.add(mesh(sph(), red, [-0.08, 0.15, 0], [0.26, 0.13, 0.11]));
  g.add(mesh(sph(), red, [-0.2, 0.22, 0], [0.12, 0.13, 0.1]));
  g.add(mesh(sph(), std(0xf4f1ea, 0.6), [0.24, 0.1, 0], [0.12, 0.07, 0.1]));
  for (let i = 0; i < 4; i++) g.add(mesh(new THREE.BoxGeometry(0.02, 0.012, 0.13), std(0xffffff), [0.04 - i * 0.055, 0.27 - i * 0.006, 0], undefined, [0, 0, 0.3]));
  return g;
}

function robot(): THREE.Group {
  const g = new THREE.Group();
  const red = std(0xd8342c, 0.35), blue = std(0x2a62c9, 0.35), grey = std(0xb9bec4, 0.3, 0.6);
  g.add(mesh(new THREE.BoxGeometry(0.36, 0.4, 0.24), red, [0, 0.52, 0]));
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.22, 0.22), grey, [0, 0.86, 0]));
  for (const sx of [-1, 1]) {
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 24), new THREE.MeshStandardMaterial({ color: 0x66f0ff, emissive: 0x33c8ff, emissiveIntensity: 1.5 }), [sx * 0.07, 0.88, 0.115], undefined, [Math.PI / 2, 0, 0]));
    g.add(mesh(new THREE.BoxGeometry(0.08, 0.3, 0.1), blue, [sx * 0.24, 0.5, 0], undefined, [0, 0, sx * 0.15]));
    g.add(mesh(new THREE.BoxGeometry(0.11, 0.3, 0.13), blue, [sx * 0.09, 0.17, 0]));
    g.add(mesh(new THREE.BoxGeometry(0.14, 0.05, 0.2), grey, [sx * 0.09, 0.025, 0.02]));
  }
  g.add(mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.12), grey, [0, 1.02, 0]));
  g.add(mesh(sph(0.03), new THREE.MeshStandardMaterial({ color: 0xffd23a, emissive: 0xff9a00, emissiveIntensity: 0.6 }), [0, 1.09, 0]));
  return g;
}

function bottle(): THREE.Group {
  const g = new THREE.Group();
  const pts: THREE.Vector2[] = [];
  const prof = [[0, 0], [0.12, 0], [0.13, 0.02], [0.13, 0.5], [0.11, 0.6], [0.05, 0.72], [0.045, 0.85], [0, 0.85]];
  for (const [x, y] of prof) pts.push(new THREE.Vector2(x, y));
  g.add(mesh(new THREE.LatheGeometry(pts, 64), new THREE.MeshPhysicalMaterial({ color: 0x2c6b36, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 })));
  g.add(mesh(new THREE.CylinderGeometry(0.133, 0.133, 0.2, 64, 1, true), std(0xd9c8a0, 0.7), [0, 0.3, 0]));
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 32), std(0xc9a640, 0.3, 0.8), [0, 0.86, 0]));
  return g;
}

function plant(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.36, 48), std(0xb8582c, 0.8), [0, 0.18, 0]));
  g.add(mesh(new THREE.TorusGeometry(0.22, 0.025, 12, 48), std(0xa84d24, 0.8), [0, 0.36, 0], undefined, [Math.PI / 2, 0, 0]));
  g.add(mesh(new THREE.CircleGeometry(0.21, 32), std(0x3b2a1e, 1), [0, 0.34, 0], undefined, [-Math.PI / 2, 0, 0]));
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + rnd() * 0.3, tilt = 0.25 + rnd() * 0.6, len = 0.4 + rnd() * 0.3;
    const leaf = mesh(new THREE.ConeGeometry(0.035, len, 8), std(rnd() > 0.5 ? 0x2f8a3a : 0x4caf50, 0.6), [0, 0, 0], [1, 1, 0.35]);
    const piv = new THREE.Group();
    leaf.position.y = len / 2;
    piv.add(leaf);
    piv.position.set(Math.cos(a) * 0.05, 0.34, Math.sin(a) * 0.05);
    piv.rotation.set(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt);
    g.add(piv);
  }
  return g;
}

function headphones(): THREE.Group {
  const g = new THREE.Group();
  const blk = std(0x161616, 0.45), pad = std(0x262626, 0.9, 0, fabric(0x262626, 4, 6));
  g.add(mesh(new THREE.TorusGeometry(0.26, 0.028, 16, 64, Math.PI), blk, [0, 0.13, 0], [1, 1, 1.6]));
  for (const sx of [-1, 1]) {
    g.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 40), blk, [sx * 0.26, 0.1, 0], undefined, [0, 0, Math.PI / 2]));
    g.add(mesh(new THREE.TorusGeometry(0.085, 0.03, 16, 40), pad, [sx * 0.22, 0.1, 0], undefined, [0, Math.PI / 2, 0]));
  }
  g.rotation.x = -0.15;
  return g;
}

function banana(): THREE.Group {
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.42, 0.2, 0), new THREE.Vector3(-0.2, 0.08, 0), new THREE.Vector3(0.1, 0.06, 0), new THREE.Vector3(0.36, 0.16, 0), new THREE.Vector3(0.45, 0.3, 0)]);
  const tube = new THREE.TubeGeometry(curve, 64, 0.07, 20, false);
  g.add(mesh(tube, std(0xf0cf35, 0.55)));
  g.add(mesh(new THREE.CylinderGeometry(0.02, 0.035, 0.1, 12), std(0x6b5a2a, 0.8), [0.48, 0.37, 0], undefined, [0, 0, -0.5]));
  g.add(mesh(sph(0.045), std(0x3b2a18, 0.8), [-0.43, 0.2, 0]));
  g.position.y = 0.03;
  return g;
}

function duck(): THREE.Group {
  const g = new THREE.Group();
  const y = std(0xf5c518, 0.3);
  g.add(mesh(sph(), y, [0, 0.2, 0], [0.32, 0.2, 0.24]));
  g.add(mesh(sph(), y, [-0.28, 0.27, 0], [0.12, 0.1, 0.1], [0, 0, 0.6]));
  g.add(mesh(sph(0.16), y, [0.17, 0.48, 0]));
  g.add(mesh(sph(), std(0xff7a1a, 0.3), [0.33, 0.45, 0], [0.09, 0.035, 0.07]));
  for (const sz of [-1, 1]) g.add(mesh(sph(0.025), std(0x111111, 0.2), [0.26, 0.53, sz * 0.08]));
  return g;
}

function catPlush(): THREE.Group {
  const g = new THREE.Group();
  const fur = std(0xe0873a, 0.95, 0, fabric(0xe0873a, 3, 12)), cream = std(0xf6e2c4, 0.95);
  g.add(mesh(sph(), fur, [0, 0.27, 0], [0.24, 0.27, 0.2]));
  g.add(mesh(sph(), cream, [0, 0.25, 0.1], [0.14, 0.17, 0.12]));
  g.add(mesh(sph(0.2), fur, [0, 0.66, 0]));
  for (const sx of [-1, 1]) {
    g.add(mesh(new THREE.ConeGeometry(0.07, 0.13, 16), fur, [sx * 0.12, 0.86, 0], undefined, [0, 0, -sx * 0.3]));
    g.add(mesh(sph(0.028), std(0x1a2a12, 0.2), [sx * 0.07, 0.7, 0.18]));
    g.add(mesh(sph(), fur, [sx * 0.12, 0.05, 0.12], [0.08, 0.06, 0.12]));
  }
  g.add(mesh(new THREE.TorusGeometry(0.18, 0.04, 12, 32, Math.PI * 0.9), fur, [0.2, 0.18, -0.08], undefined, [0, 0.4, -0.4]));
  return g;
}

// ---------------------------------------------------------------------------------------------
const SCENES: Record<string, Scene> = {
  'bear-table': {
    w: 1200, h: 900, cam: { az: 8, el: 14, fill: 0.62, at: [0.5, 0.52] },
    light: { dir: [-2, 2.5, 2.5], key: 2.8, hemi: 0.35, env: 0.4, warm: 0xffe2b8, radius: 6 },
    post: { noise: 4, vignette: 0.25, quality: 0.82 },
    build(s) { room(s, std(0xffffff, 0.55, 0, wood(0x9a6a3e)), std(0xffffff, 0.95, 0, wall(0xe9dcc6, 0xcdbb9e, 3))); const b = bear(0x8a5a33, 0xd9b48a); s.add(b); return { subject: b }; },
  },
  'mug-white': {
    w: 1200, h: 900, cam: { az: 18, el: 20, fill: 0.5, at: [0.5, 0.55] },
    light: { dir: [1, 4, 1.5], key: 1.6, hemi: 0.7, env: 0.8, radius: 14 },
    post: { noise: 3, quality: 0.8, exposure: 1.05 },
    build(s) { room(s, std(0xf1f0ee, 0.7), std(0xf4f4f2, 0.95, 0, wall(0xf7f7f5, 0xe9e9e7, 2))); const m = mug(0xf6f6f4, 0x4a2a14); s.add(m); return { subject: m }; },
  },
  'washer-laundry': {
    w: 900, h: 1200, cam: { az: 12, el: 18, fill: 0.6, at: [0.5, 0.55], fov: 55 },
    light: { dir: [1.5, 4, 3], key: 1.4, hemi: 0.6, env: 0.7 },
    post: { noise: 5, quality: 0.78, vignette: 0.2 },
    build(s) {
      room(s, std(0xffffff, 0.6, 0, tiles(0x8d8a86, 0x5a5856, 6, 4)), std(0xffffff, 0.6, 0, tiles(0xf2f2f0, 0xd0d0cc, 8, 3)), -0.55);
      const w = washer(); s.add(w);
      const basket = mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.3, 24), std(0x4a88c7, 0.7), [-0.75, 0.15, 0.1]);
      s.add(basket);
      return { subject: w, extras: [basket] };
    },
  },
  'sneaker-rug': {
    w: 1200, h: 900, cam: { az: -5, el: 32, fill: 0.36, at: [0.36, 0.62] },
    light: { dir: [2, 3, 1], key: 2, hemi: 0.5, env: 0.5 },
    post: { noise: 5, quality: 0.8 },
    build(s) { room(s, std(0xffffff, 0.95, 0, rug(3)), std(0xffffff, 0.9, 0, wall(0xd6cfc2, 0xbfb6a6, 3)), -2.5); const k = sneaker(); s.add(k); return { subject: k }; },
  },
  'robot-glossy': {
    w: 900, h: 1200, cam: { az: 15, el: 16, fill: 0.58, at: [0.52, 0.5] },
    light: { dir: [-1.5, 3, 2], key: 2.2, hemi: 0.4, env: 0.6 },
    post: { noise: 4, quality: 0.82, vignette: 0.3 },
    build(s) {
      const refl = new Reflector(new THREE.PlaneGeometry(12, 12), { textureWidth: 1024, textureHeight: 1024, color: 0x777777 });
      refl.rotation.x = -Math.PI / 2; refl.position.y = -0.001; s.add(refl);
      const glaze = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.35, transparent: true, opacity: 0.55 });
      s.add(mesh(new THREE.PlaneGeometry(12, 12), glaze, [0, 0, 0], undefined, [-Math.PI / 2, 0, 0]));
      s.add(mesh(new THREE.PlaneGeometry(12, 6), std(0xffffff, 0.9, 0, wall(0x8fa3b8, 0x3e4a5a, 3)), [0, 3, -1.6]));
      const r = robot(); s.add(r); return { subject: r, hideInMask: [refl] };
    },
  },
  'bottle-green': {
    w: 900, h: 1200, cam: { az: 0, el: 10, fill: 0.55, at: [0.5, 0.5] },
    light: { dir: [-2, 3, 2.5], key: 1.6, hemi: 0.6, env: 0.6 },
    post: { noise: 4, quality: 0.8, tint: 'rgba(120,160,120,0.08)' },
    build(s) { room(s, std(0x7f9a78, 0.8, 0, fabric(0x7f9a78, 6, 5)), std(0xffffff, 0.95, 0, wall(0x6f8a6c, 0x5c7559, 3, true))); const b = bottle(); s.add(b); return { subject: b }; },
  },
  'plant-can': {
    w: 1200, h: 900, cam: { az: 0, el: 15, fill: 0.62, at: [0.46, 0.5] },
    light: { dir: [2.5, 2.2, 0.8], key: 3.4, hemi: 0.3, env: 0.35, radius: 3, warm: 0xfff1dc },
    post: { noise: 4, quality: 0.8 },
    build(s) {
      room(s, std(0xffffff, 0.5, 0, wood(0xc9a77c, 3)), std(0xffffff, 0.95, 0, wall(0xf0ede6, 0xdad4c8, 3)));
      const p = plant(); s.add(p);
      const can = new THREE.Group();
      can.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.25, 32), std(0xc4161c, 0.3, 0.6), [0, 0.125, 0]));
      can.add(mesh(new THREE.CylinderGeometry(0.065, 0.07, 0.015, 32), std(0xcccccc, 0.2, 1), [0, 0.255, 0]));
      can.position.set(0.86, 0, 0.1); s.add(can);
      return { subject: p, extras: [can] };
    },
  },
  'headphones-dark': {
    w: 1200, h: 900, cam: { az: 0, el: 38, fill: 0.42, at: [0.54, 0.55] },
    light: { dir: [-1, 3, 1], key: 0.9, hemi: 0.25, env: 0.3, warm: 0xffd6a0 },
    post: { noise: 11, quality: 0.75, vignette: 0.45, exposure: 0.9 },
    build(s) { room(s, std(0xffffff, 0.45, 0, wood(0x3a2618, 2)), std(0x2a2a2e, 0.9), -1.5); const h = headphones(); s.add(h); return { subject: h }; },
  },
  'banana-rotated': {
    w: 900, h: 1200, cam: { az: 0, el: 55, fill: 0.24, at: [0.5, 0.5] }, rotate: true,
    light: { dir: [1, 4, 1], key: 1.8, hemi: 0.6, env: 0.6 },
    post: { noise: 4, quality: 0.8 },
    build(s) { room(s, std(0xffffff, 0.6, 0, wood(0x7d8a96, 2)), std(0xdfe5ea, 0.9), -2.5); const b = banana(); s.add(b); return { subject: b }; },
  },
  'duck-backlit': {
    w: 1200, h: 900, cam: { az: 25, el: 12, fill: 0.36, at: [0.33, 0.6] },
    light: { dir: [-3, 2, -2], key: 2.8, hemi: 0.9, env: 1.0 },
    post: { noise: 6, quality: 0.62, blur: 1.1, exposure: 1.18 },
    build(s) {
      room(s, std(0xf3f3f3, 0.3), new THREE.MeshBasicMaterial({ color: 0xfafcff }), -1.4);
      s.add(mesh(new THREE.BoxGeometry(0.04, 3, 0.04), std(0x9aa3ad), [0.3, 1.5, -1.38]));
      const d = duck(); s.add(d); return { subject: d };
    },
  },
  'cat-sofa': {
    w: 1200, h: 900, cam: { az: -10, el: 15, fill: 0.6, at: [0.55, 0.52] },
    light: { dir: [2, 3, 2], key: 1.8, hemi: 0.5, env: 0.5, warm: 0xfff0dc },
    post: { noise: 6, quality: 0.78, vignette: 0.2 },
    build(s) {
      const sofa = std(0xc27a45, 0.95, 0, fabric(0xc27a45, 5, 12));
      room(s, std(0xffffff, 0.7, 0, wood(0x6d4a2e)), std(0xffffff, 0.95, 0, wall(0xe8e0d4, 0xd8cfc0, 3)), -2);
      s.add(mesh(new THREE.BoxGeometry(3, 0.45, 1.2), sofa, [0, -0.225, -0.2]));
      s.add(mesh(new THREE.BoxGeometry(3, 1.0, 0.3), sofa, [0, 0.4, -0.75]));
      const c = catPlush(); s.add(c); return { subject: c };
    },
  },
};

// ---------------------------------------------------------------------------------------------
async function render(name: string) {
  const sc = SCENES[name];
  seed = [...name].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) | 0;
  const SS = 2, W = sc.w, H = sc.h;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W * SS, H * SS);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = sc.post.exposure ?? 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = sc.light.env;
  const { subject, extras = [], hideInMask = [] } = sc.build(scene);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a7d6a, sc.light.hemi);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(sc.light.warm ?? 0xffffff, sc.light.key);
  const box = new THREE.Box3().setFromObject(subject);
  const ctr = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  key.position.copy(ctr).add(new THREE.Vector3(...sc.light.dir));
  key.target.position.copy(ctr);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = sc.light.radius ?? 10;
  key.shadow.blurSamples = 20;
  key.shadow.bias = -0.0005;
  const sc2 = Math.max(size.x, size.y, size.z) * 2.5 + 0.6;
  Object.assign(key.shadow.camera, { left: -sc2, right: sc2, top: sc2, bottom: -sc2, near: 0.1, far: 20 });
  scene.add(key, key.target);

  const fov = sc.cam.fov ?? 50;
  const camera = new THREE.PerspectiveCamera(fov, W / H, 0.05, 50);
  const az = THREE.MathUtils.degToRad(sc.cam.az), el = THREE.MathUtils.degToRad(sc.cam.el);
  const dist = (size.y / sc.cam.fill) / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) + size.z / 2;
  camera.position.set(ctr.x + Math.sin(az) * Math.cos(el) * dist, ctr.y + Math.sin(el) * dist, ctr.z + Math.cos(az) * Math.cos(el) * dist);
  camera.lookAt(ctr);
  const [ax, ay] = sc.cam.at ?? [0.5, 0.5];
  camera.setViewOffset(W * SS, H * SS, (0.5 - ax) * W * SS, (0.5 - ay) * H * SS, W * SS, H * SS);
  camera.updateProjectionMatrix();

  // ---- photo pass
  renderer.render(scene, camera);
  const photo = document.createElement('canvas');
  photo.width = W; photo.height = H;
  const pc = photo.getContext('2d')!;
  pc.imageSmoothingQuality = 'high';
  if (sc.post.blur) pc.filter = `blur(${sc.post.blur}px)`;
  pc.drawImage(renderer.domElement, 0, 0, W, H);
  pc.filter = 'none';
  if (sc.post.tint) { pc.fillStyle = sc.post.tint; pc.fillRect(0, 0, W, H); }
  if (sc.post.vignette) {
    const g = pc.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${sc.post.vignette})`);
    pc.fillStyle = g; pc.fillRect(0, 0, W, H);
  }
  if (sc.post.noise) {
    const id = pc.getImageData(0, 0, W, H), n = sc.post.noise;
    for (let i = 0; i < id.data.length; i += 4) {
      const l = gauss() * n;
      id.data[i] += l + gauss() * n * 0.4; id.data[i + 1] += l + gauss() * n * 0.4; id.data[i + 2] += l + gauss() * n * 0.4;
    }
    pc.putImageData(id, 0, 0);
  }

  // ---- mask pass: subject white, everything else black, no lighting
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const black = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
  const inSubject = new Set<THREE.Object3D>();
  subject.traverse((o) => inSubject.add(o));
  void extras;
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = inSubject.has(o) ? white : black; });
  for (const o of hideInMask) o.visible = false;
  scene.environment = null;
  renderer.render(scene, camera);
  const mask = document.createElement('canvas');
  mask.width = W; mask.height = H;
  const mc = mask.getContext('2d')!;
  mc.imageSmoothingQuality = 'high';
  mc.drawImage(renderer.domElement, 0, 0, W, H);

  // ---- portrait photo stored sideways (EXIF orientation 6 is added by the node script)
  let out = photo;
  if (sc.rotate) {
    out = document.createElement('canvas');
    out.width = H; out.height = W;
    const oc = out.getContext('2d')!;
    oc.translate(0, W); oc.rotate(-Math.PI / 2); oc.drawImage(photo, 0, 0);
  }
  const res = { photo: out.toDataURL('image/jpeg', sc.post.quality ?? 0.8), mask: mask.toDataURL('image/png'), rotate: !!sc.rotate, w: W, h: H };
  renderer.dispose(); pmrem.dispose();
  return res;
}

declare global { interface Window { __scenes: string[]; __render: typeof render } }
window.__scenes = Object.keys(SCENES);
window.__render = render;
