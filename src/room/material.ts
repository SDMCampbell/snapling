import * as THREE from 'three';

import { PLAYROOM_DAY, ROOMS, type RoomPalette, type RoomStyle, type RoomTime } from './rooms';

export type { RoomPalette, RoomTime } from './rooms';
/** The playroom's day palette (the default look). */
export const ROOM_PALETTE = PLAYROOM_DAY;
/** The playroom's palettes per time of day (each room has its own, see rooms.ts). */
export const ROOM_TIMES: Record<RoomTime, RoomPalette> = ROOMS[0].palettes;

const UNIFORM_OF: Record<keyof RoomPalette, string> = {
  wallTop: 'uWallTop', wallBottom: 'uWallBottom', wallDots: 'uWallDots', wainscot: 'uWainscot', wainscotStripe: 'uWainscotStripe',
  rail: 'uRail', railShade: 'uRailShade', baseboard: 'uBaseboard', floorA: 'uFloorA', floorB: 'uFloorB', floorGrout: 'uFloorGrout',
  floorLip: 'uFloorLip', frame: 'uFrame0', frameLight: 'uFrameLight', frameShade: 'uFrameShade', outline: 'uOutline',
};
const ca = new THREE.Color(), cb = new THREE.Color();
/** Set the backdrop's colours to a blend of two palettes (t = 0 -> a, 1 -> b). */
export function blendRoomPalette(mat: THREE.ShaderMaterial, a: RoomPalette, b: RoomPalette, t: number): void {
  for (const k of Object.keys(UNIFORM_OF) as (keyof RoomPalette)[]) {
    const u = mat.uniforms[UNIFORM_OF[k]];
    if (!u) continue;
    ca.setHex(a[k]); cb.setHex(b[k]);
    (u.value as THREE.Color).copy(ca).lerp(cb, t);
  }
}

const vertexShader = /* glsl */ `
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const fragmentShader = /* glsl */ `
uniform vec4 uBounds;   // left, right, floor, ceiling
uniform vec4 uFrame;    // wall band, floor band, ceiling band, corner radius
uniform float uPxPerM;  // CSS px per meter (for crisp 1-2px lines)
uniform vec3 uWallTop, uWallBottom, uWallDots, uWainscot, uWainscotStripe, uRail, uRailShade, uBaseboard;
uniform vec3 uFloorA, uFloorB, uFloorGrout, uFloorLip;
uniform vec3 uFrame0, uFrameLight, uFrameShade, uOutline;
uniform vec2 uStyle;    // wall pattern (0 dots, 1 tiles, 2 stripes, 3 blocks, 4 practice grid), floor pattern (0 planks, 1 checker, 2 concrete, 3 practice grid)
varying vec2 vWorld;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = vWorld;
  float px = 1.0 / uPxPerM;              // one CSS pixel in meters
  float aa = px * 0.9;
  float L = uBounds.x, R = uBounds.y, F = uBounds.z, C = uBounds.w;
  float rad = uFrame.w;

  // The room opening: a rounded rectangle; outside it is the stage frame (walls/ceiling).
  vec2 c = vec2((L + R) * 0.5, (F + C) * 0.5);
  vec2 hb = vec2((R - L) * 0.5, (C - F) * 0.5);
  // floor corners are square (the floor band continues under the walls); top corners rounded
  float dRoom = sdRoundBox(p - c, hb, rad);
  float dSquare = max(abs(p.x - c.x) - hb.x, abs(p.y - c.y) - hb.y);
  float dOpen = p.y < c.y ? dSquare : dRoom;

  // ---------------- back wall -------------------------------------------------------
  float h = clamp((p.y - F) / max(0.5, C - F), 0.0, 1.0);
  vec3 wall = mix(uWallBottom, uWallTop, smoothstep(0.0, 1.0, h));
  float wallStyle = uStyle.x;
  if (wallStyle < 0.5) {
    // soft polka dots in a staggered grid
    float sp = 0.34;
    vec2 g = p / sp;
    float row = floor(g.y);
    g.x += mod(row, 2.0) * 0.5;
    vec2 cell = fract(g) - 0.5;
    float dDot = length(cell) * sp - 0.045;
    wall = mix(wall, uWallDots, (1.0 - smoothstep(-aa, aa, dDot)) * 0.85);
  } else if (wallStyle < 1.5) {
    // square tiles with grout lines and a glint in each tile's corner
    float ts = 0.26;
    vec2 tl = fract((p - vec2(c.x, F)) / ts);
    vec2 dg = min(tl, 1.0 - tl) * ts;
    float grout = 1.0 - smoothstep(0.008, 0.008 + aa, min(dg.x, dg.y));
    wall = mix(wall, uWallDots, grout * 0.9);
    float glint = step(tl.x, 0.22) * step(0.7, tl.y) * step(0.05, tl.x) * step(tl.y, 0.92);
    wall = mix(wall, vec3(1.0), glint * 0.18);
  } else if (wallStyle < 2.5) {
    // striped wallpaper with a little dot in every other stripe
    float sw = 0.18;
    float sx = fract((p.x - c.x) / sw);
    float band = step(0.5, sx);
    wall = mix(wall, uWallDots, band * 0.75);
    vec2 dc = vec2((fract((p.x - c.x) / sw) - 0.25) * sw, (fract(p.y / 0.3) - 0.5) * 0.3);
    float dd = length(dc) - 0.02;
    wall = mix(wall, uRail, (1.0 - band) * (1.0 - smoothstep(-aa, aa, dd)) * 0.35);
  } else if (wallStyle < 3.5) {
    // cinder blocks in running bond
    float bw = 0.4, bh = 0.2;
    float r0 = floor((p.y - F) / bh);
    float bx = fract((p.x - c.x) / bw + mod(r0, 2.0) * 0.5);
    float by = fract((p.y - F) / bh);
    float m = min(min(bx, 1.0 - bx) * bw, min(by, 1.0 - by) * bh);
    float mortar = 1.0 - smoothstep(0.01, 0.01 + aa, m);
    wall *= 1.0 - 0.05 * step(0.5, fract(r0 * 0.37 + floor((p.x - c.x) / bw + mod(r0, 2.0) * 0.5) * 0.61));
    wall = mix(wall, uWallDots, mortar * 0.9);
  } else {
    // practice grid (training room): 1 m lines out from the room's centre and up from the floor, faint
    // 25 cm lines between, and a centre mark
    vec2 q = vec2(p.x - c.x, p.y - F);
    vec2 dm = abs(fract(q + 0.5) - 0.5);
    vec2 ds = abs(fract(q * 4.0 + 0.5) - 0.5) * 0.25;
    float major = 1.0 - smoothstep(px * 0.6, px * 1.6, min(dm.x, dm.y));
    float minor = 1.0 - smoothstep(px * 0.25, px * 0.9, min(ds.x, ds.y));
    wall = mix(wall, uWallDots, minor * 0.45);
    wall = mix(wall, uWallDots, major);
    wall = mix(wall, uRail, (1.0 - smoothstep(px * 0.8, px * 2.0, abs(q.x))) * 0.6);
  }

  // wainscot (lower panel) + rail + baseboard
  float wainTop = F + clamp((C - F) * 0.2, 0.42, 0.7);
  bool practice = wallStyle > 3.5; // the grid runs down to the baseboard: no wainscot or rail
  if (p.y < wainTop && !practice) {
    vec3 wc = uWainscot;
    if (wallStyle > 1.5 && wallStyle < 2.5) {
      // kitchen: little white backsplash tiles
      vec2 tl = fract(vec2((p.x - c.x) / 0.12, (p.y - F) / 0.12));
      vec2 dg = min(tl, 1.0 - tl) * 0.12;
      wc = mix(wc, uWainscotStripe, (1.0 - smoothstep(0.005, 0.005 + aa, min(dg.x, dg.y))) * 0.9);
    } else {
      // vertical panel stripes
      float s = fract((p.x - L) / 0.22);
      float stripe = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(0.5, 0.54, s));
      wc = mix(wc, uWainscotStripe, stripe * 0.7);
    }
    wall = wc;
  }
  if (!practice) {
    float railH = 0.045;
    float dRail = abs(p.y - (wainTop + railH * 0.5)) - railH * 0.5;
    wall = mix(wall, uRail, 1.0 - smoothstep(-aa, aa, dRail));
    // small shadow under the rail
    float underRail = smoothstep(wainTop, wainTop - 0.05, p.y) * step(p.y, wainTop);
    wall = mix(wall, uRailShade, underRail * 0.25);
  }
  float baseH = 0.09;
  float dBase = p.y - (F + baseH);
  vec3 base = uBaseboard;
  // garage: hazard stripes along the bottom of the wall
  if (wallStyle > 2.5 && wallStyle < 3.5) base = mix(uBaseboard, uOutline, step(0.5, fract((p.x + p.y) / 0.16)) * 0.85);
  wall = mix(wall, base, 1.0 - smoothstep(-aa, aa, dBase));
  wall = mix(wall, uRailShade, (1.0 - smoothstep(0.0, 1.5 * px, abs(dBase))) * 0.55);

  // ambient occlusion toward the frame edges and the floor
  float ao = 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.45, -dOpen));
  ao *= 1.0 - 0.08 * (1.0 - smoothstep(0.0, 0.35, p.y - F));
  wall *= ao;

  // ---------------- floor band (below y = floor) ---------------------------------------
  vec3 floorC;
  {
    float fb = uFrame.y;
    float t = (F - p.y) / max(0.05, fb);         // 0 at the floor line, 1 at the bottom
    // checker tiles with rounded grout, rows get a touch taller toward the viewer
    float fStyle = uStyle.y;
    float rowH = fStyle > 0.5 ? fb * 0.5 : fb * 0.5;
    float r = floor((F - p.y) / rowH);
    float tw = fStyle > 1.5 ? 1.1 : fStyle > 0.5 ? rowH * 1.25 : 0.42;
    float x = (p.x - c.x) / tw + (fStyle > 0.5 ? 0.0 : mod(r, 2.0) * 0.5);
    float tileIdx = floor(x);
    vec2 tl = vec2(fract(x) - 0.5, fract((F - p.y) / rowH) - 0.5);
    float gx = (0.5 - abs(tl.x)) * tw, gy = (0.5 - abs(tl.y)) * rowH;
    float grout = 1.0 - smoothstep(0.012, 0.012 + aa, min(gx, gy));
    vec3 tile = mod(tileIdx + r, 2.0) < 1.0 ? uFloorA : uFloorB;
    if (fStyle > 1.5) {
      // concrete: big slabs, a speckle and the odd oil stain
      tile = mix(uFloorA, uFloorB, step(0.5, fract(sin(dot(floor(p * 40.0), vec2(12.9898, 78.233))) * 43758.5453)) * 0.8);
      float st = length((p - vec2(c.x + 0.35, F - fb * 0.55)) * vec2(1.0, 2.6)) - 0.16;
      tile = mix(tile, uFloorGrout, (1.0 - smoothstep(-aa, aa, st)) * 0.45);
    }
    if (fStyle > 2.5) {
      // practice grid: 1 m panels (alternating a touch) with the wall's lines carried down, 25 cm ticks, the centre mark
      float qx = p.x - c.x;
      float dmx = abs(fract(qx + 0.5) - 0.5);
      float dsx = abs(fract(qx * 4.0 + 0.5) - 0.5) * 0.25;
      float dy = abs(fract((F - p.y) / rowH + 0.5) - 0.5) * rowH;
      float major = 1.0 - smoothstep(px * 0.6, px * 1.6, min(dmx, dy));
      float minor = 1.0 - smoothstep(px * 0.25, px * 0.9, dsx);
      tile = mix(uFloorA, uFloorB, mod(floor(qx), 2.0));
      tile = mix(tile, uFloorGrout, minor * 0.4);
      tile = mix(tile, uFloorGrout, major * 0.9);
      tile = mix(tile, uRail, (1.0 - smoothstep(px * 0.8, px * 2.0, abs(qx))) * 0.75);
      grout = 0.0;
    }
    tile *= 1.0 - 0.06 * smoothstep(0.0, 0.5, tl.y);      // soft shade inside each tile
    floorC = mix(tile, uFloorGrout, grout * 0.8);
    floorC *= 1.0 - 0.16 * smoothstep(0.0, 1.0, t);        // darker toward the front
    // bright top edge (the floor line) + front lip
    float edge = 1.0 - smoothstep(0.0, 0.035, F - p.y);
    floorC = mix(floorC, vec3(1.0, 0.95, 0.9), edge * 0.45);
    float lip = smoothstep(0.86, 0.9, t);
    floorC = mix(floorC, uFloorLip, lip);
  }

  // ---------------- frame (walls + ceiling seen face-on) --------------------------------
  vec3 frameC = uFrame0;
  {
    // bevel: lighter near the opening, darker toward the screen edge
    float d = dOpen;
    // crisp light rim along the opening, then the frame colour darkening toward the edges
    frameC = mix(uFrameLight, uFrame0, smoothstep(px * 3.0, px * 4.5, d));
    frameC = mix(frameC, uFrameShade, smoothstep(0.1, 0.7, d) * 0.45);
    // subtle diagonal stripes on the frame
    float s = fract((p.x + p.y) / 0.16);
    frameC *= 1.0 - 0.035 * smoothstep(0.45, 0.5, s) * (1.0 - smoothstep(0.95, 1.0, s));
  }

  // ---------------- compose -----------------------------------------------------------------
  vec3 col = p.y < F ? floorC : wall;
  // walls & ceiling frame cover everything outside the opening (except the floor band)
  float inFrame = smoothstep(-aa, aa, dOpen);
  if (p.y < F) inFrame = 0.0; // the floor band runs the full width, under the walls
  col = mix(col, frameC, inFrame);
  // outline of the opening (2 CSS px), and a soft inner shadow on the wall side
  float ol = 1.0 - smoothstep(px * 1.0, px * 2.2, abs(dOpen));
  if (p.y > F - 2.0 * px) col = mix(col, uOutline, ol * 0.55);
  float inner = (1.0 - smoothstep(0.0, 0.08, -dOpen)) * step(dOpen, 0.0) * step(F, p.y);
  col = mix(col, uFrameShade, inner * 0.18);
  // floor line outline
  float fl = 1.0 - smoothstep(px * 0.6, px * 1.8, abs(p.y - F));
  col = mix(col, uOutline, fl * 0.45);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export interface RoomUniforms {
  uBounds: { value: THREE.Vector4 };
  uFrame: { value: THREE.Vector4 };
  uPxPerM: { value: number };
  uStyle: { value: THREE.Vector2 };
}

/** Unlit procedural backdrop: wall with dots + wainscot, tiled floor band, stage frame. */
export function createRoomMaterial(style?: RoomStyle): THREE.ShaderMaterial & { uniforms: RoomUniforms } {
  const P = ROOM_PALETTE;
  const col = (hex: number) => ({ value: new THREE.Color(hex) });
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uBounds: { value: new THREE.Vector4(-1.5, 1.5, 0, 3) },
      uFrame: { value: new THREE.Vector4(0.14, 0.42, 0.12, 0.32) },
      uPxPerM: { value: 150 },
      uWallTop: col(P.wallTop),
      uWallBottom: col(P.wallBottom),
      uWallDots: col(P.wallDots),
      uWainscot: col(P.wainscot),
      uWainscotStripe: col(P.wainscotStripe),
      uRail: col(P.rail),
      uRailShade: col(P.railShade),
      uBaseboard: col(P.baseboard),
      uFloorA: col(P.floorA),
      uFloorB: col(P.floorB),
      uFloorGrout: col(P.floorGrout),
      uFloorLip: col(P.floorLip),
      uFrame0: col(P.frame),
      uFrameLight: col(P.frameLight),
      uFrameShade: col(P.frameShade),
      uOutline: col(P.outline),
      uStyle: { value: new THREE.Vector2(0, 0) },
    },
    vertexShader,
    fragmentShader,
    depthWrite: true,
  });
  if (style) (mat.uniforms.uStyle.value as THREE.Vector2).set(style.wall, style.floor);
  return mat as THREE.ShaderMaterial & { uniforms: RoomUniforms };
}
