import * as THREE from 'three';

/** Tweakable palette (sRGB hex). Pastel toy-room stage. */
export type RoomPalette = Record<'wallTop' | 'wallBottom' | 'wallDots' | 'wainscot' | 'wainscotStripe' | 'rail' | 'railShade' | 'baseboard'
  | 'floorA' | 'floorB' | 'floorGrout' | 'floorLip' | 'frame' | 'frameLight' | 'frameShade' | 'outline', number>;

export const ROOM_PALETTE = {
  wallTop: 0xfbe3da,
  wallBottom: 0xf6d2c6,
  wallDots: 0xfff0ea,
  wainscot: 0xf1c3b5,
  wainscotStripe: 0xf5cdc0,
  rail: 0xfff6ee,
  railShade: 0xe6aa9a,
  baseboard: 0xfff3ea,
  floorA: 0xf2c299,
  floorB: 0xf7d1ae,
  floorGrout: 0xe2a882,
  floorLip: 0xd79473,
  frame: 0xe9a99a,
  frameLight: 0xf4c3b6,
  frameShade: 0xcf8d80,
  outline: 0x7a4552,
} as const;

/** Time of day: rounds move the room from day to sunset to night (pastel all the way). */
export type RoomTime = 'day' | 'dusk' | 'night';
export const ROOM_TIMES: Record<RoomTime, RoomPalette> = {
  day: ROOM_PALETTE,
  dusk: {
    wallTop: 0xffc6a4, wallBottom: 0xf6ad98, wallDots: 0xffd8c0,
    wainscot: 0xe79a8c, wainscotStripe: 0xeda596, rail: 0xffe4d2, railShade: 0xc8776e, baseboard: 0xffdecc,
    floorA: 0xe3a07e, floorB: 0xeaaf8d, floorGrout: 0xcd866b, floorLip: 0xba715f,
    frame: 0xe08a84, frameLight: 0xeea69c, frameShade: 0xbd6c68, outline: 0x6e3a4a,
  },
  night: {
    wallTop: 0x6e6aa8, wallBottom: 0x7d74b0, wallDots: 0x8c86c2,
    wainscot: 0x655d9c, wainscotStripe: 0x6e66a6, rail: 0xa7a1d8, railShade: 0x4b447e, baseboard: 0x9c95d0,
    floorA: 0x8b709f, floorB: 0x987daa, floorGrout: 0x6d5585, floorLip: 0x5b4572,
    frame: 0x5a5494, frameLight: 0x7672b2, frameShade: 0x433d78, outline: 0x2e2650,
  },
};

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
  // soft polka dots in a staggered grid
  float sp = 0.34;
  vec2 g = p / sp;
  float row = floor(g.y);
  g.x += mod(row, 2.0) * 0.5;
  vec2 cell = fract(g) - 0.5;
  float dDot = length(cell) * sp - 0.045;
  wall = mix(wall, uWallDots, (1.0 - smoothstep(-aa, aa, dDot)) * 0.85);

  // wainscot (lower panel) + rail + baseboard
  float wainTop = F + clamp((C - F) * 0.2, 0.42, 0.7);
  if (p.y < wainTop) {
    vec3 wc = uWainscot;
    // vertical panel stripes
    float s = fract((p.x - L) / 0.22);
    float stripe = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(0.5, 0.54, s));
    wc = mix(wc, uWainscotStripe, stripe * 0.7);
    wall = wc;
  }
  float railH = 0.045;
  float dRail = abs(p.y - (wainTop + railH * 0.5)) - railH * 0.5;
  wall = mix(wall, uRail, 1.0 - smoothstep(-aa, aa, dRail));
  // small shadow under the rail
  float underRail = smoothstep(wainTop, wainTop - 0.05, p.y) * step(p.y, wainTop);
  wall = mix(wall, uRailShade, underRail * 0.25);
  float baseH = 0.09;
  float dBase = p.y - (F + baseH);
  wall = mix(wall, uBaseboard, 1.0 - smoothstep(-aa, aa, dBase));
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
    float rowH = fb * 0.5;
    float r = floor((F - p.y) / rowH);
    float tw = 0.42;
    float x = (p.x - c.x) / tw + mod(r, 2.0) * 0.5;
    float tileIdx = floor(x);
    vec2 tl = vec2(fract(x) - 0.5, fract((F - p.y) / rowH) - 0.5);
    float gx = (0.5 - abs(tl.x)) * tw, gy = (0.5 - abs(tl.y)) * rowH;
    float grout = 1.0 - smoothstep(0.012, 0.012 + aa, min(gx, gy));
    vec3 tile = mod(tileIdx + r, 2.0) < 1.0 ? uFloorA : uFloorB;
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
}

/** Unlit procedural backdrop: wall with dots + wainscot, tiled floor band, stage frame. */
export function createRoomMaterial(): THREE.ShaderMaterial & { uniforms: RoomUniforms } {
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
    },
    vertexShader,
    fragmentShader,
    depthWrite: true,
  });
  return mat as THREE.ShaderMaterial & { uniforms: RoomUniforms };
}
