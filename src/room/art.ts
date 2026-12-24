/**
 * Pixel art for the room gadgets and the room picker's previews, drawn into small canvases
 * (1 canvas pixel = 1 art pixel; the room shows them with nearest filtering at CANNON.px meters
 * per pixel, the creature's own pixel scale). No three.js here, so the UI can draw previews
 * without loading the engine.
 */
import type { RoomDef, RoomPalette } from './rooms';

export type G = CanvasRenderingContext2D;
export const OUT = '#3b2733';

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  return [c, g];
}

const rect = (g: G, x: number, y: number, w: number, h: number, fill: string) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
/** A filled pixel disc (pixel centres within r of (cx, cy)). */
function disc(g: G, cx: number, cy: number, r: number, fill: string) {
  g.fillStyle = fill;
  const x0 = Math.floor(cx - r - 1), x1 = Math.ceil(cx + r + 1), y0 = Math.floor(cy - r - 1), y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) g.fillRect(x, y, 1, 1);
}
const hex = (n: number) => '#' + (n >>> 0).toString(16).padStart(6, '0');

/** 3x5 digits for the microwave's display. */
const DIGITS: Record<string, string[]> = {
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'], ':': ['0', '1', '0', '1', '0'], E: ['111', '100', '110', '100', '111'],
  N: ['101', '111', '111', '111', '101'], D: ['110', '101', '101', '101', '110'],
};
export function pixelDigits(g: G, text: string, x: number, y: number, color: string): void {
  g.fillStyle = color;
  for (const ch of text) {
    const rows = DIGITS[ch];
    if (!rows) { x += 2; continue; }
    rows.forEach((row, j) => [...row].forEach((b, i) => { if (b === '1') g.fillRect(x + i, y + j, 1, 1); }));
    x += rows[0].length + 1;
  }
}

// ------------------------------------------------------------------------------------------
// The creature's face, peeking out of a gadget (its main colour and two googly eyes)
// ------------------------------------------------------------------------------------------

/** The creature's most common colour (0xRRGGBB). */
export function mainColor(model: { data: ArrayLike<number>; palette: number[] }): number {
  const counts = new Map<number, number>();
  for (let i = 0; i < model.data.length; i++) { const v = model.data[i]; if (v) counts.set(v, (counts.get(v) ?? 0) + 1); }
  let best = 0, bestN = -1;
  for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
  return model.palette[best - 1] ?? 0x6cb4ee;
}

export const PEEK = { w: 14, h: 12 };
/** An oval face with googly eyes (`look` shifts the pupils: -1 left .. 1 right; `dizzy` draws spirals). */
export function drawPeekFace(g: G, color: number, look = 0, dizzy = false): void {
  const { w: PW, h: PH } = PEEK;
  g.clearRect(0, 0, PW, PH);
  const col = hex(color);
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    const d = Math.hypot((x + 0.5 - PW / 2) / (PW / 2), (y + 0.5 - PH / 2) / (PH / 2));
    if (d > 1) continue;
    g.fillStyle = d > 0.82 ? OUT : col;
    g.fillRect(x, y, 1, 1);
  }
  for (const ex of [2, 8]) {
    rect(g, ex - 1, 2, 5, 5, OUT);
    rect(g, ex, 3, 3, 3, '#ffffff');
    if (dizzy) { rect(g, ex + 1, 3, 1, 1, '#1a1220'); rect(g, ex + 2, 4, 1, 1, '#1a1220'); rect(g, ex, 5, 2, 1, '#1a1220'); }
    else rect(g, ex + 1 + Math.round(look), 4, 1 + (Math.abs(look) < 0.5 ? 1 : 0), 2, '#1a1220');
  }
}

// ------------------------------------------------------------------------------------------
// Cannon (playroom)
// ------------------------------------------------------------------------------------------

export const BARREL = { w: 26, h: 12 };
export const CARRIAGE = { w: 22, h: 13 };

export function drawBarrel(g: G): void {
  const { w: BW, h: BH } = BARREL;
  g.clearRect(0, 0, BW, BH);
  // outline: a tapered tube, breech (left) rounded, muzzle ring on the right
  g.fillStyle = OUT;
  g.fillRect(2, 1, BW - 6, BH - 2); g.fillRect(1, 2, 2, BH - 4); g.fillRect(0, 4, 1, BH - 8);
  g.fillRect(BW - 5, 0, 5, BH);
  // body
  rect(g, 2, 2, BW - 7, BH - 4, '#5b5f7a');
  rect(g, 3, 3, BW - 9, 2, '#7d82a3');
  rect(g, 4, 3, 6, 1, '#a9aed0');
  rect(g, 2, BH - 4, BW - 7, 2, '#41445a');
  // gold bands
  g.fillStyle = '#f4b63f'; g.fillRect(8, 2, 2, BH - 4); g.fillRect(15, 2, 2, BH - 4);
  g.fillStyle = '#c98d24'; g.fillRect(8, BH - 4, 2, 2); g.fillRect(15, BH - 4, 2, 2);
  // muzzle ring + dark bore
  rect(g, BW - 4, 1, 3, BH - 2, '#e8584f');
  rect(g, BW - 4, 1, 3, 1, '#ff8a7a');
  rect(g, BW - 2, 3, 2, BH - 6, '#1a1220');
  // star
  g.fillStyle = '#fff3e0'; g.fillRect(11, 5, 3, 1); g.fillRect(12, 4, 1, 3);
}

export function drawCarriage(g: G): void {
  const { w: CW, h: CH } = CARRIAGE;
  g.clearRect(0, 0, CW, CH);
  // wooden cheek
  g.fillStyle = OUT; g.fillRect(3, 0, 15, 7); g.fillRect(2, 1, 17, 5);
  rect(g, 3, 1, 15, 5, '#b8743a');
  rect(g, 4, 1, 13, 1, '#d99a5b');
  rect(g, 3, 5, 15, 1, '#8a5228');
  // trail to the ground (left)
  rect(g, 0, 6, 6, 5, OUT);
  rect(g, 1, 7, 4, 3, '#8a5228');
  // wheel (right of centre)
  const cx = 13, cy = 8, r = 5;
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y);
    if (d > r + 0.3) continue;
    g.fillStyle = d > r - 0.9 ? OUT : d > r - 2 ? '#e8584f' : (x === 0 || y === 0) ? '#f4b63f' : '#fff3e0';
    g.fillRect(cx + x, cy + y, 1, 1);
  }
  rect(g, cx, cy, 1, 1, OUT);
}

// ------------------------------------------------------------------------------------------
// Tin cans (playroom)
// ------------------------------------------------------------------------------------------

export const CAN = { w: 10, h: 14 };
const CAN_OUT = '#5a3442';
/** Label colours per can (body, stripe, shade). */
export const CAN_LABELS: [string, string, string][] = [
  ['#e8584f', '#fff3e0', '#b8403a'],
  ['#45b6a9', '#fff3e0', '#2f8a80'],
  ['#f4b63f', '#e8584f', '#c98d24'],
];

export function drawCan(g: G, label: [string, string, string], ox = 0, oy = 0): void {
  const { w: ART_W, h: ART_H } = CAN;
  g.clearRect(ox, oy, ART_W, ART_H);
  const r = (x: number, y: number, w: number, h: number, f: string) => rect(g, ox + x, oy + y, w, h, f);
  r(1, 0, ART_W - 2, ART_H, CAN_OUT); r(0, 1, ART_W, ART_H - 2, CAN_OUT);
  r(1, 1, ART_W - 2, 2, '#d9dde8'); r(1, ART_H - 3, ART_W - 2, 2, '#d9dde8');
  r(2, 1, 3, 1, '#f6f8fc');
  r(1, 2, ART_W - 2, 1, '#a9aec0'); r(1, ART_H - 2, ART_W - 2, 1, '#a9aec0');
  const [body, stripe, shade] = label;
  r(1, 3, ART_W - 2, ART_H - 6, body);
  r(ART_W - 3, 3, 2, ART_H - 6, shade);
  r(1, 6, ART_W - 2, 2, stripe);
  r(2, 3, 1, ART_H - 6, 'rgba(255,255,255,0.45)');
  r(4, 9, 2, 1, stripe); r(4, 10, 2, 1, stripe); r(3, 9, 1, 1, stripe); r(6, 10, 1, 1, stripe);
}

// ------------------------------------------------------------------------------------------
// Giant washing machine (laundromat)
// ------------------------------------------------------------------------------------------

/** Body art; the porthole (centre, glass radius, outer ring radius) is a hole the drum shows through. */
export const WASHER = { w: 36, h: 46, port: { x: 18, y: 27, r: 10, ring: 13 } };

export function drawWasher(g: G): void {
  const { w, h, port } = WASHER;
  g.clearRect(0, 0, w, h);
  // feet
  rect(g, 3, h - 3, 6, 3, OUT); rect(g, w - 9, h - 3, 6, 3, OUT);
  // cabinet outline (rounded corners) + enamel
  rect(g, 1, 0, w - 2, h - 2, OUT); rect(g, 0, 1, w, h - 4, OUT);
  rect(g, 1, 1, w - 2, h - 4, '#f4f6fb');
  rect(g, w - 5, 11, 4, h - 14, '#dde2ee');
  rect(g, 1, 11, 2, h - 14, '#ffffff');
  rect(g, 1, h - 7, w - 2, 4, '#c9d0e0');
  rect(g, 1, h - 7, w - 2, 1, '#b2bacd');
  // control panel
  rect(g, 1, 1, w - 2, 9, '#b9c6de');
  rect(g, 1, 1, w - 2, 1, '#d6e0f2');
  rect(g, 1, 10, w - 2, 1, OUT);
  // detergent drawer
  rect(g, 3, 3, 9, 5, OUT); rect(g, 4, 4, 7, 3, '#e9eef8'); rect(g, 5, 5, 5, 1, '#8e9ab3');
  // display
  rect(g, 15, 3, 8, 5, OUT); rect(g, 16, 4, 6, 3, '#7be0b5'); rect(g, 17, 5, 1, 1, '#2f7a5e'); rect(g, 19, 5, 2, 1, '#2f7a5e');
  // dial
  disc(g, 29.5, 5.5, 3.6, OUT); disc(g, 29.5, 5.5, 2.6, '#f4f6fb'); rect(g, 29, 3, 1, 2, '#e8584f');
  // porthole ring (chrome), then the glass area is cut out: the drum shows through
  disc(g, port.x, port.y, port.ring, OUT);
  disc(g, port.x, port.y, port.ring - 1, '#aab4ca');
  disc(g, port.x, port.y, port.ring - 2, '#d2d9e8');
  disc(g, port.x, port.y, port.r + 0.5, OUT);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - port.x, y + 0.5 - port.y) <= port.r - 0.5) g.clearRect(x, y, 1, 1);
  // chrome glint on the ring
  rect(g, port.x - 9, port.y - 7, 2, 1, '#ffffff'); rect(g, port.x - 10, port.y - 5, 1, 2, '#ffffff');
}

/** The open door: the same ring, swung to the side (drawn edge-on by the room). */
export const WASHER_DOOR = { w: 28, h: 28 };
export function drawWasherDoor(g: G): void {
  const { w, h } = WASHER_DOOR;
  g.clearRect(0, 0, w, h);
  disc(g, 14, 14, 13.5, OUT);
  disc(g, 14, 14, 12.5, '#aab4ca');
  disc(g, 14, 14, 11, '#d2d9e8');
  disc(g, 14, 14, 9.5, OUT);
  disc(g, 14, 14, 8.5, '#a9d8f5');
  disc(g, 14, 14, 6.5, '#c8ebfd');
  rect(g, 9, 9, 3, 1, '#ffffff'); rect(g, 8, 10, 1, 3, '#ffffff');
  rect(g, 25, 12, 3, 4, OUT); // handle
}

export interface DrumState {
  /** 'open': an empty dark drum; 'idle': door shut, a puddle; 'spin': the creature tumbling in suds. */
  mode: 'open' | 'idle' | 'spin';
  /** Drum angle (rad). */
  angle: number;
  /** 0..1 how much foam. */
  suds: number;
  /** The creature's face (PEEK size) or null. */
  face: HTMLCanvasElement | null;
}
export const DRUM = 20;
const SUDS: [number, number, number][] = Array.from({ length: 16 }, (_, i) => [((i * 47) % 360) * Math.PI / 180, 3 + ((i * 29) % 7), 1 + (i % 3)]);

export function drawDrum(g: G, s: DrumState): void {
  const D = DRUM, c = D / 2;
  g.clearRect(0, 0, D, D);
  g.save();
  g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.clip();
  if (s.mode === 'open') {
    rect(g, 0, 0, D, D, '#141826');
    disc(g, c, c, 6, '#232a3e');
    g.restore();
    return;
  }
  rect(g, 0, 0, D, D, '#33405f');
  // the drum's holes turn with it
  g.fillStyle = '#26304a';
  for (let k = 0; k < 8; k++) {
    const a = s.angle + (k / 8) * Math.PI * 2;
    g.fillRect(Math.round(c + Math.cos(a) * 7.5) - 1, Math.round(c + Math.sin(a) * 7.5) - 1, 2, 2);
  }
  // water: sloshes against the turn
  const level = s.mode === 'spin' ? 11 : 14;
  const tilt = s.mode === 'spin' ? Math.sin(s.angle * 0.5) * 3 : 0;
  for (let x = 0; x < D; x++) {
    const top = Math.round(level + tilt * ((x - c) / c));
    rect(g, x, top, 1, D - top, '#6fc3ee');
    rect(g, x, top, 1, 1, '#bfe9ff');
  }
  if (s.face) {
    g.save();
    g.translate(c + Math.cos(s.angle) * 2.2, c + Math.sin(s.angle) * 2.2);
    g.rotate(s.angle * 1.0);
    g.drawImage(s.face, -PEEK.w / 2, -PEEK.h / 2);
    g.restore();
  }
  // foam
  const n = Math.round(SUDS.length * Math.max(0, Math.min(1, s.suds)));
  for (let k = 0; k < n; k++) {
    const [a0, r, sz] = SUDS[k];
    const a = a0 + s.angle * 0.8;
    const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r * 0.9 + 2;
    disc(g, x, y, sz, '#ffffff');
    rect(g, Math.round(x) - 1, Math.round(y) - 1, 1, 1, '#e3f4ff');
  }
  // glass: a blue tint and two glints
  g.fillStyle = 'rgba(191,227,251,0.18)'; g.fillRect(0, 0, D, D);
  rect(g, 4, 5, 3, 1, 'rgba(255,255,255,0.85)'); rect(g, 3, 6, 1, 3, 'rgba(255,255,255,0.85)');
  g.restore();
}

// ------------------------------------------------------------------------------------------
// Giant toaster (kitchen)
// ------------------------------------------------------------------------------------------

/** Body art; slots are [x, width] along the top (y = 0..2); the lever runs in a track at x = 31. */
export const TOASTER = { w: 35, h: 27, slots: [[5, 10], [19, 10]] as [number, number][], lever: { x: 30, top: 6, bottom: 18 } };

export function drawToaster(g: G): void {
  const { w, h, slots, lever } = TOASTER;
  g.clearRect(0, 0, w, h);
  const bw = 31; // body width (the lever track sticks out on the right)
  // feet + base
  rect(g, 2, h - 2, 5, 2, OUT); rect(g, bw - 7, h - 2, 5, 2, OUT);
  // body outline, rounded top
  rect(g, 2, 2, bw - 4, h - 4, OUT); rect(g, 1, 3, bw - 2, h - 6, OUT); rect(g, 0, 5, bw, h - 9, OUT);
  // chrome body with bands
  rect(g, 1, 5, bw - 2, h - 10, '#dfe4ee');
  rect(g, 2, 3, bw - 4, 2, '#dfe4ee');
  rect(g, 3, 4, bw - 6, 1, '#ffffff');
  rect(g, 2, 7, bw - 4, 2, '#f7f9fc');
  rect(g, 1, h - 11, bw - 2, 3, '#bcc4d4');
  rect(g, bw - 4, 5, 3, h - 13, '#c4cbda');
  // base band
  rect(g, 1, h - 7, bw - 2, 4, '#e8584f');
  rect(g, 1, h - 7, bw - 2, 1, '#ff8a7a');
  rect(g, 1, h - 4, bw - 2, 1, '#b8403a');
  // slots (dark), with an outline lip
  for (const [sx, sw] of slots) { rect(g, sx - 1, 1, sw + 2, 3, OUT); rect(g, sx, 2, sw, 2, '#1a1220'); }
  // dial and a heart
  disc(g, 8, 15, 3.4, OUT); disc(g, 8, 15, 2.4, '#fff3e0'); rect(g, 8, 13, 1, 2, '#e8584f');
  g.fillStyle = '#e8584f'; g.fillRect(18, 13, 2, 2); g.fillRect(21, 13, 2, 2); g.fillRect(18, 14, 5, 2); g.fillRect(19, 16, 3, 1); g.fillRect(20, 17, 1, 1);
  // lever track
  rect(g, lever.x, lever.top - 1, 4, lever.bottom - lever.top + 3, OUT);
  rect(g, lever.x + 1, lever.top, 2, lever.bottom - lever.top + 1, '#1a1220');
}

export const TOASTER_KNOB = { w: 6, h: 4 };
export function drawToasterKnob(g: G): void {
  g.clearRect(0, 0, 6, 4);
  rect(g, 0, 0, 6, 4, OUT); rect(g, 1, 1, 4, 2, '#3b3f55'); rect(g, 1, 1, 3, 1, '#7d82a3');
}

// ------------------------------------------------------------------------------------------
// Microwave on a cabinet (kitchen)
// ------------------------------------------------------------------------------------------

export const MICRO = { w: 40, h: 22, door: { x: 1, y: 1, w: 26, h: 20 }, win: { x: 4, y: 4, w: 18, h: 13 }, display: { x: 28, y: 3, w: 11, h: 7 } };
export const CABINET = { w: 40, h: 22 };

export function drawMicrowave(g: G): void {
  const { w, h, door } = MICRO;
  g.clearRect(0, 0, w, h);
  rect(g, 1, 0, w - 2, h, OUT); rect(g, 0, 1, w, h - 2, OUT);
  rect(g, 1, 1, w - 2, h - 2, '#eceef4');
  rect(g, 1, 1, w - 2, 1, '#ffffff');
  rect(g, 1, h - 3, w - 2, 2, '#c9cedb');
  // cavity behind the door (shows when it's open)
  rect(g, door.x + 1, door.y + 1, door.w - 2, door.h - 2, '#2a2333');
  rect(g, door.x + 1, door.y + door.h - 5, door.w - 2, 4, '#3a3146');
  // control panel: buttons
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) { rect(g, 29 + k * 3, 12 + r * 3, 2, 2, '#9aa3b5'); }
  rect(g, 29, 12, 2, 2, '#45b6a9');
  rect(g, 35, 18, 2, 2, '#e8584f');
}

export const MICRO_DOOR = { w: 26, h: 20 };
export function drawMicroDoor(g: G): void {
  const { w, h } = MICRO_DOOR;
  const win = MICRO.win, d = MICRO.door;
  g.clearRect(0, 0, w, h);
  rect(g, 0, 0, w, h, OUT);
  rect(g, 1, 1, w - 2, h - 2, '#dfe3ec');
  rect(g, 1, 1, w - 2, 1, '#ffffff');
  // window hole (the window canvas is drawn behind it)
  const wx = win.x - d.x, wy = win.y - d.y;
  rect(g, wx - 1, wy - 1, win.w + 2, win.h + 2, OUT);
  g.clearRect(wx, wy, win.w, win.h);
  // handle on the right edge
  rect(g, w - 3, 4, 2, h - 8, '#9aa3b5'); rect(g, w - 3, 4, 1, h - 8, '#c9cedb');
}

export interface MicroWindowState { on: boolean; t: number; face: HTMLCanvasElement | null; doneFlash: boolean }
export function drawMicroWindow(g: G, s: MicroWindowState): void {
  const { w, h } = MICRO.win;
  g.clearRect(0, 0, w, h);
  if (!s.on && !s.face) {
    rect(g, 0, 0, w, h, '#2b2d3d');
    for (let y = 1; y < h; y += 2) for (let x = (y % 4 === 1 ? 1 : 0); x < w; x += 2) rect(g, x, y, 1, 1, '#363a4f');
    rect(g, 2, 2, 3, 1, 'rgba(255,255,255,0.6)'); rect(g, 2, 3, 1, 2, 'rgba(255,255,255,0.6)');
    return;
  }
  rect(g, 0, 0, w, h, s.on ? (s.doneFlash ? '#fff3c4' : '#ffcf66') : '#5b4a3a');
  if (s.on) { rect(g, 0, 0, w, 3, '#ffe08f'); }
  // turntable plate
  rect(g, 2, h - 3, w - 4, 2, s.on ? '#f2b84b' : '#4a3d33'); rect(g, 4, h - 2, w - 8, 1, s.on ? '#d99a35' : '#3a3029');
  if (s.face) {
    // the turntable turns it: it slides side to side and narrows when side-on
    const phase = s.t * 2.4;
    const cx = w / 2 + Math.sin(phase) * 3;
    const sx = Math.max(0.25, Math.abs(Math.cos(phase)));
    g.save();
    g.translate(cx, h - 3 - PEEK.h / 2 + 1);
    g.scale(sx * 0.9, 0.9);
    g.drawImage(s.face, -PEEK.w / 2, -PEEK.h / 2);
    g.restore();
  }
  // mesh over the glass
  g.fillStyle = 'rgba(40,30,30,0.22)';
  for (let y = 1; y < h; y += 2) for (let x = (y % 4 === 1 ? 1 : 0); x < w; x += 2) g.fillRect(x, y, 1, 1);
}

export function drawMicroDisplay(g: G, text: string, on: boolean): void {
  const { w, h } = MICRO.display;
  g.clearRect(0, 0, w, h);
  rect(g, 0, 0, w, h, OUT);
  rect(g, 1, 1, w - 2, h - 2, '#16202a');
  if (text) pixelDigits(g, text, 2, 1, on ? '#7bffb5' : '#4fae7a');
}

export function drawCabinet(g: G): void {
  const { w, h } = CABINET;
  g.clearRect(0, 0, w, h);
  rect(g, 0, 0, w, h, OUT);
  // countertop
  rect(g, 0, 0, w, 3, OUT); rect(g, 1, 0, w - 2, 2, '#f3ede2'); rect(g, 1, 0, w - 2, 1, '#ffffff');
  rect(g, 1, 3, w - 2, h - 3, '#c98d5b');
  rect(g, 1, 3, w - 2, 1, '#8a5228');
  // two doors with knobs
  rect(g, 3, 5, 16, h - 7, '#d99a5b'); rect(g, 21, 5, 16, h - 7, '#d99a5b');
  rect(g, 3, 5, 16, 1, '#e8b27a'); rect(g, 21, 5, 16, 1, '#e8b27a');
  rect(g, 16, 11, 2, 2, '#fff3e0'); rect(g, 22, 11, 2, 2, '#fff3e0');
}

// ------------------------------------------------------------------------------------------
// Hydraulic press (garage)
// ------------------------------------------------------------------------------------------

/** Frame art. The bed's top is at y = bedTop (art px from the top); the cylinder's mouth at y = cylBottom. */
export const PRESS = { w: 44, h: 72, bedTop: 63, cylBottom: 20, inner: [7, 37] as [number, number] };
export const PRESS_PLATE = { w: 32, h: 7 };
export const PRESS_LEVER_BOX = { w: 12, h: 30 };
export const PRESS_LEVER = { w: 4, h: 16 };

export function drawPress(g: G): void {
  const { w, h, bedTop, cylBottom } = PRESS;
  g.clearRect(0, 0, w, h);
  // columns
  for (const x of [1, 37]) {
    rect(g, x, 8, 6, bedTop - 6, OUT);
    rect(g, x + 1, 9, 4, bedTop - 8, '#5b5f7a');
    rect(g, x + 1, 9, 1, bedTop - 8, '#7d82a3');
    rect(g, x + 4, 9, 1, bedTop - 8, '#41445a');
  }
  // top beam (red) with rivets
  rect(g, 0, 0, w, 11, OUT);
  rect(g, 1, 1, w - 2, 9, '#e8584f');
  rect(g, 1, 1, w - 2, 2, '#ff8a7a');
  rect(g, 1, 8, w - 2, 2, '#b8403a');
  for (const x of [3, 9, 33, 39]) rect(g, x, 5, 2, 2, '#fff3e0');
  // hydraulic cylinder
  rect(g, 15, 10, 14, cylBottom - 10, OUT);
  rect(g, 16, 10, 12, cylBottom - 11, '#b9c1d1');
  rect(g, 17, 10, 2, cylBottom - 11, '#e9edf5');
  rect(g, 25, 10, 2, cylBottom - 11, '#8e98ad');
  // bed: a steel block with hazard stripes on its face
  rect(g, 0, bedTop, w, h - bedTop, OUT);
  rect(g, 1, bedTop + 1, w - 2, 2, '#8d96a6');
  for (let x = 1; x < w - 1; x++) for (let y = bedTop + 3; y < h - 1; y++) {
    g.fillStyle = ((x + y) >> 2) % 2 === 0 ? '#f4c542' : '#2e3446';
    g.fillRect(x, y, 1, 1);
  }
}

export function drawPressPlate(g: G): void {
  const { w, h } = PRESS_PLATE;
  g.clearRect(0, 0, w, h);
  rect(g, 0, 0, w, h, OUT);
  rect(g, 1, 1, w - 2, h - 3, '#9aa3b5');
  rect(g, 1, 1, w - 2, 1, '#c9d0de');
  for (let x = 1; x < w - 1; x++) { g.fillStyle = (x >> 1) % 2 === 0 ? '#f4c542' : '#2e3446'; g.fillRect(x, h - 2, 1, 1); }
}

export function drawPressRod(g: G): void {
  g.clearRect(0, 0, 6, 4);
  rect(g, 0, 0, 6, 4, OUT); rect(g, 1, 0, 4, 4, '#e3e8f1'); rect(g, 1, 0, 1, 4, '#ffffff'); rect(g, 4, 0, 1, 4, '#9aa3b5');
}

/** The control box on a post, with a big red button (the lever is a separate sprite). */
export function drawPressBox(g: G, lit: boolean): void {
  const { w, h } = PRESS_LEVER_BOX;
  g.clearRect(0, 0, w, h);
  // post
  rect(g, 4, 10, 4, h - 10, OUT); rect(g, 5, 10, 2, h - 11, '#5b5f7a');
  rect(g, 2, h - 2, 8, 2, OUT);
  // box
  rect(g, 0, 2, w, 10, OUT); rect(g, 1, 3, w - 2, 8, '#f4c542'); rect(g, 1, 3, w - 2, 1, '#ffe08a');
  // big button
  rect(g, 3, 0, 6, 3, OUT); rect(g, 4, 1, 4, 2, lit ? '#ff6a5a' : '#c9352c');
  // gauge
  disc(g, 6, 7.5, 2.6, OUT); disc(g, 6, 7.5, 1.7, '#fff3e0'); rect(g, 6, 6, 1, 2, '#e8584f');
}

export function drawPressLever(g: G): void {
  const { w, h } = PRESS_LEVER;
  g.clearRect(0, 0, w, h);
  rect(g, 1, 3, 2, h - 3, OUT); rect(g, 1, 4, 1, h - 5, '#9aa3b5');
  rect(g, 0, 0, 4, 4, OUT); rect(g, 1, 1, 2, 2, '#e8584f');
}

// ------------------------------------------------------------------------------------------
// Room picker preview
// ------------------------------------------------------------------------------------------

export const PREVIEW = { w: 112, h: 84, floor: 72 };
/** 5-row glyphs for the training room's preview lettering. */
const PRACTICE_GLYPHS: Record<string, string[]> = {
  T: ['111', '010', '010', '010', '010'], R: ['110', '101', '110', '101', '101'], A: ['010', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'], N: ['1001', '1101', '1011', '1001', '1001'], G: ['0111', '1000', '1011', '1001', '0111'],
};

/** A little picture of a room (its day palette, wall pattern, poster, and attractions) for the picker. */
export function drawRoomPreview(g: G, def: RoomDef): void {
  const { w, h, floor } = PREVIEW;
  const P: RoomPalette = def.palettes.day;
  g.clearRect(0, 0, w, h);
  // wall gradient
  for (let y = 0; y < floor; y++) {
    const t = y / floor;
    const a = P.wallTop, b = P.wallBottom;
    const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
    g.fillStyle = `rgb(${ch(16)},${ch(8)},${ch(0)})`;
    g.fillRect(0, y, w, 1);
  }
  const dots = hex(P.wallDots);
  if (def.style.wall === 0) { for (let y = 4; y < floor - 14; y += 9) for (let x = (y % 18 === 4 ? 3 : 7); x < w; x += 9) rect(g, x, y, 2, 2, dots); }
  else if (def.style.wall === 1) { for (let y = 0; y < floor - 12; y += 7) rect(g, 0, y, w, 1, dots); for (let x = 3; x < w; x += 7) rect(g, x, 0, 1, floor - 12, dots); }
  else if (def.style.wall === 2) { for (let x = 0; x < w; x += 8) rect(g, x, 0, 4, floor - 12, dots); }
  else if (def.style.wall === 4) {
    // practice grid: a line every "metre" (14 px) out from the centre and up from the floor, faint quarter ticks
    const cx = w / 2;
    for (let x = cx % 14; x < w; x += 14) rect(g, Math.round(x), 0, 1, floor, dots);
    for (let y = floor - 14; y > 0; y -= 14) rect(g, 0, y, w, 1, dots);
    g.globalAlpha = 0.35;
    for (let x = (cx % 14) + 7; x < w; x += 14) rect(g, Math.round(x), 0, 1, floor, dots);
    for (let y = floor - 7; y > 0; y -= 14) rect(g, 0, y, w, 1, dots);
    g.globalAlpha = 1;
  }
  else { for (let y = 0; y < floor - 12; y += 6) { rect(g, 0, y, w, 1, dots); for (let x = ((y / 6) % 2) * 6; x < w; x += 12) rect(g, x, y, 1, 6, dots); } }
  // wainscot + rail + floor
  const practice = def.style.wall === 4;
  if (!practice) {
    rect(g, 0, floor - 12, w, 12, hex(P.wainscot));
    rect(g, 0, floor - 13, w, 2, hex(P.rail));
  }
  for (let x = 0; x < w; x++) for (let y = floor; y < h; y++) {
    const tile = def.style.floor === 2 ? 0 : def.style.floor === 3 ? Math.floor((x - w / 2) / 14) & 1 : (Math.floor(x / 8) + Math.floor((y - floor) / 6)) % 2;
    g.fillStyle = hex(tile ? P.floorB : P.floorA); g.fillRect(x, y, 1, 1);
  }
  if (def.style.floor === 3) {
    for (let x = (w / 2) % 14; x < w; x += 14) rect(g, Math.round(x), floor, 1, h - floor, hex(P.floorGrout));
    rect(g, 0, floor + 6, w, 1, hex(P.floorGrout));
  }
  rect(g, 0, floor, w, 1, hex(P.outline));
  if (practice) {
    // the centre mark and the TRAINING lettering
    rect(g, w / 2, 0, 1, h, hex(P.rail));
    const word = 'TRAINING';
    const width = [...word].reduce((a, ch) => a + PRACTICE_GLYPHS[ch][0].length + 1, -1);
    let x = Math.round((w - width) / 2);
    rect(g, x - 2, 15, width + 4, 9, hex(P.wallTop));
    g.fillStyle = hex(P.rail);
    for (const ch of word) {
      const rows = PRACTICE_GLYPHS[ch];
      rows.forEach((row, j) => [...row].forEach((b, i) => { if (b === '1') g.fillRect(x + i, 17 + j, 1, 1); }));
      x += rows[0].length + 1;
    }
  } else {
    // the WANTED poster (every room with attractions has one)
    rect(g, w - 24, 10, 13, 17, OUT); rect(g, w - 23, 11, 11, 15, '#fff1cf'); rect(g, w - 22, 12, 9, 2, '#d6336c'); rect(g, w - 21, 16, 7, 7, '#ffe2c2');
  }
  const blit = (draw: (gg: G) => void, cw: number, ch: number, x: number, y: number) => {
    const [c, gg] = makeCanvas(cw, ch); draw(gg); g.drawImage(c, x, y);
  };
  switch (def.id) {
    case 'playroom':
      blit(drawCarriage, CARRIAGE.w, CARRIAGE.h, 8, floor - CARRIAGE.h + 1);
      g.save(); g.translate(14, floor - 9); g.rotate(-0.6);
      { const [c, gg] = makeCanvas(BARREL.w, BARREL.h); drawBarrel(gg); g.drawImage(c, -6, -BARREL.h / 2); }
      g.restore();
      for (const [i, [cx, cy]] of ([[70, 0], [80, 0], [90, 0], [75, 1], [85, 1], [80, 2]] as [number, number][]).entries()) {
        const [c, gg] = makeCanvas(CAN.w, CAN.h); drawCan(gg, CAN_LABELS[i % 3]); g.drawImage(c, cx, floor - CAN.h * (cy + 1));
      }
      break;
    case 'laundromat': {
      blit(drawWasher, WASHER.w, WASHER.h, 10, floor - WASHER.h + 2);
      const [dc, dg] = makeCanvas(DRUM, DRUM); drawDrum(dg, { mode: 'spin', angle: 0.6, suds: 0.8, face: null });
      g.drawImage(dc, 10 + WASHER.port.x - DRUM / 2, floor - WASHER.h + 2 + WASHER.port.y - DRUM / 2);
      break;
    }
    case 'kitchen':
      blit(drawToaster, TOASTER.w, TOASTER.h, 6, floor - TOASTER.h + 1);
      blit(drawCabinet, CABINET.w, CABINET.h, 64, floor - CABINET.h + 1);
      blit(drawMicrowave, MICRO.w, MICRO.h, 64, floor - CABINET.h - MICRO.h + 1);
      blit(drawMicroDoor, MICRO_DOOR.w, MICRO_DOOR.h, 64 + MICRO.door.x, floor - CABINET.h - MICRO.h + 1 + MICRO.door.y);
      { const [c, gg] = makeCanvas(MICRO.win.w, MICRO.win.h); drawMicroWindow(gg, { on: true, t: 0, face: null, doneFlash: false }); g.drawImage(c, 64 + MICRO.win.x, floor - CABINET.h - MICRO.h + 1 + MICRO.win.y); }
      break;
    case 'garage': {
      const top = floor - PRESS.h + 1;
      blit(drawPress, PRESS.w, PRESS.h, 6, top);
      blit(drawPressPlate, PRESS_PLATE.w, PRESS_PLATE.h, 6 + 6, top + PRESS.cylBottom + 6);
      for (let y = top + PRESS.cylBottom; y < top + PRESS.cylBottom + 6; y++) rect(g, 6 + 19, y, 6, 1, '#e3e8f1');
      blit((gg) => drawPressBox(gg, true), PRESS_LEVER_BOX.w, PRESS_LEVER_BOX.h, 52, floor - PRESS_LEVER_BOX.h + 1);
      break;
    }
  }
}
