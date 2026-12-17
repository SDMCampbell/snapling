/**
 * Throwaway dev harness for the engine + room (not part of the app).
 * Open /src/engine/dev/index.html (add ?debug for the stats overlay).
 */
import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import {
  LAYER_MOVING, type Entity, type GrabCandidate, type GrabHandle, type Game, type HitInfo, type HitResult, type HandEvent,
} from '../../core/contracts';
import { createGame, type EngineGame } from '../index';
import { createRoom } from '../../room/index';
import { createAvatar } from '../../avatar/index';
import { createDemoModel } from '../../voxel/demo';

const params = new URLSearchParams(location.search);
const WITH_AVATAR = params.has('avatar');
const hits: Array<{ kind: string; strength: number; who: string }> = [];
const handEvents: Array<{ type: string; speed: number }> = [];

const COLORS = [0xff8fa3, 0x7cc6fe, 0xffd166, 0x95e1a8, 0xc3a6ff];

interface TestBox extends Entity {
  readonly id: JoltNS.BodyID;
  position(): THREE.Vector3;
  poke(dir: THREE.Vector3, at: THREE.Vector3): void;
  hit(ray: THREE.Ray): number | null;
}

function createTestBox(game: Game, size: number, at: THREE.Vector3, color: number): TestBox {
  const { Jolt, bodyInterface } = game.physics;
  const half = size / 2;

  const geo = new THREE.BoxGeometry(size, size, size);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const he = new Jolt.Vec3(half, half, half);
  const shape = new Jolt.BoxShape(he, 0.02);
  const pos = new Jolt.RVec3(at.x, at.y, at.z);
  const rot = new Jolt.Quat(0, 0, 0, 1);
  const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Dynamic, LAYER_MOVING);
  bcs.mFriction = 0.6;
  bcs.mRestitution = 0.25;
  bcs.mMotionQuality = Jolt.EMotionQuality_LinearCast; // no tunnelling on hard flings
  // NOTE: BodyID returned *by value* from Jolt is a shared temporary -- copy it.
  const tmpId = bodyInterface.CreateAndAddBody(bcs, Jolt.EActivation_Activate);
  const id = new Jolt.BodyID(tmpId.GetIndexAndSequenceNumber());
  [bcs, he, pos, rot].forEach((o) => Jolt.destroy(o));

  const vTmp = new Jolt.Vec3(0, 0, 0);
  const rTmp = new Jolt.RVec3(0, 0, 0);
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const inv = new THREE.Matrix4();
  const localRay = new THREE.Ray();
  const box3 = new THREE.Box3(new THREE.Vector3(-half, -half, -half), new THREE.Vector3(half, half, half));
  const hitPt = new THREE.Vector3();

  // grab state: spring the grab point toward the finger target
  let grabbed = false;
  const target = new THREE.Vector3();
  const unsub = game.physics.onPreStep((dt) => {
    if (!grabbed) return;
    const cur = bodyInterface.GetPosition(id);
    const k = 18;
    let vx = (target.x - cur.GetX()) * k, vy = (target.y - cur.GetY()) * k, vz = (target.z - cur.GetZ()) * k;
    const len = Math.hypot(vx, vy, vz), max = 12;
    if (len > max) { vx *= max / len; vy *= max / len; vz *= max / len; }
    // blend velocity so it feels springy, keep a bit of gravity sag
    const lv = bodyInterface.GetLinearVelocity(id);
    const a = 1 - Math.exp(-14 * dt);
    vTmp.Set(lv.GetX() + (vx - lv.GetX()) * a, lv.GetY() + (vy - lv.GetY()) * a, lv.GetZ() + (vz - lv.GetZ()) * a);
    bodyInterface.SetLinearVelocity(id, vTmp);
    const av = bodyInterface.GetAngularVelocity(id);
    vTmp.Set(av.GetX() * 0.9, av.GetY() * 0.9, av.GetZ() * 0.9);
    bodyInterface.SetAngularVelocity(id, vTmp);
  });

  const sync = () => {
    const bp = bodyInterface.GetPosition(id);
    const br = bodyInterface.GetRotation(id);
    p.set(bp.GetX(), bp.GetY(), bp.GetZ());
    q.set(br.GetX(), br.GetY(), br.GetZ(), br.GetW());
    mesh.position.copy(p);
    mesh.quaternion.copy(q);
    mesh.updateMatrixWorld();
  };
  sync();

  const hit = (ray: THREE.Ray): number | null => {
    inv.copy(mesh.matrixWorld).invert();
    localRay.copy(ray).applyMatrix4(inv);
    const h = localRay.intersectBox(box3, hitPt);
    if (!h) return null;
    hitPt.applyMatrix4(mesh.matrixWorld);
    return hitPt.distanceTo(ray.origin);
  };

  const box: TestBox = {
    id,
    object3d: mesh,
    position: () => p.clone(),
    update() { sync(); },
    hit,
    pick(ray): GrabCandidate | null {
      const d = hit(ray);
      if (d === null) return null;
      return {
        distance: d,
        begin(): GrabHandle {
          grabbed = true;
          bodyInterface.ActivateBody(id);
          return {
            move(t) { target.copy(t); },
            release(v) {
              grabbed = false;
              vTmp.Set(v.x, v.y, v.z);
              bodyInterface.SetLinearVelocity(id, vTmp);
              if (v.length() > 4) game.burst('stars', p);
            },
          };
        },
      };
    },
    receiveHit(h: HitInfo): HitResult {
      // knock the box along the hit direction, scaled by strength
      const k = 1.2 + h.strength * 4;
      vTmp.Set(h.direction.x * k, h.direction.y * k + 1.2 * h.strength, h.direction.z * k);
      rTmp.Set(h.point.x, h.point.y, h.point.z);
      bodyInterface.AddImpulse(id, vTmp, rTmp);
      hits.push({ kind: h.kind, strength: h.strength, who: 'box' });
      return { ...h, damageDealt: 0, totalDamage: 0, ko: false, voxelsLost: 0 };
    },
    poke(dir, at) {
      vTmp.Set(dir.x * 2.5, 2.2, dir.z * 2.5);
      rTmp.Set(at.x, at.y, at.z);
      bodyInterface.AddImpulse(id, vTmp, rTmp);
    },
    dispose() {
      unsub();
      bodyInterface.RemoveBody(id);
      bodyInterface.DestroyBody(id);
      Jolt.destroy(id);
      Jolt.destroy(vTmp);
      Jolt.destroy(rTmp);
      geo.dispose();
      mat.dispose();
    },
  };
  return box;
}

async function main() {
  const app = document.getElementById('app')!;
  const game = (await createGame(app)) as EngineGame;
  createRoom(game); // adds itself (game.add is idempotent)

  const boxes: TestBox[] = [];
  const spots: Array<[number, number, number, number]> = WITH_AVATAR
    ? [[-1.1, 0.6, -0.4, 0.3], [1.1, 0.8, -0.5, 0.26]]
    : [
      [0, 0.6, 0, 0.42],
      [-0.9, 1.2, -0.6, 0.3],
      [0.9, 1.6, -0.4, 0.3],
      [0.5, 2.2, 0.9, 0.22],
      [-0.6, 2.6, 0.8, 0.22],
    ];
  spots.forEach(([x, y, z, s], i) => {
    const b = createTestBox(game, s, new THREE.Vector3(x, y, z), COLORS[i % COLORS.length]);
    boxes.push(b);
    game.add(b);
  });

  let avatar: ReturnType<typeof createAvatar> | null = null;
  if (WITH_AVATAR) {
    avatar = createAvatar(game, createDemoModel());
    avatar.placeAt(new THREE.Vector3(0, 0, 0));
    game.add(avatar);
    avatar.onHit((r) => hits.push({ kind: r.kind, strength: r.strength, who: 'avatar' }));
    const follow: Entity = {
      object3d: new THREE.Object3D(),
      update() { if (avatar) game.focus(avatar.position); },
      dispose() {},
    };
    game.add(follow);
  }
  game.onHand((e: HandEvent) => handEvents.push({ type: e.type, speed: +e.speed.toFixed(2) }));

  const tmp = new THREE.Vector3();
  game.onTap((e) => {
    // boxes implement receiveHit, so taps only arrive for empty space here
    const hit = game.physics.raycast(e.ray.origin, e.ray.direction, 20);
    if (hit) game.burst('dust', hit.point);
    void tmp;
  });

  const toScreen = (p: THREE.Vector3) => {
    const v = p.clone().project(game.camera);
    const r = game.canvas.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  };

  (window as unknown as Record<string, unknown>).__harness = {
    game,
    boxes,
    avatar,
    hits,
    handEvents,
    boxPosition: (i: number) => boxes[i].position().toArray(),
    project: (i: number) => toScreen(boxes[i].position()),
    avatarPosition: () => (avatar ? avatar.position.toArray() : null),
    avatarScreen: () => (avatar ? toScreen(avatar.position) : null),
    avatarState: () => (avatar ? { mood: avatar.mood, damage: avatar.damage } : null),
    /** Put the creature back in the middle (between test phases). */
    resetAvatar: () => { avatar?.placeAt(new THREE.Vector3(0, 0, 0)); },
    burstAll: () => {
      game.burst('dust', new THREE.Vector3(-0.8, 0, 0.6));
      game.burst('sparkle', new THREE.Vector3(0, 0.9, 0.4));
      game.burst('stars', new THREE.Vector3(0.7, 0.8, 0.5));
    },
    /** Fling every box hard in a random direction (escape test). */
    stress: (speed = 25) => {
      const { Jolt, bodyInterface } = game.physics;
      const v = new Jolt.Vec3(0, 0, 0);
      for (const b of boxes) {
        const a = Math.random() * Math.PI * 2;
        v.Set(Math.cos(a) * speed, (Math.random() - 0.3) * speed, Math.sin(a) * speed);
        bodyInterface.SetLinearVelocity(b.id, v);
      }
      Jolt.destroy(v);
    },
    /** Max |x|,|z| and min/max y over all boxes. */
    extents: () => {
      let mxz = 0, minY = Infinity, maxY = -Infinity;
      for (const b of boxes) {
        const p = b.position();
        mxz = Math.max(mxz, Math.abs(p.x), Math.abs(p.z));
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      return { mxz, minY, maxY };
    },
    raycastDown: (x: number, z: number) => {
      const hit = game.physics.raycast(new THREE.Vector3(x, 3.5, z), new THREE.Vector3(0, -1, 0), 10);
      return hit ? hit.point.toArray() : null;
    },
  };
  (window as unknown as Record<string, unknown>).__ready = true;
}

main().catch((err) => {
  console.error(err);
  document.body.textContent = 'harness failed: ' + (err?.message ?? err);
});
