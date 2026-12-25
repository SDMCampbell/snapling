import * as THREE from 'three';
import initJolt from 'jolt-physics';
import type JoltNS from 'jolt-physics';
import {
  LAYER_MOVING,
  LAYER_NON_MOVING,
  type JoltApi,
  type PhysicsWorld,
  type RayHit,
} from '../core/contracts';
import { FIXED_DT, MAX_SUBSTEPS } from './constants';

const NUM_OBJECT_LAYERS = 2;
const NUM_BROAD_PHASE_LAYERS = 2;

let joltPromise: Promise<JoltApi> | null = null;

/** Loads the Jolt WASM module once per page (shared between game instances). */
export function loadJolt(): Promise<JoltApi> {
  if (!joltPromise) {
    joltPromise = initJolt().catch((err: unknown) => {
      joltPromise = null; // allow a retry
      throw err;
    });
  }
  return joltPromise;
}

export interface EnginePhysics extends PhysicsWorld {
  /** Runs as many fixed steps as `dt` allows (accumulator). Returns the number of steps taken. */
  /** Advance by dt seconds of real time. scale < 1 = slow motion (smaller steps, one per frame-ish, so it stays smooth). */
  advance(dt: number, scale?: number): number;
  /** Milliseconds spent in the last advance() call (for the debug overlay). */
  readonly lastStepMs: number;
  /**
   * Move every dynamic body (rigid or soft) that sticks out of the given box back inside,
   * zeroing its velocity. Used when the 2D room shrinks (resize / rotation).
   */
  keepInside(minX: number, maxX: number, minY: number, maxY: number): number;
  dispose(): void;
}

export async function createPhysics(): Promise<EnginePhysics> {
  const Jolt = await loadJolt();

  // --- Layers (same layout as the JoltPhysics.js examples) -----------------
  const settings = new Jolt.JoltSettings();
  settings.mMaxBodies = 4096;
  settings.mMaxBodyPairs = 16384;
  settings.mMaxContactConstraints = 8192;

  const objectFilter = new Jolt.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
  objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
  objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

  const bpNonMoving = new Jolt.BroadPhaseLayer(0);
  const bpMoving = new Jolt.BroadPhaseLayer(1);
  const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(NUM_OBJECT_LAYERS, NUM_BROAD_PHASE_LAYERS);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
  Jolt.destroy(bpNonMoving); // mapped by value
  Jolt.destroy(bpMoving);

  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    settings.mBroadPhaseLayerInterface, NUM_BROAD_PHASE_LAYERS,
    settings.mObjectLayerPairFilter, NUM_OBJECT_LAYERS,
  );

  // JoltInterface takes ownership of the filters / layer interface.
  const jolt = new Jolt.JoltInterface(settings);
  Jolt.destroy(settings);

  const system = jolt.GetPhysicsSystem();
  const bodyInterface = system.GetBodyInterface();

  // --- Physics settings -----------------------------------------------------
  // Soft bodies are always simulated by PhysicsSystem; they use their own iteration
  // counts (SoftBodyCreationSettings.mNumIterations). These settings tune rigid contacts
  // and also the soft-body-vs-rigid contact solve.
  const ps = system.GetPhysicsSettings();
  ps.mNumVelocitySteps = 10;
  ps.mNumPositionSteps = 2;
  ps.mAllowSleeping = true;
  ps.mTimeBeforeSleep = 0.75;
  ps.mSpeculativeContactDistance = 0.02;
  ps.mPenetrationSlop = 0.01;
  system.SetPhysicsSettings(ps);

  const gravity = new Jolt.Vec3(0, -9.81, 0);
  system.SetGravity(gravity);
  Jolt.destroy(gravity);

  // Which way is down, in multiples of normal (the Gravity Switch flips it). Sleeping bodies don't notice a
  // change of gravity on their own, so every dynamic body is woken.
  let gravityScale = 1;
  const wakeIds = new Jolt.BodyIDVector();
  const setGravityScale = (scale: number) => {
    const k = Number.isFinite(scale) ? Math.max(-4, Math.min(4, scale)) : 1;
    if (k === gravityScale) return;
    gravityScale = k;
    const g = new Jolt.Vec3(0, -9.81 * k, 0);
    system.SetGravity(g);
    Jolt.destroy(g);
    wakeIds.clear();
    system.GetBodies(wakeIds);
    for (let i = 0, n = wakeIds.size(); i < n; i++) {
      const id = wakeIds.at(i);
      if (bodyInterface.GetMotionType(id) === Jolt.EMotionType_Dynamic) bodyInterface.ActivateBody(id);
    }
    wakeIds.clear();
  };

  // --- Step hooks -------------------------------------------------------------
  const pre: Array<(dt: number) => void> = [];
  const post: Array<(dt: number) => void> = [];
  const subscribe = (list: Array<(dt: number) => void>, cb: (dt: number) => void) => {
    list.push(cb);
    return () => {
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    };
  };
  // Snapshot buffer so callbacks may unsubscribe while iterating (no per-step allocation).
  const snapshot: Array<(dt: number) => void> = [];
  const runAll = (list: Array<(dt: number) => void>, dt: number) => {
    const n = list.length;
    if (n === 0) return;
    snapshot.length = n;
    for (let i = 0; i < n; i++) snapshot[i] = list[i];
    for (let i = 0; i < n; i++) {
      try {
        snapshot[i](dt);
      } catch (err) {
        console.error('[engine] physics step hook failed', err);
      }
    }
    snapshot.length = 0;
  };

  let accumulator = 0;
  let lastStepMs = 0;

  const advance = (dt: number, scale = 1): number => {
    const t0 = performance.now();
    const k = Math.max(0.05, Math.min(1, scale));
    const step = FIXED_DT * k; // slow motion: same number of steps per real second, each shorter
    accumulator += dt * k;
    let steps = 0;
    while (accumulator >= step - 1e-9 && steps < MAX_SUBSTEPS) {
      runAll(pre, step);
      jolt.Step(step, 1);
      runAll(post, step);
      accumulator -= step;
      steps++;
    }
    // Spiral-of-death guard: if we're still behind after MAX_SUBSTEPS, drop the backlog.
    if (accumulator >= step) accumulator = accumulator % step;
    lastStepMs = performance.now() - t0;
    return steps;
  };

  // --- Ray casts (narrow phase), scratch objects allocated once ---------------
  const ray = new Jolt.RRayCast();
  const rayOrigin = new Jolt.RVec3(0, 0, 0);
  const rayDir = new Jolt.Vec3(0, 0, 0);
  const raySettings = new Jolt.RayCastSettings();
  const collector = new Jolt.CastRayClosestHitCollisionCollector();
  const bpFilter = new Jolt.DefaultBroadPhaseLayerFilter(jolt.GetObjectVsBroadPhaseLayerFilter(), LAYER_MOVING);
  const objFilter = new Jolt.DefaultObjectLayerFilter(jolt.GetObjectLayerPairFilter(), LAYER_MOVING);
  const bodyFilter = new Jolt.BodyFilter();
  const shapeFilter = new Jolt.ShapeFilter();
  // Stable BodyID objects per body (so hits can be stored safely): keyed by index+sequence.
  const bodyIdCache = new Map<number, JoltNS.BodyID>();

  const raycast = (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null => {
    const len = dir.length();
    if (!(len > 1e-8) || !(maxDist > 0)) return null;
    const s = maxDist / len;
    rayOrigin.Set(origin.x, origin.y, origin.z);
    rayDir.Set(dir.x * s, dir.y * s, dir.z * s);
    ray.mOrigin = rayOrigin;
    ray.mDirection = rayDir;
    collector.Reset();
    system.GetNarrowPhaseQuery().CastRay(ray, raySettings, collector, bpFilter, objFilter, bodyFilter, shapeFilter);
    if (!collector.HadHit()) return null;
    const hit = collector.mHit;
    const fraction = hit.mFraction;
    const key = hit.mBodyID.GetIndexAndSequenceNumber();
    let bodyId = bodyIdCache.get(key);
    if (!bodyId) {
      bodyId = new Jolt.BodyID(key);
      bodyIdCache.set(key, bodyId);
    }
    const distance = fraction * maxDist;
    return {
      bodyId,
      distance,
      point: new THREE.Vector3(
        origin.x + (dir.x / len) * distance,
        origin.y + (dir.y / len) * distance,
        origin.z + (dir.z / len) * distance,
      ),
    };
  };

  const idVec = new Jolt.BodyIDVector();
  const posTmp = new Jolt.RVec3(0, 0, 0);
  const zeroV = new Jolt.Vec3(0, 0, 0);
  const keepInside = (minX: number, maxX: number, minY: number, maxY: number): number => {
    let moved = 0;
    idVec.clear();
    system.GetBodies(idVec);
    for (let i = 0, n = idVec.size(); i < n; i++) {
      const id = idVec.at(i);
      if (bodyInterface.GetMotionType(id) !== Jolt.EMotionType_Dynamic) continue;
      const p = bodyInterface.GetPosition(id);
      const px = p.GetX(), py = p.GetY(), pz = p.GetZ();
      const lb = bodyInterface.GetShape(id).GetLocalBounds();
      const lo = lb.mMin, hi = lb.mMax;
      // keep the shape's local box inside, but never demand more than the room can give
      const loX = Math.min(minX - lo.GetX(), (minX + maxX) / 2), hiX = Math.max(maxX - hi.GetX(), (minX + maxX) / 2);
      const loY = Math.min(minY - lo.GetY(), (minY + maxY) / 2), hiY = Math.max(maxY - hi.GetY(), (minY + maxY) / 2);
      const nx = Math.min(hiX, Math.max(loX, px));
      const ny = Math.min(hiY, Math.max(loY, py));
      if (Math.abs(nx - px) < 1e-4 && Math.abs(ny - py) < 1e-4) continue;
      posTmp.Set(nx, ny, pz);
      bodyInterface.SetPosition(id, posTmp, Jolt.EActivation_Activate);
      bodyInterface.SetLinearVelocity(id, zeroV);
      moved++;
    }
    idVec.clear();
    return moved;
  };

  const dispose = () => {
    Jolt.destroy(wakeIds);
    Jolt.destroy(idVec);
    Jolt.destroy(posTmp);
    Jolt.destroy(zeroV);
    pre.length = 0;
    post.length = 0;
    for (const id of bodyIdCache.values()) Jolt.destroy(id);
    bodyIdCache.clear();
    Jolt.destroy(ray);
    Jolt.destroy(rayOrigin);
    Jolt.destroy(rayDir);
    Jolt.destroy(raySettings);
    Jolt.destroy(collector);
    Jolt.destroy(bpFilter);
    Jolt.destroy(objFilter);
    Jolt.destroy(bodyFilter);
    Jolt.destroy(shapeFilter);
    Jolt.destroy(jolt);
  };

  return {
    Jolt,
    jolt,
    system,
    bodyInterface,
    fixedDt: FIXED_DT,
    onPreStep: (cb) => subscribe(pre, cb),
    onPostStep: (cb) => subscribe(post, cb),
    get gravityScale() { return gravityScale; },
    setGravityScale,
    raycast,
    advance,
    keepInside,
    get lastStepMs() { return lastStepMs; },
    dispose,
  };
}
