import * as THREE from 'three';
import type { VoxelModel } from '../core/contracts';
import type { RoomBounds } from '../engine/bounds';

/**
 * Pixel-art wall decor for the 2D room, drawn into small canvases (nearest filtering, so the art
 * pixels match the creature's): a window with sky, clouds and curtains, and a WANTED poster that
 * shows the current creature (it's the room where the thing that wronged you gets what's coming).
 * Unlit quads just in front of the backdrop, so the creature's drop shadow still falls on them.
 */

const INK = '#7a4552';
const OUT = '#5a3442';

/** 5-row pixel glyphs for the poster lettering (variable width). */
const GLYPHS: Record<string, string[]> = {
  W: ['10001', '10001', '10101', '10101', '01010'],
  A: ['010', '101', '111', '101', '101'],
  N: ['10001', '11001', '10101', '10011', '10001'],
  T: ['111', '010', '010', '010', '010'],
  E: ['111', '100', '110', '100', '111'],
  D: ['110', '101', '101', '101', '110'],
  R: ['110', '101', '110', '101', '101'],
  C: ['011', '100', '100', '100', '011'],
  U: ['101', '101', '101', '101', '111'],
  G: ['0111', '1000', '1011', '1001', '0111'],
  H: ['101', '101', '111', '101', '101'],
};

function pixelText(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  g.fillStyle = color;
  for (const ch of text) {
    const rows = GLYPHS[ch];
    if (rows) rows.forEach((row, j) => [...row].forEach((b, i) => { if (b === '1') g.fillRect(x + i, y + j, 1, 1); }));
    x += (rows?.[0].length ?? 3) + 1;
  }
}

function makeTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const WIN_W = 40, WIN_H = 46;
export type WindowTime = 'day' | 'dusk' | 'night';
function drawWindow(g: CanvasRenderingContext2D, time: WindowTime = 'day') {
  g.clearRect(0, 0, WIN_W, WIN_H);
  const fx = 5, fw = WIN_W - 10, fy = 1, fh = WIN_H - 7; // frame box (curtains overlap the sides)
  // outline + cream frame
  g.fillStyle = OUT; g.fillRect(fx, fy, fw, fh);
  g.fillStyle = '#fff6ee'; g.fillRect(fx + 1, fy + 1, fw - 2, fh - 2);
  // sky (banded, pale), inside the frame
  const sx = fx + 3, sy = fy + 3, sw = fw - 6, shh = fh - 6;
  const bands = time === 'night' ? ['#2c2a5e', '#353370', '#3f3c80', '#4a468e']
    : time === 'dusk' ? ['#ffb08a', '#ffc39a', '#ffd3ab', '#ffe2bd']
      : ['#bfe3fb', '#cdeafc', '#dbf0fd', '#e8f6fe'];
  bands.forEach((c, i) => { g.fillStyle = c; g.fillRect(sx, sy + Math.floor((shh * i) / bands.length), sw, Math.ceil(shh / bands.length)); });
  const cloud = (x: number, y: number, w: number, fill = '#ffffff', shade = '#e3eef8') => {
    g.fillStyle = fill;
    g.fillRect(x, y + 2, w, 3); g.fillRect(x + 2, y, Math.max(3, w - 6), 3); g.fillRect(x + 1, y + 1, w - 2, 3);
    g.fillStyle = shade; g.fillRect(x + 1, y + 4, w - 2, 1);
  };
  if (time === 'night') {
    // stars + a crescent moon in the top-right pane
    g.fillStyle = '#fff6c8';
    for (const [x, y] of [[2, 3], [9, 9], [5, 15], [12, 2], [3, 24], [11, 28], [20, 25], [24, 31], [6, 33], [17, 16]]) g.fillRect(sx + x, sy + y, 1, 1);
    g.fillStyle = '#fff1a8'; g.fillRect(sx + sw - 9, sy + 2, 5, 7); g.fillRect(sx + sw - 10, sy + 3, 7, 5);
    g.fillStyle = bands[0]; g.fillRect(sx + sw - 7, sy + 2, 4, 5); g.fillRect(sx + sw - 6, sy + 3, 4, 4); // bite: crescent
    cloud(sx + sw - 13, sy + shh - 12, 10, '#5b578f', '#4a467e');
  } else if (time === 'dusk') {
    // big low sun sinking behind the sill, lilac clouds
    const scx = sx + 10, r = 7;
    for (let dy = 1; dy <= r; dy++) {
      const hw = Math.round(Math.sqrt(r * r - (dy - 0.5) * (dy - 0.5)));
      g.fillStyle = dy > r - 2 ? '#ff7a50' : '#ff9a5c';
      g.fillRect(scx - hw, sy + shh - dy, hw * 2, 1);
    }
    g.fillStyle = '#ffc070'; g.fillRect(scx - 3, sy + shh - 3, 6, 3); // hot core
    g.fillStyle = 'rgba(255,122,80,0.35)'; g.fillRect(sx, sy + shh - 1, sw, 1); // glow along the horizon
    cloud(sx + 2, sy + 6, 11, '#f5c6e6', '#e3a9cf');
    cloud(sx + sw - 13, sy + 14, 10, '#f5c6e6', '#e3a9cf');
  } else {
    // sun peeking in the top-right pane
    g.fillStyle = '#ffe58a'; g.fillRect(sx + sw - 8, sy + 2, 5, 5); g.fillRect(sx + sw - 9, sy + 3, 7, 3); g.fillRect(sx + sw - 7, sy + 1, 3, 7);
    g.fillStyle = '#ffd23f'; g.fillRect(sx + sw - 7, sy + 3, 3, 3);
    cloud(sx + 2, sy + 6, 11);
    cloud(sx + sw - 13, sy + shh - 12, 10);
  }
  // muntins (cross)
  g.fillStyle = '#fff6ee';
  g.fillRect(sx + Math.floor(sw / 2) - 1, sy, 2, shh);
  g.fillRect(sx, sy + Math.floor(shh / 2) - 1, sw, 2);
  g.fillStyle = 'rgba(122,69,82,0.35)';
  g.fillRect(sx + Math.floor(sw / 2) + 1, sy, 1, shh);
  g.fillRect(sx, sy + Math.floor(shh / 2) + 1, sw, 1);
  // glass glints
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.fillRect(sx + 2, sy + shh - 5, 1, 3); g.fillRect(sx + 3, sy + shh - 6, 1, 2);
  // sill
  g.fillStyle = OUT; g.fillRect(fx - 2, fy + fh - 1, fw + 4, 4);
  g.fillStyle = '#f7d9cc'; g.fillRect(fx - 1, fy + fh, fw + 2, 2);
  // curtains (pink, gathered with a tie)
  const curtain = (x: number, flip: boolean) => {
    for (let y = 0; y < fh + 1; y++) {
      const tie = y > fh * 0.55 && y < fh * 0.62;
      const waist = y > fh * 0.45 && y < fh * 0.75;
      const w = waist ? 4 : 7;
      const x0 = flip ? x + 7 - w : x;
      g.fillStyle = OUT; g.fillRect(x0, y, w, 1);
      g.fillStyle = tie ? '#ffd23f' : (y % 6 < 3 ? '#ffb3cf' : '#ff9cc0');
      g.fillRect(x0 + (flip ? 1 : 0), y, w - 1, 1);
    }
  };
  curtain(0, false);
  curtain(WIN_W - 7, true);
  // curtain rod
  g.fillStyle = OUT; g.fillRect(0, 0, WIN_W, 2);
  g.fillStyle = '#ffd23f'; g.fillRect(0, 0, 2, 2); g.fillRect(WIN_W - 2, 0, 2, 2);
}

const POS_W = 32, POS_H = 47;
function drawPoster(g: CanvasRenderingContext2D, model: VoxelModel | null) {
  g.clearRect(0, 0, POS_W, POS_H);
  // paper with an outline and a dog-eared corner
  g.fillStyle = OUT; g.fillRect(0, 1, POS_W, POS_H - 1);
  g.fillStyle = '#fff1cf'; g.fillRect(1, 2, POS_W - 2, POS_H - 3);
  g.fillStyle = '#f6dfae';
  for (let i = 0; i < 4; i++) g.fillRect(POS_W - 2 - i, POS_H - 2 - (3 - i), 1 + i, 1); // curl
  g.fillStyle = 'rgba(122,69,82,0.12)'; g.fillRect(1, POS_H - 3, POS_W - 2, 1);
  // tape
  g.fillStyle = 'rgba(214,239,255,0.9)'; g.fillRect(2, 0, 6, 3); g.fillRect(POS_W - 8, 0, 6, 3);
  // WANTED
  pixelText(g, 'WANTED', 3, 4, '#d6336c');
  // mugshot box
  const bx = 4, by = 11, bw = 24, bh = 22;
  g.fillStyle = OUT; g.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
  g.fillStyle = '#ffe2c2'; g.fillRect(bx, by, bw, bh);
  g.fillStyle = 'rgba(122,69,82,0.12)';
  for (let y = by + 3; y < by + bh; y += 4) g.fillRect(bx, y, bw, 1); // height lines
  if (model) {
    // the creature's own pixels (front-most voxel per column), scaled to fit
    const sx = model.size.x, sy = model.size.y, sz = Math.max(1, model.size.z);
    const k = Math.min((bw - 2) / sx, (bh - 1) / sy);
    const dw = Math.max(1, Math.round(sx * k)), dh = Math.max(1, Math.round(sy * k));
    const ox = bx + Math.floor((bw - dw) / 2), oy = by + bh - dh;
    for (let py = 0; py < dh; py++) {
      for (let px = 0; px < dw; px++) {
        const vx = Math.min(sx - 1, Math.floor((px + 0.5) / k));
        const vy = Math.min(sy - 1, Math.floor((dh - 1 - py + 0.5) / k));
        let n = 0;
        for (let z = sz - 1; z >= 0 && !n; z--) n = model.data[vx + vy * sx + z * sx * sy];
        if (!n) continue;
        const c = model.palette[n - 1] ?? 0x999999;
        g.fillStyle = `#${c.toString(16).padStart(6, '0')}`;
        g.fillRect(ox + px, oy + py, 1, 1);
      }
    }
  } else {
    g.fillStyle = INK; g.fillRect(bx + 10, by + 7, 4, 6); g.fillRect(bx + 11, by + 15, 2, 2); // "?"
  }
  // REWARD + dollar-ish dots
  pixelText(g, 'REWARD', 4, 35, INK);
}

/**
 * K.O. stamp: CAUGHT across the lower half of the mugshot (the face stays visible), and from the
 * second K.O. on, a red tally mark per K.O. this session under REWARD (max 12 shown).
 */
function drawStamp(g: CanvasRenderingContext2D, kos: number) {
  if (kos <= 0) return;
  const red = '#e8364f';
  const x0 = 1, y0 = 22, w = 30, hh = 10;
  g.fillStyle = 'rgba(255,241,207,0.8)'; g.fillRect(x0 + 1, y0 + 1, w - 2, hh - 2);
  g.fillStyle = red;
  g.fillRect(x0, y0, w, 1); g.fillRect(x0, y0 + hh - 1, w, 1); g.fillRect(x0, y0, 1, hh); g.fillRect(x0 + w - 1, y0, 1, hh);
  // ink speckle: a stamp is never perfect
  g.clearRect(x0 + 6, y0, 2, 1); g.clearRect(x0 + w - 1, y0 + 3, 1, 2); g.clearRect(x0 + 16, y0 + hh - 1, 3, 1);
  pixelText(g, 'CAUGHT', x0 + 3, y0 + 3, red);
  if (kos > 1) {
    const n = Math.min(12, kos);
    // tally groups of five: four bars and a slash
    let tx = 3;
    for (let i = 0; i < n; i++) {
      if (i % 5 === 4) { for (let k = 0; k < 4; k++) g.fillRect(tx - 9 + k * 2, 44 - k, 2, 1); tx += 2; continue; }
      g.fillRect(tx, 41, 1, 4);
      tx += 2;
    }
  }
}

export interface Decor {
  readonly group: THREE.Group;
  layout(b: RoomBounds, wainTop: number, z: number): void;
  setPoster(model: VoxelModel | null): void;
  /** K.O.s this session for the poster's creature: stamps CAUGHT (and tally marks) with a thump. */
  setKos(kos: number): void;
  /** Time of day: redraws the window's sky and dims the decor to match the room. */
  setTime(time: WindowTime, tint: number): void;
  /** A hit landed at world x with this strength (0..1): nearby decor jumps and rattles. */
  impact(strength: number, x: number, wall: boolean): void;
  /** Spring the rattle back to rest (call every frame). */
  update(dt: number): void;
  dispose(): void;
}

/** Rattle spring per decor item: vertical jump and a wobble that settles back to exactly upright. */
interface Rattle { y: number; vy: number; r: number; vr: number; baseY: number; baseX: number }
const SPRING = { k: 260, damp: 9, settle: 0.0004 };

export function createDecor(): Decor {
  const group = new THREE.Group();
  group.name = 'room-decor';
  const quad = new THREE.PlaneGeometry(1, 1);

  const mk = (w: number, h: number) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    const tex = makeTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, depthWrite: false });
    const mesh = new THREE.Mesh(quad, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -9.5;
    group.add(mesh);
    return { g, tex, mat, mesh };
  };
  const win = mk(WIN_W, WIN_H);
  const poster = mk(POS_W, POS_H);
  drawWindow(win.g); win.tex.needsUpdate = true;
  const rattles = new Map<THREE.Mesh, Rattle>([
    [win.mesh, { y: 0, vy: 0, r: 0, vr: 0, baseY: 0, baseX: 0 }],
    [poster.mesh, { y: 0, vy: 0, r: 0, vr: 0, baseY: 0, baseX: 0 }],
  ]);
  let roomW = 3;
  drawPoster(poster.g, null); poster.tex.needsUpdate = true;
  let posterModel: VoxelModel | null = null;
  let kos = 0;
  const redrawPoster = () => { drawPoster(poster.g, posterModel); drawStamp(poster.g, kos); poster.tex.needsUpdate = true; };

  return {
    group,
    layout(b, wainTop, z) {
      const W = b.right - b.left;
      const avail = Math.max(0.6, b.ceiling - wainTop);
      const winW = Math.min(1.3 * (WIN_W / WIN_H), avail * 0.5 * (WIN_W / WIN_H), W * 0.4);
      const winH = winW * (WIN_H / WIN_W);
      win.mesh.scale.set(winW, winH, 1);
      win.mesh.position.set(b.left + Math.max(winW * 0.6, W * 0.26), wainTop + avail * 0.56, z);
      roomW = W;
      const pW = Math.min(0.85 * (POS_W / POS_H), avail * 0.33 * (POS_W / POS_H), W * 0.27);
      const pH = pW * (POS_H / POS_W);
      poster.mesh.scale.set(pW, pH, 1);
      poster.mesh.position.set(b.right - Math.max(pW * 0.75, W * 0.22), wainTop + avail * 0.44, z);
      poster.mesh.rotation.z = 0; // pixel art stays axis-aligned (rotation eats thin strokes)
      // Hide the poster if the room is too narrow for both (very small landscape phones).
      poster.mesh.visible = W > winW + pW + 0.35;
      for (const [m, st] of rattles) { st.baseX = m.position.x; st.baseY = m.position.y; m.position.y = st.baseY + st.y; }
    },
    impact(strength, x, wall) {
      const s = Math.max(0, Math.min(1, strength));
      if (s < 0.3) return;
      for (const [m, st] of rattles) {
        // Items near the impact (and everything on a wall smash) rattle more.
        const near = 1 - Math.min(1, Math.abs(x - st.baseX) / Math.max(1.2, roomW * 0.6));
        const k = (wall ? 1 : 0.55) * (0.35 + 0.65 * near) * s;
        st.vy += k * 1.6;
        st.vr += k * (x < st.baseX ? -1 : 1) * 4.5 * (m === poster.mesh ? 1.4 : 0.6);
      }
    },
    update(dt) {
      const h = Math.min(dt, 1 / 30);
      for (const [m, st] of rattles) {
        if (!st.vy && !st.y && !st.vr && !st.r) continue;
        st.vy += (-SPRING.k * st.y - SPRING.damp * st.vy) * h;
        st.y += st.vy * h;
        st.vr += (-SPRING.k * st.r - SPRING.damp * st.vr) * h;
        st.r += st.vr * h;
        if (Math.abs(st.y) + Math.abs(st.vy) * 0.05 < SPRING.settle && Math.abs(st.r) + Math.abs(st.vr) * 0.05 < SPRING.settle) {
          st.y = st.vy = st.r = st.vr = 0; // back to exactly upright (pixel art stays crisp at rest)
        }
        m.position.y = st.baseY + st.y;
        m.rotation.z = st.r;
      }
    },
    setTime(time, tint) {
      drawWindow(win.g, time); win.tex.needsUpdate = true;
      win.mat.color.setHex(tint); poster.mat.color.setHex(tint);
    },
    setPoster(model) {
      posterModel = model;
      kos = 0;
      redrawPoster();
    },
    setKos(n) {
      const more = n > kos;
      kos = Math.max(0, n);
      redrawPoster();
      if (more) {
        // the stamp lands: the poster jumps, the window rattles a little
        const st = rattles.get(poster.mesh);
        if (st) { st.vy += 2.2; st.vr += 3.2; }
        const sw = rattles.get(win.mesh);
        if (sw) { sw.vy += 0.6; sw.vr -= 0.8; }
      }
    },
    dispose() {
      for (const p of [win, poster]) { p.tex.dispose(); p.mat.dispose(); }
      quad.dispose();
      group.removeFromParent();
    },
  };
}
