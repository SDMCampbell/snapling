/**
 * Minimal stand-in 2D Game for the avatar harness (dev only), used when the real 2D engine isn't
 * runnable yet (?stub) — same contract: ortho camera on the XY plane, Jolt physics (the engine's
 * own createPhysics), room walls on the live room bounds (the engine's bounds module), taps,
 * grab/throw with the mouse, and punches via receiveHit following the PLAN-2D direction rule.
 */
import * as THREE from 'three';
import { LAYER_NON_MOVING, type Entity, type Game, type GrabHandle, type HandEvent, type TapEvent, type ToolId } from '../../core/contracts';
import { fitStage, getRoomBounds, getStageView, onRoomBoundsChange } from '../../engine/bounds';
import { createPhysics } from '../../engine/physics';

export interface StubGame extends Game {
  readonly bursts: Record<string, number>;
  readonly shakes: number[];
}

export async function createStubGame(container: HTMLElement): Promise<StubGame> {
  const physics = await createPhysics();
  const { Jolt } = physics;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3e2d6);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  camera.position.set(0, 0, 10);

  // --- room: drawn floor / walls + static colliders on the bounds ---
  const roomGroup = new THREE.Group();
  scene.add(roomGroup);
  const wallMat = new THREE.MeshBasicMaterial({ color: 0xc9a48f });
  const floorMat = new THREE.MeshBasicMaterial({ color: 0xb98a73 });
  const backMat = new THREE.MeshBasicMaterial({ color: 0xfbefe6 });
  let walls: InstanceType<typeof Jolt.BodyID>[] = [];
  const bi = physics.bodyInterface;
  const addBox = (cx: number, cy: number, hx: number, hy: number) => {
    const half = new Jolt.Vec3(hx, hy, 1);
    const shape = new Jolt.BoxShape(half, 0.02);
    const pos = new Jolt.RVec3(cx, cy, 0);
    const rot = new Jolt.Quat(0, 0, 0, 1);
    const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Static, LAYER_NON_MOVING);
    bcs.mFriction = 0.8;
    const body = bi.CreateBody(bcs);
    Jolt.destroy(bcs); Jolt.destroy(half); Jolt.destroy(pos); Jolt.destroy(rot);
    const id = new Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
    bi.AddBody(id, Jolt.EActivation_DontActivate);
    walls.push(id);
  };
  const quad = (x0: number, y0: number, x1: number, y1: number, mat: THREE.Material, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mat);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
    roomGroup.add(m);
  };
  const rebuildRoom = () => {
    for (const id of walls) { bi.RemoveBody(id); bi.DestroyBody(id); Jolt.destroy(id); }
    walls = [];
    for (const c of roomGroup.children) (c as THREE.Mesh).geometry.dispose();
    roomGroup.clear();
    const B = getRoomBounds(), V = getStageView();
    const T = 1;
    addBox((B.left + B.right) / 2, B.floor - T, B.width / 2 + 2 * T, T);
    addBox((B.left + B.right) / 2, B.ceiling + T, B.width / 2 + 2 * T, T);
    addBox(B.left - T, (B.floor + B.ceiling) / 2, T, B.height / 2 + 2 * T);
    addBox(B.right + T, (B.floor + B.ceiling) / 2, T, B.height / 2 + 2 * T);
    quad(V.left, V.bottom, V.right, V.top, wallMat, -0.5);
    quad(B.left, B.floor, B.right, B.ceiling, backMat, -0.4);
    quad(V.left, V.bottom, V.right, B.floor, floorMat, -0.3);
    camera.left = V.left; camera.right = V.right; camera.top = V.top; camera.bottom = V.bottom;
    camera.updateProjectionMatrix();
  };
  const resize = () => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h);
    if (!fitStage(w, h, { top: 40, right: 0, bottom: 64, left: 0 })) rebuildRoom();
  };
  onRoomBoundsChange(() => {
    rebuildRoom();
    const B = getRoomBounds();
    physics.keepInside(B.left, B.right, B.floor, B.ceiling);
  });
  resize();
  addEventListener('resize', resize);

  // --- entities, loop ---
  const entities = new Set<Entity>();
  const taps = new Set<(e: TapEvent) => void>();
  const hands = new Set<(e: HandEvent) => void>();
  const bursts: Record<string, number> = {};
  const shakes: number[] = [];
  let pointerWorld: THREE.Vector3 | null = null;
  let paused = false;
  let stopUntil = 0;
  let last = performance.now();
  let time = 0;
  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (paused || now < stopUntil) { renderer.render(scene, camera); return; }
    time += dt;
    physics.advance(dt);
    for (const e of entities) e.update(dt, time);
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(frame);

  // --- mouse: click = punch (receiveHit), drag = grab + throw ---
  const ray = new THREE.Ray();
  const ndc = new THREE.Vector2();
  const toWorld = (ev: PointerEvent): THREE.Vector3 => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    const p = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(camera);
    ray.origin.set(p.x, p.y, 10);
    ray.direction.set(0, 0, -1);
    return new THREE.Vector3(p.x, p.y, 0);
  };
  let grab: { h: GrabHandle; ent: Entity; start: THREE.Vector3; t0: number; moved: boolean } | null = null;
  const trail: { p: THREE.Vector3; t: number }[] = [];
  canvas.addEventListener('pointerdown', (ev) => {
    const p = toWorld(ev);
    pointerWorld = p;
    let best: { c: ReturnType<NonNullable<Entity['pick']>>; e: Entity } | null = null;
    for (const e of entities) {
      const c = e.pick?.(ray.clone());
      if (c && (!best || c.distance < best.c!.distance)) best = { c, e };
    }
    if (best?.c) grab = { h: best.c.begin(), ent: best.e, start: p, t0: performance.now(), moved: false };
    canvas.setPointerCapture(ev.pointerId);
  });
  canvas.addEventListener('pointermove', (ev) => {
    const p = toWorld(ev);
    pointerWorld = p;
    trail.push({ p, t: performance.now() });
    while (trail.length > 8) trail.shift();
    if (grab) {
      if (p.distanceTo(grab.start) > 0.04) grab.moved = true;
      if (grab.moved) grab.h.move(p);
    }
  });
  canvas.addEventListener('pointerup', (ev) => {
    const p = toWorld(ev);
    const now = performance.now();
    const old = trail.find((t) => now - t.t < 120) ?? { p, t: now };
    const vel = p.clone().sub(old.p).divideScalar(Math.max(0.016, (now - old.t) / 1000));
    if (grab && grab.moved) {
      grab.h.release(vel);
    } else {
      if (grab) grab.h.release(new THREE.Vector3());
      const target = grab?.ent;
      for (const cb of taps) cb({ ray: ray.clone(), screen: { x: ev.clientX, y: ev.clientY } });
      if (target?.receiveHit) {
        const pos = (target as unknown as { position: THREE.Vector3 }).position;
        const dir = new THREE.Vector3(Math.sign(pos.x - p.x) || 1, 0.25, 0).normalize();
        target.receiveHit({ kind: 'punch', point: p, direction: dir, speed: 5, strength: 0.6, tool: 'hand' });
      }
    }
    grab = null;
  });

  let tool: ToolId = 'hand';
  const game: StubGame = {
    scene, camera, renderer, physics, canvas, bursts, shakes,
    add(e) { entities.add(e); scene.add(e.object3d); },
    remove(e) { entities.delete(e); e.object3d.removeFromParent(); },
    focus() { /* fixed 2D camera */ },
    burst(kind) { bursts[kind] = (bursts[kind] ?? 0) + 1; },
    shake(k) { shakes.push(k); if (shakes.length > 100) shakes.shift(); },
    hitStop(ms) { stopUntil = performance.now() + ms; },
    onHand(cb) { hands.add(cb); return () => { hands.delete(cb); }; },
    onTap(cb) { taps.add(cb); return () => { taps.delete(cb); }; },
    tools: [],
    get tool() { return tool; },
    setTool(id) { tool = id; },
    get pointerWorld() { return pointerWorld; },
    pause() { paused = true; },
    resume() { paused = false; last = performance.now(); },
    dispose() { cancelAnimationFrame(raf); renderer.dispose(); physics.dispose(); },
  };
  return game;
}
