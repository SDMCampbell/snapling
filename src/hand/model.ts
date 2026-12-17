import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { HAND } from './tuning';

/**
 * Articulation of the hand. All values 0..1.
 * curl[i]: finger i (0 index .. 3 pinky) closes toward the palm (both segments).
 * spread: fingers fan out. thumb: thumb folds across the palm. thumbOpen: thumb splays out.
 */
export interface HandPose {
  curl: [number, number, number, number];
  spread: number;
  thumb: number;
  thumbOpen: number;
}

export const makePose = (c: number[], spread: number, thumb: number, thumbOpen: number): HandPose => ({
  curl: [c[0], c[1], c[2], c[3]],
  spread,
  thumb,
  thumbOpen,
});

export const POSES = {
  open: makePose([0.1, 0.07, 0.11, 0.17], 0.65, 0.05, 1),
  anticipate: makePose([0.4, 0.44, 0.48, 0.52], 0.4, 0.25, 0.75),
  grip: makePose([0.74, 0.78, 0.82, 0.86], 0.15, 0.6, 0.45),
  fist: makePose([1, 1, 1, 1], 0, 1, 0),
  flat: makePose([0.02, 0.01, 0.02, 0.04], 0.1, 0.08, 0.3),
} as const;

export function copyPose(out: HandPose, a: HandPose): HandPose {
  for (let i = 0; i < 4; i++) out.curl[i] = a.curl[i];
  out.spread = a.spread;
  out.thumb = a.thumb;
  out.thumbOpen = a.thumbOpen;
  return out;
}

/** out = lerp(out, target, k) */
export function approachPose(out: HandPose, target: HandPose, k: number): HandPose {
  for (let i = 0; i < 4; i++) out.curl[i] += (target.curl[i] - out.curl[i]) * k;
  out.spread += (target.spread - out.spread) * k;
  out.thumb += (target.thumb - out.thumb) * k;
  out.thumbOpen += (target.thumbOpen - out.thumbOpen) * k;
  return out;
}

export function mixPose(out: HandPose, a: HandPose, b: HandPose, t: number): HandPose {
  for (let i = 0; i < 4; i++) out.curl[i] = a.curl[i] + (b.curl[i] - a.curl[i]) * t;
  out.spread = a.spread + (b.spread - a.spread) * t;
  out.thumb = a.thumb + (b.thumb - a.thumb) * t;
  out.thumbOpen = a.thumbOpen + (b.thumbOpen - a.thumbOpen) * t;
  return out;
}

// ---------------------------------------------------------------------------------
// Geometry layout (meters at scale 1). Right hand. Local frame:
//   +Y = fingers, +Z = back of the hand (faces the camera), -Z = palm, thumb on -X.
// ---------------------------------------------------------------------------------
const FINGER_X = [-0.0345, -0.0115, 0.0115, 0.0345];
const FINGER_LEN: Array<[number, number]> = [[0.042, 0.036], [0.047, 0.039], [0.043, 0.036], [0.035, 0.03]];
const FINGER_BASE_Y = [0.044, 0.047, 0.045, 0.04];
const FINGER_W = 0.0215;
const FINGER_D = 0.027;
const SPREAD_ANGLE = [0.2, 0.06, -0.07, -0.2];
const PROX_MAX = 1.55;
const DIST_MAX = 1.8;

const PART_PALM = 0;
const PART_HEEL = 1;
const PART_CUFF = 2;
const PART_STRIPE = 3;
const PART_FINGER0 = 4; // 4 fingers x 2 segments = 8 parts
const PART_THUMB0 = 12; // 2 segments
const PART_COUNT = 14;

const _m = new THREE.Matrix4();
const _s = new THREE.Matrix4();
const _j = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _t = new THREE.Matrix4();

const outlineVertex = /* glsl */ `
uniform float uWidth;
void main() {
  mat4 m = modelMatrix * instanceMatrix;
  vec4 wp = m * vec4(position, 1.0);
  vec3 n = normalize(mat3(m) * normal);
  wp.xyz += n * uWidth;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const outlineFragment = /* glsl */ `
uniform vec3 uColor;
void main() {
  gl_FragColor = vec4(uColor, 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * A chunky voxel-toy cartoon glove built from rounded blocks: palm + heel pad, cuff with a
 * stripe, four 2-segment fingers and a 2-segment thumb. One InstancedMesh for the fill
 * (lit, casts shadows) and one for an inverted-hull ink outline: 2 draw calls total.
 */
export class HandModel {
  /** Root: its matrix is set directly by the controller (position/rotation/squash). */
  readonly root = new THREE.Group();
  private readonly fill: THREE.InstancedMesh;
  private readonly outline: THREE.InstancedMesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly fillMat: THREE.MeshStandardMaterial;
  private readonly outlineMat: THREE.ShaderMaterial;

  constructor() {
    this.root.name = 'hand';
    this.root.matrixAutoUpdate = false;

    this.geometry = new RoundedBoxGeometry(1, 1, 1, 2, 0.3);
    this.fillMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.5,
      metalness: 0,
      envMapIntensity: 0.8,
    });
    this.fill = new THREE.InstancedMesh(this.geometry, this.fillMat, PART_COUNT);
    this.fill.castShadow = true;
    this.fill.receiveShadow = false;
    this.fill.frustumCulled = false;
    this.fill.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.outlineMat = new THREE.ShaderMaterial({
      uniforms: {
        uWidth: { value: HAND.outlineWidth * HAND.scale },
        uColor: { value: new THREE.Color(HAND.outlineColor) },
      },
      vertexShader: outlineVertex,
      fragmentShader: outlineFragment,
      side: THREE.BackSide,
    });
    this.outline = new THREE.InstancedMesh(this.geometry, this.outlineMat, PART_COUNT);
    this.outline.instanceMatrix = this.fill.instanceMatrix; // shared
    this.outline.frustumCulled = false;
    this.outline.castShadow = false;

    const glove = new THREE.Color(HAND.gloveColor);
    const shade = new THREE.Color(HAND.gloveShade);
    const cuff = new THREE.Color(HAND.cuffColor);
    const stripe = new THREE.Color(HAND.cuffStripe);
    for (let i = 0; i < PART_COUNT; i++) {
      let c = glove;
      if (i === PART_CUFF) c = cuff;
      else if (i === PART_STRIPE) c = stripe;
      else if (i === PART_HEEL) c = shade;
      else if (i >= PART_FINGER0 && i < PART_THUMB0 && (i - PART_FINGER0) % 2 === 1) c = shade;
      else if (i === PART_THUMB0 + 1) c = shade;
      this.fill.setColorAt(i, c);
    }
    if (this.fill.instanceColor) this.fill.instanceColor.needsUpdate = true;

    this.root.add(this.fill, this.outline);
    this.apply(POSES.open);
  }

  private set(i: number, m: THREE.Matrix4) {
    this.fill.setMatrixAt(i, m);
  }

  /** Box of size (w,h,d) whose bottom-center sits at the joint frame `joint`. */
  private segment(i: number, joint: THREE.Matrix4, w: number, h: number, d: number) {
    _t.makeTranslation(0, h * 0.5, 0);
    _s.makeScale(w, h + w * 0.25, d); // slight overlap into the joint so it reads solid
    _m.multiplyMatrices(joint, _t).multiply(_s);
    this.set(i, _m);
  }

  /** Writes all part matrices for a pose. */
  apply(p: HandPose) {
    // palm + heel pad
    _m.makeScale(0.094, 0.094, 0.047);
    this.set(PART_PALM, _m);
    _m.makeTranslation(-0.03, -0.024, -0.006).multiply(_s.makeScale(0.04, 0.052, 0.042));
    this.set(PART_HEEL, _m);
    // cuff + stripe
    _m.makeTranslation(0, -0.07, 0).multiply(_s.makeScale(0.104, 0.048, 0.062));
    this.set(PART_CUFF, _m);
    _m.makeTranslation(0, -0.061, 0).multiply(_s.makeScale(0.11, 0.012, 0.068));
    this.set(PART_STRIPE, _m);

    // fingers
    for (let f = 0; f < 4; f++) {
      const c = Math.min(1.1, Math.max(-0.2, p.curl[f]));
      const [l1, l2] = FINGER_LEN[f];
      const spread = SPREAD_ANGLE[f] * (0.15 + p.spread);
      _j.makeTranslation(FINGER_X[f], FINGER_BASE_Y[f], -0.003);
      _j.multiply(_r.makeRotationZ(spread));
      _j.multiply(_r.makeRotationX(-c * PROX_MAX));
      this.segment(PART_FINGER0 + f * 2, _j, FINGER_W, l1, FINGER_D);
      _j.multiply(_t.makeTranslation(0, l1, 0));
      _j.multiply(_r.makeRotationX(-c * DIST_MAX * 0.85));
      this.segment(PART_FINGER0 + f * 2 + 1, _j, FINGER_W * 0.97, l2, FINGER_D * 0.97);
    }

    // thumb: splays out when open, folds across the palm (palm side, -Z) when curled
    const tc = Math.min(1, Math.max(0, p.thumb));
    const to = Math.min(1, Math.max(0, p.thumbOpen));
    _j.makeTranslation(-0.043, -0.006, -0.008);
    _j.multiply(_r.makeRotationY(-0.35 - 0.5 * tc));
    _j.multiply(_r.makeRotationZ(0.15 + 0.75 * to - 0.55 * tc));
    _j.multiply(_r.makeRotationX(-0.25 - 0.9 * tc));
    this.segment(PART_THUMB0, _j, 0.025, 0.034, 0.027);
    _j.multiply(_t.makeTranslation(0, 0.034, 0));
    _j.multiply(_r.makeRotationZ(-0.15 - 0.9 * tc));
    _j.multiply(_r.makeRotationX(-0.15 - 0.4 * tc));
    this.segment(PART_THUMB0 + 1, _j, 0.024, 0.029, 0.026);

    this.fill.instanceMatrix.needsUpdate = true;
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  dispose() {
    this.geometry.dispose();
    this.fillMat.dispose();
    this.outlineMat.dispose();
    this.fill.dispose();
    this.root.removeFromParent();
  }
}
