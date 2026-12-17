import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type JoltNS from 'jolt-physics';
import { LAYER_NON_MOVING, type CreateRoom, type Entity } from '../core/contracts';
import { ROOM_COVE_RADIUS, ROOM_HALF, ROOM_HEIGHT } from '../engine/constants';
import { createRoomMaterial } from './material';

const WALL_THICKNESS = 1; // colliders are thick so nothing tunnels through
const FRICTION = 0.85;
const RESTITUTION = 0.15;

/**
 * The blank room: a soft pastel photo-studio cove, 6 x 6 x 4 m, floor at y = 0.
 * Visual: one rounded box seen from the inside (coved floor/wall/ceiling junctions),
 * shaded procedurally (tiled play-mat floor, warm wall gradient, fake cove occlusion).
 * Physics: static Jolt boxes for floor, walls and ceiling + 45° chamfer boxes along every
 * edge so bodies rest on (approximately) the visible cove instead of sinking into it.
 */
export const createRoom: CreateRoom = (game) => {
  const { scene, renderer } = game;
  const { Jolt, bodyInterface } = game.physics;

  const group = new THREE.Group();
  group.name = 'room';

  // --- Shell ------------------------------------------------------------------------
  const r = ROOM_COVE_RADIUS;
  const shellGeo = new RoundedBoxGeometry(ROOM_HALF * 2, ROOM_HEIGHT, ROOM_HALF * 2, 8, r);
  shellGeo.translate(0, ROOM_HEIGHT / 2, 0);
  const shellMat = createRoomMaterial();
  const shell = new THREE.Mesh(shellGeo, shellMat);
  shell.name = 'room-shell';
  shell.receiveShadow = true;
  shell.castShadow = false;
  shell.matrixAutoUpdate = false;
  shell.updateMatrix();
  group.add(shell);

  // --- Lighting -----------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xfff4ec, 0xe8b9a0, 0.75);
  hemi.position.set(0, ROOM_HEIGHT, 0);
  group.add(hemi);

  const key = new THREE.DirectionalLight(0xfff0e0, 2.4);
  key.position.set(1.1, 5.5, 1.9); // high: the shadow doubles as a drop shadow
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  const sh = key.shadow;
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 600;
  sh.mapSize.set(isSmall ? 1024 : 2048, isSmall ? 1024 : 2048);
  sh.radius = 6;
  sh.bias = -0.0004;
  sh.normalBias = 0.025;
  sh.intensity = 0.95;
  const sc = sh.camera;
  sc.left = -ROOM_HALF - 0.2;
  sc.right = ROOM_HALF + 0.2;
  sc.top = ROOM_HALF + 0.2;
  sc.bottom = -ROOM_HALF - 0.2;
  sc.near = 0.5;
  sc.far = 12;
  sc.updateProjectionMatrix();
  group.add(key, key.target);

  // Gentle rim/fill from behind-left so creatures don't go flat on the dark side.
  const fill = new THREE.DirectionalLight(0xdfe6ff, 0.45);
  fill.position.set(-2.5, 2.5, -2.5);
  group.add(fill);

  // Soft image-based lighting for nicer material response (one-time PMREM bake).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  const envTex = pmrem.fromScene(envScene, 0.04).texture;
  envScene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat.dispose();
    }
  });
  pmrem.dispose();
  const prevEnv = scene.environment;
  const prevEnvIntensity = scene.environmentIntensity;
  const prevBg = scene.background;
  scene.environment = envTex;
  scene.environmentIntensity = 0.25;
  scene.background = new THREE.Color(0xf6e4d8);

  // --- Physics colliders --------------------------------------------------------------
  const bodies: JoltNS.BodyID[] = [];
  const _q = new THREE.Quaternion();
  const _m = new THREE.Matrix4();

  const addBox = (
    hx: number, hy: number, hz: number,
    x: number, y: number, z: number,
    q: THREE.Quaternion = _q.identity(),
  ) => {
    const half = new Jolt.Vec3(hx, hy, hz);
    const shape = new Jolt.BoxShape(half, 0.05);
    const pos = new Jolt.RVec3(x, y, z);
    const rot = new Jolt.Quat(q.x, q.y, q.z, q.w);
    const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Static, LAYER_NON_MOVING);
    bcs.mFriction = FRICTION;
    bcs.mRestitution = RESTITUTION;
    const body = bodyInterface.CreateBody(bcs);
    const id = body.GetID();
    bodyInterface.AddBody(id, Jolt.EActivation_DontActivate);
    bodies.push(id);
    Jolt.destroy(bcs);
    Jolt.destroy(half);
    Jolt.destroy(pos);
    Jolt.destroy(rot);
  };

  const H = ROOM_HALF;
  const T = WALL_THICKNESS;
  const ext = H + T; // overlap at the outer corners
  // floor & ceiling
  addBox(ext, T / 2, ext, 0, -T / 2, 0);
  addBox(ext, T / 2, ext, 0, ROOM_HEIGHT + T / 2, 0);
  // walls
  const wy = ROOM_HEIGHT / 2;
  const wh = ROOM_HEIGHT / 2 + T;
  addBox(T / 2, wh, ext, H + T / 2, wy, 0);
  addBox(T / 2, wh, ext, -H - T / 2, wy, 0);
  addBox(ext, wh, T / 2, 0, wy, H + T / 2);
  addBox(ext, wh, T / 2, 0, wy, -H - T / 2);

  // Chamfers along all 12 inner edges, tangent to the cove arc at 45°.
  const n1 = new THREE.Vector3();
  const n2 = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const edgeDir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const chamferThick = 0.4;
  const chamferHalfWidth = 0.55;
  const addChamfer = (normalA: THREE.Vector3, normalB: THREE.Vector3, cornerPt: THREE.Vector3, edgeAxis: THREE.Vector3, edgeLen: number) => {
    n1.copy(normalA);
    n2.copy(normalB);
    nn.copy(n1).add(n2).normalize(); // points into the room
    // arc center = corner + r*(n1+n2); tangent point = center - r*nn
    mid.copy(cornerPt).addScaledVector(n1, r).addScaledVector(n2, r).addScaledVector(nn, -r);
    edgeDir.copy(edgeAxis).normalize();
    side.crossVectors(edgeDir, nn).normalize();
    _m.makeBasis(edgeDir, nn, side);
    _q.setFromRotationMatrix(_m);
    const c = mid.addScaledVector(nn, -chamferThick / 2);
    addBox(edgeLen / 2, chamferThick / 2, chamferHalfWidth, c.x, c.y, c.z, _q);
  };
  const up = new THREE.Vector3(0, 1, 0);
  const down = new THREE.Vector3(0, -1, 0);
  const axX = new THREE.Vector3(1, 0, 0);
  const axY = new THREE.Vector3(0, 1, 0);
  const axZ = new THREE.Vector3(0, 0, 1);
  const wallNormals: Array<[THREE.Vector3, 'x' | 'z', number]> = [
    [new THREE.Vector3(-1, 0, 0), 'x', H],
    [new THREE.Vector3(1, 0, 0), 'x', -H],
    [new THREE.Vector3(0, 0, -1), 'z', H],
    [new THREE.Vector3(0, 0, 1), 'z', -H],
  ];
  for (const [wn, axis, pos] of wallNormals) {
    const along = axis === 'x' ? axZ : axX;
    // floor edge
    corner.set(axis === 'x' ? pos : 0, 0, axis === 'z' ? pos : 0);
    addChamfer(up, wn, corner, along, H * 2);
    // ceiling edge
    corner.set(axis === 'x' ? pos : 0, ROOM_HEIGHT, axis === 'z' ? pos : 0);
    addChamfer(down, wn, corner, along, H * 2);
  }
  // vertical corner edges
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      corner.set(sx * H, ROOM_HEIGHT / 2, sz * H);
      addChamfer(new THREE.Vector3(-sx, 0, 0), new THREE.Vector3(0, 0, -sz), corner, axY, ROOM_HEIGHT);
    }
  }

  let disposed = false;
  const room: Entity = {
    object3d: group,
    update() {
      /* static */
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of bodies) {
        if (bodyInterface.IsAdded(id)) bodyInterface.RemoveBody(id);
        bodyInterface.DestroyBody(id);
      }
      bodies.length = 0;
      shellGeo.dispose();
      shellMat.dispose();
      key.shadow.map?.dispose();
      key.dispose();
      fill.dispose();
      hemi.dispose();
      if (scene.environment === envTex) {
        scene.environment = prevEnv;
        scene.environmentIntensity = prevEnvIntensity;
        scene.background = prevBg;
      }
      envTex.dispose();
      group.removeFromParent();
    },
  };

  game.add(room);
  return room;
};
