import * as THREE from 'three';
import { ROOM_HALF, ROOM_HEIGHT } from '../engine/constants';

/** Tweakable palette (sRGB hex). */
export const ROOM_PALETTE = {
  floorA: 0xffdfc8,
  floorB: 0xffc6a8,
  grout: 0xfff4ea,
  wainscot: 0xffbda8,
  rail: 0xfffaf5,
  wallLow: 0xffcbc0,
  wallHigh: 0xf6cfe6,
  ceiling: 0xfbeaf6,
};

/**
 * Inside-out MeshStandardMaterial with procedural shading from world position:
 * - floor: soft rounded-tile play mat (so motion reads), fading out into the cove
 * - walls: warm peach -> rose gradient, ceiling lighter
 * - fake ambient occlusion where floor meets walls and in vertical corners
 * - a gentle bright pool at the middle of the floor (studio sweep feel)
 */
export function createRoomMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0,
    side: THREE.BackSide,
    envMapIntensity: 0.15,
  });

  const uniforms = {
    uFloorA: { value: new THREE.Color(ROOM_PALETTE.floorA) },
    uFloorB: { value: new THREE.Color(ROOM_PALETTE.floorB) },
    uGroutCol: { value: new THREE.Color(ROOM_PALETTE.grout) },
    uWallLow: { value: new THREE.Color(ROOM_PALETTE.wallLow) },
    uWainscot: { value: new THREE.Color(ROOM_PALETTE.wainscot) },
    uRail: { value: new THREE.Color(ROOM_PALETTE.rail) },
    uWallHigh: { value: new THREE.Color(ROOM_PALETTE.wallHigh) },
    uCeil: { value: new THREE.Color(ROOM_PALETTE.ceiling) },
    uTile: { value: 6 / 14 }, // 14 tiles across, grout lines through the origin
  };

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoomPos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRoomPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vRoomPos;
vec3 roomGlow = vec3(0.0);
uniform vec3 uFloorA;
uniform vec3 uFloorB;
uniform vec3 uGroutCol;
uniform vec3 uWallLow;
uniform vec3 uWainscot;
uniform vec3 uRail;
uniform vec3 uWallHigh;
uniform vec3 uCeil;
uniform float uTile;
const float ROOM_HALF = ${ROOM_HALF.toFixed(3)};
const float ROOM_HEIGHT = ${ROOM_HEIGHT.toFixed(3)};

float sdRoundBox2(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  vec3 p = vRoomPos;
  // --- walls: vertical gradient
  float h = clamp(p.y / ROOM_HEIGHT, 0.0, 1.0);
  vec3 wall = mix(uWallLow, uWallHigh, smoothstep(0.25, 0.95, h));
  // wainscot below a soft rail at 0.95 m gives the room scale
  float aaY = max(fwidth(p.y), 1e-4);
  float lower = 1.0 - smoothstep(0.92 - aaY, 0.92 + aaY, p.y);
  wall = mix(wall, uWainscot, lower);
  float rail = smoothstep(0.92 - aaY, 0.92 + aaY, p.y) * (1.0 - smoothstep(0.98 - aaY, 0.98 + aaY, p.y));
  wall = mix(wall, uRail, rail);
  // playful staggered polka dots on the upper wall
  {
    float u = abs(p.x) > abs(p.z) ? p.z * sign(p.x) : -p.x * sign(p.z);
    vec2 dg = vec2(u, p.y - 1.2) / 0.36;
    float row = floor(dg.y);
    dg.x += 0.5 * mod(row, 2.0);
    vec2 dc = fract(dg) - 0.5;
    float dd = length(dc) - 0.12;
    float daa = max(fwidth(dd), 1e-4);
    float dots = (1.0 - smoothstep(-daa, daa, dd)) * smoothstep(1.15, 1.35, p.y) * (1.0 - smoothstep(ROOM_HEIGHT - 0.8, ROOM_HEIGHT - 0.55, p.y));
    wall = mix(wall, uRail, dots * 0.55);
  }

  // --- floor: rounded tiles with a two-tone checker
  vec2 g = p.xz / uTile;
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5;
  float checker = mod(cell.x + cell.y, 2.0);
  vec3 floorCol = mix(uFloorA, uFloorB, checker);
  float d = sdRoundBox2(f, vec2(0.475), 0.13);
  float aa = max(fwidth(d), 1e-4) * 1.2;
  float grout = smoothstep(-aa, aa, d);
  floorCol = mix(floorCol, uGroutCol, grout * 0.85);
  // subtle bevel: tiles slightly lighter in the middle
  floorCol *= 1.0 + 0.025 * (1.0 - smoothstep(0.0, 0.45, length(f)));

  float edge = max(abs(p.x), abs(p.z));
  float patternFade = 1.0 - smoothstep(ROOM_HALF - 0.8, ROOM_HALF - 0.5, edge);
  floorCol = mix(mix(uFloorA, uFloorB, 0.5), floorCol, patternFade);

  float floorMask = 1.0 - smoothstep(0.0, 0.42, p.y);
  vec3 col = mix(wall, floorCol, floorMask);
  col = mix(col, uCeil, smoothstep(ROOM_HEIGHT - 0.7, ROOM_HEIGHT - 0.1, p.y));

  // --- fake occlusion in the cove and corners
  float dWall = ROOM_HALF - edge;
  float coveAO = (1.0 - smoothstep(0.0, 1.2, dWall)) * (1.0 - smoothstep(0.0, 1.3, p.y));
  float dx = ROOM_HALF - abs(p.x);
  float dz = ROOM_HALF - abs(p.z);
  float cornerAO = 1.0 - smoothstep(0.0, 1.4, max(dx, dz));
  float ao = (1.0 - 0.2 * coveAO) * (1.0 - 0.1 * cornerAO);

  // --- studio light pool on the floor + a touch of vignette up the walls
  float pool = 1.0 - smoothstep(0.4, 3.0, length(p.xz));
  col *= ao * (0.95 + 0.07 * pool * floorMask);

  diffuseColor.rgb *= col;
  // Studio backdrop: walls are softly self-lit so they stay clean pastel, not muddy.
  float wallMask = 1.0 - floorMask;
  roomGlow = col * ((0.26 + 0.14 * h) * wallMask + 0.05);
}
`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += roomGlow;',
      );
  };
  // Make sure this program is cached separately from plain standard materials.
  mat.customProgramCacheKey = () => 'snapling-room-v1';
  return mat;
}
