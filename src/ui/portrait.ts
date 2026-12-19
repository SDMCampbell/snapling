/**
 * Creature portrait: the flat pixel picture (2D models, size.z === 1) or a 3/4 cabinet projection
 * (legacy 3D models), with a chunky ink outline and googly eyes. Used for gallery cards, the reveal,
 * and as the stand-in creature when the live room is unavailable.
 * Pure canvas 2D, no three.js, ~5-20 ms for a 32^3 model.
 */
import type { VoxelModel } from '../core/contracts';
import { placeEyes } from '../avatar/eyeplace';
import { toPixels } from '../avatar/lattice';

const INK = '#2a2140';

interface Face { pts: number[]; color: string }

function shade(hex: number, k: number): string {
  let r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  if (k >= 1) {
    const t = k - 1; // lighten toward white
    r += (255 - r) * t; g += (255 - g) * t; b += (255 - b) * t;
  } else { r *= k; g *= k; b *= k; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export function renderPortrait(model: VoxelModel, size = 192, opts: { eyes?: boolean; shadow?: boolean } = {}): HTMLCanvasElement {
  const { x: sx, y: sy, z: sz } = model.size;
  const { data, palette } = model;
  const flat = sz <= 1;
  const kx = flat ? 0 : 0.42, ky = flat ? 0 : 0.34; // receding-axis offset per voxel of depth (up-right)
  const at = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? 0 : data[x + y * sx + z * sx * sy];

  // Unit-space faces, far to near (z ascending), then y, then x so nearer/upper faces paint last.
  const faces: Face[] = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const P = (X: number, Y: number, D: number, out: number[]) => {
    const px = X + D * kx, py = -(Y + D * ky);
    if (px < minX) minX = px; if (px > maxX) maxX = px;
    if (py < minY) minY = py; if (py > maxY) maxY = py;
    out.push(px, py);
  };
  for (let z = 0; z < sz; z++) {
    const d = sz - 1 - z;
    for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
      const v = at(x, y, z);
      if (!v) continue;
      const c = palette[v - 1] ?? 0xcccccc;
      if (!flat && !at(x, y + 1, z)) {
        const pts: number[] = [];
        P(x, y + 1, d, pts); P(x + 1, y + 1, d, pts); P(x + 1, y + 1, d + 1, pts); P(x, y + 1, d + 1, pts);
        faces.push({ pts, color: shade(c, 1.2) });
      }
      if (!flat && !at(x + 1, y, z)) {
        const pts: number[] = [];
        P(x + 1, y, d, pts); P(x + 1, y + 1, d, pts); P(x + 1, y + 1, d + 1, pts); P(x + 1, y, d + 1, pts);
        faces.push({ pts, color: shade(c, 0.74) });
      }
      if (!at(x, y, z + 1)) {
        const pts: number[] = [];
        P(x, y, d, pts); P(x + 1, y, d, pts); P(x + 1, y + 1, d, pts); P(x, y + 1, d, pts);
        faces.push({ pts, color: shade(c, 1.0) });
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  if (!faces.length) return canvas;

  const pad = size * 0.1;
  const w = maxX - minX, hgt = maxY - minY;
  let s = Math.min((size - pad * 2) / w, (size - pad * 2.3) / hgt);
  // Flat pixel art: whole-pixel cells on whole-pixel positions, so it stays crisp with no seams.
  if (flat && s >= 2) s = Math.floor(s);
  let ox = (size - w * s) / 2 - minX * s;
  let oy = (size - pad * 0.3 - hgt * s) / 2 - minY * s; // sit slightly low, room for the shadow
  if (flat) { ox = Math.round(ox); oy = Math.round(oy); }
  const T = (px: number) => px * s;

  // Layer 1: the creature itself.
  const body = document.createElement('canvas');
  body.width = body.height = size;
  const b = body.getContext('2d')!;
  b.lineJoin = 'round';
  b.lineWidth = Math.max(0.6, s * 0.08);
  for (const f of faces) {
    const p = f.pts;
    b.beginPath();
    b.moveTo(ox + T(p[0]), oy + T(p[1]));
    for (let i = 2; i < p.length; i += 2) b.lineTo(ox + T(p[i]), oy + T(p[i + 1]));
    b.closePath();
    b.fillStyle = f.color;
    b.fill();
    if (!flat) {
      b.strokeStyle = f.color; // hides hairline seams between faces
      b.stroke();
    }
  }

  if (opts.eyes !== false) drawEyes(b, model, (X, Y, D) => [ox + T(X + D * kx), oy + T(-(Y + D * ky))], s);

  // Layer 2: ink outline by dilating a tinted copy.
  const ink = document.createElement('canvas');
  ink.width = ink.height = size;
  const k = ink.getContext('2d')!;
  k.drawImage(body, 0, 0);
  k.globalCompositeOperation = 'source-in';
  k.fillStyle = INK;
  k.fillRect(0, 0, size, size);

  const g = canvas.getContext('2d')!;
  if (opts.shadow !== false) {
    const footY = oy + T(maxY) - s * 0.2;
    g.fillStyle = 'rgba(42,33,64,0.16)';
    g.beginPath();
    g.ellipse(size / 2 + s, Math.min(size - 4, footY + s * 0.6), (w * s) / 2.1, Math.max(3, size * 0.035), 0, 0, Math.PI * 2);
    g.fill();
  }
  const r = Math.max(1.5, size / 70);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.drawImage(ink, Math.cos(a) * r, Math.sin(a) * r);
  }
  g.drawImage(body, 0, 0);
  return canvas;
}

function drawEyes(
  ctx: CanvasRenderingContext2D,
  model: VoxelModel,
  proj: (X: number, Y: number, D: number) => [number, number],
  s: number,
) {
  const { x: sx, y: sy, z: sz } = model.size;
  const at = (x: number, y: number, z: number) => model.data[x + y * sx + z * sx * sy];
  // Bounding box of occupied voxels.
  let x0 = sx, x1 = -1, y0 = sy, y1 = -1;
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    if (!at(x, y, z)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return;
  const width = x1 - x0 + 1, height = y1 - y0 + 1;
  const frontZ = (x: number, y: number) => {
    const xi = Math.round(Math.min(sx - 1, Math.max(0, x))), yi = Math.round(Math.min(sy - 1, Math.max(0, y)));
    for (let z = sz - 1; z >= 0; z--) if (at(xi, yi, z)) return z;
    return -1;
  };
  let eyes: { x: number; y: number }[];
  let rad: number;
  const flat = sz <= 1;
  if (flat) {
    // Same placement and size as the live creature (and the eye editor).
    const e = placeEyes(model, toPixels(model));
    eyes = [e.left, e.right];
    rad = e.radiusPx * s;
  } else {
    const hint = model.meta.eyeHint;
    if (hint) eyes = [hint.left, hint.right].map((e) => ({ x: e.x, y: e.y }));
    else {
      const cx = (x0 + x1 + 1) / 2, ey = y0 + height * 0.68;
      const dx = Math.max(1.6, width * 0.17);
      eyes = [{ x: cx - dx, y: ey }, { x: cx + dx, y: ey }];
    }
    rad = Math.min(Math.max(1.4, width * 0.11), height * 0.16) * s;
  }
  for (const e of eyes) {
    const z = flat ? 0 : frontZ(e.x, e.y);
    if (z < 0) continue;
    const d = sz - 1 - z;
    const [px, py] = proj(e.x, e.y, d - 0.15);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.2, rad * 0.22);
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(px + rad * 0.12, py + rad * 0.18, rad * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px + rad * 0.28, py - rad * 0.02, rad * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function portraitDataUrl(model: VoxelModel, size = 192): string {
  try { return renderPortrait(model, size).toDataURL('image/png'); } catch { return ''; }
}
