import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import { LAYER_MOVING, type Game } from '../core/contracts';
import type { RoomBounds } from '../engine/bounds';
import type { AttractionEvent } from './gadget';
import { CAN, CAN_LABELS, drawCan as drawCanArt } from './art';

/**
 * A fairground tin-can pyramid (3-2-1) by the right-hand wall: real Plane2D Jolt bodies, drawn as
 * pixel-art cans at the creature's pixel scale. Fling the creature into it (or let it lunge into it)
 * and the cans clatter everywhere; knocked cans are counted per burst ("4 CANS!", "CLEAN SWEEP!"),
 * and the pyramid restacks itself a few seconds after the dust settles (never on top of the creature).
 */

export type PropEvent =
  | { type: 'clank'; strength: number; x: number; y: number }
  | { type: 'knock'; count: number; total: number; sweep: boolean; x: number; y: number }
  | AttractionEvent;

const ART_W = CAN.w, ART_H = CAN.h;
const LABELS = CAN_LABELS;
const drawCan = (g: CanvasRenderingContext2D, label: [string, string, string]) => drawCanArt(g, label);

interface Can {
  id: JoltNS.BodyID;
  body: JoltNS.Body;
  mesh: THREE.Mesh;
  rest: THREE.Vector3;
  down: boolean;
  moving: boolean;
}

export interface CanStack {
  readonly group: THREE.Group;
  layout(b: RoomBounds): void;
  update(dt: number): void;
  /** Put the pyramid back (a poof of dust). */
  restack(): void;
  onEvent(cb: (e: PropEvent) => void): () => void;
  /** Where the creature is (so the cans never restack on top of it). */
  setCreature(get: (() => { x: number; y: number } | null) | null): void;
  dispose(): void;
}

export const CANS = {
  /** World meters per art pixel (about the creature's pixel size). */
  px: 0.019,
  mass: 0.35,
  friction: 0.55,
  restitution: 0.25,
  /** Restack once every can has been still this long after a knock (s), or this long at most. */
  settle: 2.2,
  maxDown: 7,
  /** A can moving faster than this (m/s) from rest makes a clank. */
  clankSpeed: 0.9,
  /** A tapped can flies off at about this speed (m/s). */
  flickSpeed: 3.2,
};

export function createCanStack(game: Game): CanStack {
  const { Jolt, bodyInterface: bi } = game.physics;
  const group = new THREE.Group();
  group.name = 'room-cans';
  const quad = new THREE.PlaneGeometry(1, 1);
  const textures: THREE.CanvasTexture[] = [];
  const mats = LABELS.map((l) => {
    const c = document.createElement('canvas');
    c.width = ART_W; c.height = ART_H;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    drawCan(g, l);
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
    t.colorSpace = THREE.SRGBColorSpace;
    textures.push(t);
    const m = new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.5, toneMapped: false });
    m.shadowSide = THREE.DoubleSide;
    return m;
  });
  const W = ART_W * CANS.px, H = ART_H * CANS.px;
  const listeners = new Set<(e: PropEvent) => void>();
  const emit = (e: PropEvent) => { for (const cb of listeners) { try { cb(e); } catch (err) { console.error('[room] prop listener', err); } } };
  let creature: (() => { x: number; y: number } | null) | null = null;

  const cans: Can[] = [];
  const v = new Jolt.Vec3(0, 0, 0);
  const rv = new Jolt.RVec3(0, 0, 0);
  const qz = new Jolt.Quat(0, 0, 0, 1);
  let baseX = 0, floor = 0, ready = false;

  // 3-2-1 pyramid, a hair apart so it stands still at rest
  const slots: [number, number][] = [[-1, 0], [0, 0], [1, 0], [-0.5, 1], [0.5, 1], [0, 2]];
  const gap = 0.006;
  const slotPos = (i: number, out: THREE.Vector3) => out.set(baseX + slots[i][0] * (W + gap), floor + H / 2 + slots[i][1] * (H + 0.002) + 0.001, 0);

  for (let i = 0; i < slots.length; i++) {
    const half = new Jolt.Vec3(W / 2, H / 2, 0.15);
    const shape = new Jolt.BoxShape(half, 0.01);
    const pos = new Jolt.RVec3(0, -50 - i, 0);
    const bcs = new Jolt.BodyCreationSettings(shape, pos, qz, Jolt.EMotionType_Dynamic, LAYER_MOVING);
    bcs.mAllowedDOFs = Jolt.EAllowedDOFs_Plane2D;
    bcs.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    bcs.mFriction = CANS.friction;
    bcs.mRestitution = CANS.restitution;
    bcs.mAngularDamping = 0.4;
    bcs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    bcs.mMassPropertiesOverride.mMass = CANS.mass;
    const body = bi.CreateBody(bcs);
    Jolt.destroy(bcs); Jolt.destroy(half); Jolt.destroy(pos);
    const id = new Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
    bi.AddBody(id, Jolt.EActivation_DontActivate);
    const mesh = new THREE.Mesh(quad, mats[i % mats.length]);
    mesh.scale.set(W, H, 1);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    group.add(mesh);
    cans.push({ id, body, mesh, rest: new THREE.Vector3(), down: false, moving: false });
  }

  const place = () => {
    for (let i = 0; i < cans.length; i++) {
      const c = cans[i];
      slotPos(i, c.rest);
      rv.Set(c.rest.x, c.rest.y, 0);
      bi.SetPositionAndRotation(c.id, rv, qz, Jolt.EActivation_DontActivate);
      v.Set(0, 0, 0);
      bi.SetLinearVelocity(c.id, v);
      bi.SetAngularVelocity(c.id, v);
      c.down = false;
      c.moving = false;
    }
    sync();
  };

  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const sync = () => {
    for (const c of cans) {
      const bp = c.body.GetPosition(), br = c.body.GetRotation();
      c.mesh.position.set(bp.GetX(), bp.GetY(), -0.02);
      q.set(br.GetX(), br.GetY(), br.GetZ(), br.GetW());
      c.mesh.quaternion.copy(q);
    }
  };

  // --- knock bookkeeping ---
  let burst = 0, burstQuiet = 0, downSince = -1, still = 0, t = 0;
  const burstAt = new THREE.Vector3();

  const angleOf = (c: Can) => { const r = c.body.GetRotation(); return 2 * Math.atan2(r.GetZ(), r.GetW()); };

  // v24: a tap that misses the creature but lands on a can flicks it (away from the finger, a bit up).
  const tapAt = new THREE.Vector3();
  const unsubTap = game.onTap((e) => {
    if (!ready) return;
    const dz = e.ray.direction.z;
    const k = Math.abs(dz) > 1e-6 ? -e.ray.origin.z / dz : 0;
    e.ray.at(k, tapAt);
    let best: Can | null = null, bd = Infinity;
    for (const c of cans) {
      const bp = c.body.GetPosition();
      const d = Math.hypot(tapAt.x - bp.GetX(), tapAt.y - bp.GetY());
      if (d < Math.max(W, H) * 0.6 + 0.03 && d < bd) { bd = d; best = c; }
    }
    if (!best) return;
    const bp = best.body.GetPosition();
    const side = Math.sign(bp.GetX() - tapAt.x) || (Math.random() < 0.5 ? -1 : 1);
    v.Set(side * CANS.flickSpeed * (0.8 + Math.random() * 0.4), CANS.flickSpeed * 0.9, 0);
    bi.SetLinearVelocity(best.id, v);
    v.Set(0, 0, -side * 9);
    bi.SetAngularVelocity(best.id, v);
    bi.ActivateBody(best.id);
    if (downSince < 0) downSince = t;
    tapAt.set(bp.GetX(), bp.GetY(), 0);
    try { game.burst('impact', tapAt); } catch { /* cosmetic */ }
  });

  const stack: CanStack = {
    group,
    layout(b) {
      const roomW = b.right - b.left;
      baseX = b.right - Math.max(W * 1.9, Math.min(0.75, roomW * 0.17));
      floor = b.floor;
      ready = true;
      place();
    },
    update(dt) {
      if (!ready) return;
      t += dt;
      let anyMoving = false, downCount = 0;
      for (const c of cans) {
        const bp = c.body.GetPosition();
        if (!Number.isFinite(bp.GetX() + bp.GetY()) || bp.GetY() < floor - 1) { place(); return; }
        const lv = c.body.GetLinearVelocity();
        const speed = Math.hypot(lv.GetX(), lv.GetY());
        const moving = speed > 0.08 || Math.abs(c.body.GetAngularVelocity().GetZ()) > 0.3;
        if (moving) anyMoving = true;
        if (speed > CANS.clankSpeed && !c.moving) emit({ type: 'clank', strength: Math.min(1, speed / 5), x: bp.GetX(), y: bp.GetY() });
        c.moving = speed > CANS.clankSpeed * 0.5;
        const a = Math.abs(angleOf(c));
        const off = Math.abs(bp.GetX() - c.rest.x) > W * 0.9 || bp.GetY() < c.rest.y - H * 0.45 || (a > 0.9 && a < Math.PI * 2 - 0.9);
        if (off && !c.down) {
          c.down = true;
          burst++;
          burstQuiet = 0;
          burstAt.set(bp.GetX(), bp.GetY(), 0);
          if (downSince < 0) downSince = t;
        }
        if (c.down) downCount++;
      }
      // a burst ends after 0.5 s without a new can going down
      if (burst > 0) {
        burstQuiet += dt;
        if (burstQuiet > 0.5) {
          emit({ type: 'knock', count: burst, total: downCount, sweep: downCount === cans.length, x: burstAt.x, y: burstAt.y });
          burst = 0;
        }
      }
      // restack once the cans have settled (or after a while), unless the creature is in the way
      if (downSince >= 0) {
        still = anyMoving ? 0 : still + dt;
        if (still > CANS.settle || t - downSince > CANS.maxDown) {
          const cr = creature?.();
          const clear = !cr || Math.abs(cr.x - baseX) > W * 2.6;
          if (clear && burst === 0) {
            stack.restack();
          }
        }
      }
      sync();
    },
    restack() {
      if (!ready) return;
      for (const c of cans) {
        if (c.down || c.moving) {
          const bp = c.body.GetPosition();
          p.set(bp.GetX(), bp.GetY(), 0);
          try { game.burst('dust', p); } catch { /* cosmetic */ }
        }
      }
      place();
      for (const c of cans) { try { game.burst('sparkle', c.rest); } catch { /* cosmetic */ } break; }
      downSince = -1; still = 0; burst = 0;
    },
    onEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    setCreature(get) { creature = get; },
    dispose() {
      unsubTap();
      for (const c of cans) {
        if (bi.IsAdded(c.id)) bi.RemoveBody(c.id);
        bi.DestroyBody(c.id);
        Jolt.destroy(c.id);
      }
      cans.length = 0;
      Jolt.destroy(v); Jolt.destroy(rv); Jolt.destroy(qz);
      for (const t2 of textures) t2.dispose();
      for (const m of mats) m.dispose();
      quad.dispose();
      listeners.clear();
      group.removeFromParent();
    },
  };
  return stack;
}
