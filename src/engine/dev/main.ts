/**
 * Throwaway dev harness for the 2D engine + room + hand (not part of the app).
 * Open /src/engine/dev/index.html  (?debug = stats overlay, ?avatar = the real creature,
 * ?insets = fake HUD insets, ?tool=<id> = start with that tool, ?icons = tool icon sheet).
 */
import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import {
  LAYER_MOVING, type Entity, type GrabCandidate, type GrabHandle, type Game, type HitInfo, type HitResult, type HandEvent,
  type ToolId,
} from '../../core/contracts';
import { createGame, drawToolIcon, type EngineGame } from '../index';
import { createRoom } from '../../room/index';
import { createAvatar } from '../../avatar/index';
import { createDemoModel } from '../../voxel/demo';

const params = new URLSearchParams(location.search);
const WITH_AVATAR = params.has('avatar');
const hits: Array<{ kind: string; strength: number; who: string; dx: number; dy: number; tool: string }> = [];
const handEvents: Array<{ type: string; speed: number; tool: string }> = [];

const COLORS = [0xff8fa3, 0x7cc6fe, 0xffd166, 0x95e1a8, 0xc3a6ff];

interface TestBox extends Entity {
  readonly id: JoltNS.BodyID;
  position(): THREE.Vector3;
}

/** A flat, outlined 2D crate on a Plane2D Jolt body. */
function createTestBox(game: Game, size: number, at: THREE.Vector3, color: number): TestBox {
  const { Jolt, bodyInterface } = game.physics;
  const half = size / 2;

  const group = new THREE.Group();
  const outline = new THREE.Mesh(
    new THREE.PlaneGeometry(size + 0.03, size + 0.03),
    new THREE.MeshBasicMaterial({ color: 0x4a2c3a }),
  );
  outline.position.z = -0.002;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ color }));
  const shine = new THREE.Mesh(
    new THREE.PlaneGeometry(size * 0.78, size * 0.12),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }),
  );
  shine.position.set(-size * 0.04, half * 0.7, 0.001);
  outline.castShadow = true;
  // flat planes face the light: render both sides into the shadow map
  (outline.material as THREE.Material).shadowSide = THREE.DoubleSide;
  group.add(outline, face, shine);

  const he = new Jolt.Vec3(half, half, half);
  const shape = new Jolt.BoxShape(he, 0.02);
  const pos = new Jolt.RVec3(at.x, at.y, 0);
  const rot = new Jolt.Quat(0, 0, 0, 1);
  const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Dynamic, LAYER_MOVING);
  bcs.mFriction = 0.6;
  bcs.mRestitution = 0.3;
  bcs.mAllowedDOFs = Jolt.EAllowedDOFs_Plane2D;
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
  const local = new THREE.Vector3();

  let grabbed = false;
  const target = new THREE.Vector3();
  const unsub = game.physics.onPreStep((dt) => {
    if (!grabbed) return;
    const cur = bodyInterface.GetPosition(id);
    const k = 18;
    let vx = (target.x - cur.GetX()) * k, vy = (target.y - cur.GetY()) * k;
    const len = Math.hypot(vx, vy), max = 12;
    if (len > max) { vx *= max / len; vy *= max / len; }
    const lv = bodyInterface.GetLinearVelocity(id);
    const a = 1 - Math.exp(-14 * dt);
    vTmp.Set(lv.GetX() + (vx - lv.GetX()) * a, lv.GetY() + (vy - lv.GetY()) * a, 0);
    bodyInterface.SetLinearVelocity(id, vTmp);
    const av = bodyInterface.GetAngularVelocity(id);
    vTmp.Set(0, 0, av.GetZ() * 0.9);
    bodyInterface.SetAngularVelocity(id, vTmp);
  });

  const sync = () => {
    const bp = bodyInterface.GetPosition(id);
    const br = bodyInterface.GetRotation(id);
    p.set(bp.GetX(), bp.GetY(), 0);
    q.set(br.GetX(), br.GetY(), br.GetZ(), br.GetW());
    group.position.copy(p);
    group.quaternion.copy(q);
    group.updateMatrixWorld();
  };
  sync();

  const covers = (x: number, y: number) => {
    inv.copy(group.matrixWorld).invert();
    local.set(x, y, 0).applyMatrix4(inv);
    return Math.abs(local.x) <= half && Math.abs(local.y) <= half;
  };

  const box: TestBox = {
    id,
    object3d: group,
    position: () => p.clone(),
    update() { sync(); },
    pick(ray): GrabCandidate | null {
      if (!covers(ray.origin.x, ray.origin.y)) return null;
      return {
        distance: Math.max(0, ray.origin.z),
        begin(): GrabHandle {
          grabbed = true;
          bodyInterface.ActivateBody(id);
          return {
            move(t) { target.copy(t); },
            release(v) {
              grabbed = false;
              vTmp.Set(v.x, v.y, 0);
              bodyInterface.SetLinearVelocity(id, vTmp);
            },
          };
        },
      };
    },
    receiveHit(h: HitInfo): HitResult {
      const k = (1.2 + h.strength * 4) * size * size * 8;
      vTmp.Set(h.direction.x * k, h.direction.y * k, 0);
      rTmp.Set(h.point.x, h.point.y, 0);
      bodyInterface.AddImpulse(id, vTmp, rTmp);
      hits.push({ kind: h.kind, strength: h.strength, who: 'box', dx: h.direction.x, dy: h.direction.y, tool: h.tool });
      return { ...h, damageDealt: 0, totalDamage: 0, ko: false, voxelsLost: 0 };
    },
    dispose() {
      unsub();
      bodyInterface.RemoveBody(id);
      bodyInterface.DestroyBody(id);
      Jolt.destroy(id);
      Jolt.destroy(vTmp);
      Jolt.destroy(rTmp);
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
      });
    },
  };
  return box;
}

async function main() {
  const app = document.getElementById('app')!;
  const game = (await createGame(app)) as EngineGame;
  createRoom(game); // adds itself (game.add is idempotent)
  if (params.has('insets')) game.setViewInsets({ top: 70, bottom: 110 });

  const b = game.roomBounds;
  const boxes: TestBox[] = [];
  const spots: Array<[number, number, number]> = WITH_AVATAR
    ? [[b.left * 0.62, 0.4, 0.3], [b.right * 0.62, 0.8, 0.26]]
    : [
      [0, 0.5, 0.42],
      [b.left * 0.55, 1.2, 0.3],
      [b.right * 0.55, 1.6, 0.3],
      [b.right * 0.2, 2.2, 0.22],
      [b.left * 0.2, 2.6, 0.22],
    ];
  spots.forEach(([x, y, s], i) => {
    const box = createTestBox(game, s, new THREE.Vector3(x, y, 0), COLORS[i % COLORS.length]);
    boxes.push(box);
    game.add(box);
  });

  let avatar: ReturnType<typeof createAvatar> | null = null;
  if (WITH_AVATAR) {
    avatar = createAvatar(game, createDemoModel());
    avatar.placeAt(new THREE.Vector3(0, 0, 0));
    game.add(avatar);
    avatar.onHit((r) => hits.push({ kind: r.kind, strength: r.strength, who: 'avatar', dx: r.direction.x, dy: r.direction.y, tool: r.tool }));
  }
  game.onHand((e: HandEvent) => handEvents.push({ type: e.type, speed: +e.speed.toFixed(2), tool: e.tool }));
  const startTool = params.get('tool');
  if (startTool) game.setTool(startTool as ToolId);
  if (params.has('icons')) showIconSheet(game);
  game.onTap((e) => game.burst('dust', new THREE.Vector3(e.ray.origin.x, e.ray.origin.y, 0)));

  const v2 = new THREE.Vector2();
  const toScreen = (p: THREE.Vector3) => {
    const r = game.canvas.getBoundingClientRect();
    game.stage.worldToScreen(p.x, p.y, r.width, r.height, v2);
    return [r.left + v2.x, r.top + v2.y];
  };

  (window as unknown as Record<string, unknown>).__harness = {
    game,
    boxes,
    avatar,
    hits,
    handEvents,
    bounds: () => ({ ...game.roomBounds }),
    boxPosition: (i: number) => boxes[i].position().toArray(),
    project: (i: number) => toScreen(boxes[i].position()),
    worldToScreen: (x: number, y: number) => toScreen(new THREE.Vector3(x, y, 0)),
    avatarPosition: () => (avatar ? avatar.position.toArray() : null),
    avatarScreen: () => (avatar ? toScreen(avatar.position) : null),
    avatarState: () => (avatar ? { mood: avatar.mood, damage: avatar.damage } : null),
    handVisible: () => game.hand.visible,
    setTool: (id: ToolId) => game.setTool(id),
    tool: () => game.tool,
    tools: () => game.tools.map((t) => t.id),
    avatarStatus: () => (avatar ? { ...(avatar as unknown as { status?: object }).status } : null),
    resetAvatar: () => { avatar?.placeAt(new THREE.Vector3(0, 0, 0)); },
    healAvatar: () => { avatar?.heal(); },
    /** Non-transparent pixel fraction of each tool's icon (drawToolIcon smoke test). */
    iconCoverage: () => game.tools.map((t) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      drawToolIcon(t.id, g, 64);
      const d = g.getImageData(0, 0, 64, 64).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++;
      return [t.id, +(n / (64 * 64)).toFixed(3)];
    }),
    resetBox: (i: number, x: number, y: number) => {
      const { Jolt, bodyInterface } = game.physics;
      const p = new Jolt.RVec3(x, y, 0);
      const z = new Jolt.Vec3(0, 0, 0);
      bodyInterface.SetPositionAndRotation(boxes[i].id, p, new Jolt.Quat(0, 0, 0, 1), Jolt.EActivation_Activate);
      bodyInterface.SetLinearVelocity(boxes[i].id, z);
      bodyInterface.SetAngularVelocity(boxes[i].id, z);
      Jolt.destroy(p); Jolt.destroy(z);
    },
    burstAll: () => {
      const bb = game.roomBounds;
      game.burst('dust', new THREE.Vector3(bb.left * 0.5, 0, 0));
      game.burst('sparkle', new THREE.Vector3(0, 1.2, 0));
      game.burst('stars', new THREE.Vector3(bb.right * 0.5, 1.0, 0));
      game.burst('impact', new THREE.Vector3(bb.left * 0.4, 1.8, 0));
      game.burst('debris', new THREE.Vector3(bb.right * 0.3, 1.8, 0));
    },
    /** Fling every box hard in a random direction (escape test). */
    stress: (speed = 25) => {
      const { Jolt, bodyInterface } = game.physics;
      const v = new Jolt.Vec3(0, 0, 0);
      for (const bx of boxes) {
        const a = Math.random() * Math.PI * 2;
        v.Set(Math.cos(a) * speed, Math.sin(a) * speed, 0);
        bodyInterface.SetLinearVelocity(bx.id, v);
      }
      Jolt.destroy(v);
    },
    /** How far boxes stick out of the room (<= 0 = all inside), and max |z|. */
    escape: () => {
      const bb = game.roomBounds;
      let out = -Infinity, mz = 0;
      for (const bx of boxes) {
        const p = bx.position();
        const { Jolt, bodyInterface } = game.physics;
        void Jolt;
        const z = bodyInterface.GetPosition(bx.id).GetZ();
        mz = Math.max(mz, Math.abs(z));
        out = Math.max(out, bb.left - p.x, p.x - bb.right, bb.floor - p.y, p.y - bb.ceiling);
      }
      return { out, mz };
    },
  };
  (window as unknown as Record<string, unknown>).__ready = true;
}

/** All tool icons in a row (drawToolIcon), at two sizes, on a card. */
function showIconSheet(game: Game) {
  const sheet = document.createElement('div');
  Object.assign(sheet.style, {
    position: 'absolute', left: '8px', right: '8px', top: '8px', zIndex: '5', display: 'flex', flexWrap: 'wrap',
    gap: '8px', padding: '10px', background: 'rgba(255,248,240,0.95)', borderRadius: '16px',
    boxShadow: '0 4px 14px rgba(74,44,58,0.25)', justifyContent: 'center',
  } as Partial<CSSStyleDeclaration>);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const size of [64, 40]) {
    for (const t of game.tools) {
      const c = document.createElement('canvas');
      c.width = c.height = Math.round(size * dpr);
      c.style.width = c.style.height = `${size}px`;
      c.style.background = size === 64 ? '#ffe9de' : 'transparent';
      c.style.borderRadius = '12px';
      c.title = t.name;
      drawToolIcon(t.id, c.getContext('2d')!, c.width);
      sheet.appendChild(c);
    }
  }
  document.getElementById('app')!.appendChild(sheet);
}

main().catch((err) => {
  console.error(err);
  document.body.textContent = 'harness failed: ' + (err?.message ?? err);
});
