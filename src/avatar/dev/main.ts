/**
 * Living-avatar dev harness (not part of the app).
 * Open /src/avatar/dev/index.html?model=bean|tall|wide|all  (add &debug for engine stats,
 * &lattice to draw the soft-body lattice).
 */
import * as THREE from 'three';
import type { Entity, Game, HitKind, HitResult, VoxelModel } from '../../core/contracts';
import { createGame } from '../../engine/index';
import { createRoom } from '../../room/index';
import { createDemoModel } from '../../voxel/demo';
import { createAvatar, type DebuggableAvatar } from '../index';
import { createTallModel, createWideModel } from './models';

const params = new URLSearchParams(location.search);
const which = params.get('model') ?? 'bean';

function modelsFor(name: string): VoxelModel[] {
  switch (name) {
    case 'tall': return [createTallModel()];
    case 'wide': return [createWideModel()];
    case 'all': return [createDemoModel(), createTallModel(), createWideModel()];
    default: return [createDemoModel()];
  }
}

/** Times the avatar pre-step, Jolt step and avatar update. */
function createPerf(game: Game) {
  const acc = { pre: 0, jolt: 0, update: 0, steps: 0, frames: 0 };
  let tPre = 0, tAfterPre = 0;
  return {
    acc,
    hookBefore() { game.physics.onPreStep(() => { tPre = performance.now(); }); },
    hookAfter() {
      game.physics.onPreStep(() => { tAfterPre = performance.now(); acc.pre += tAfterPre - tPre; });
      game.physics.onPostStep(() => { acc.jolt += performance.now() - tAfterPre; acc.steps++; });
    },
    wrap(a: DebuggableAvatar) {
      const orig = a.update.bind(a);
      a.update = (dt: number, time: number) => {
        const t0 = performance.now();
        orig(dt, time);
        acc.update += performance.now() - t0;
        acc.frames++;
      };
    },
    report() {
      const s = Math.max(1, acc.steps), f = Math.max(1, acc.frames);
      return { preStepMs: acc.pre / s, joltStepMs: acc.jolt / s, updateMs: acc.update / f, steps: acc.steps, frames: acc.frames };
    },
    reset() { acc.pre = acc.jolt = acc.update = 0; acc.steps = acc.frames = 0; },
  };
}

function latticeLines(a: DebuggableAvatar): Entity {
  const lat = a.debug.lattice;
  const geo = new THREE.BufferGeometry();
  const ne = lat.edgeKind.length;
  const arr = new Float32Array(ne * 6);
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x222222, depthTest: false, transparent: true, opacity: 0.35 }));
  lines.frustumCulled = false;
  lines.renderOrder = 10;
  return {
    object3d: lines,
    update() {
      const p = a.debug.positions();
      for (let e = 0; e < ne; e++) {
        const i = lat.edges[e * 2] * 3, j = lat.edges[e * 2 + 1] * 3;
        arr.set([p[i], p[i + 1], p[i + 2], p[j], p[j + 1], p[j + 2]], e * 6);
      }
      geo.attributes.position.needsUpdate = true;
    },
    dispose() { geo.dispose(); },
  };
}

async function main() {
  const app = document.getElementById('app')!;
  const game = await createGame(app);
  createRoom(game);

  const perf = createPerf(game);
  perf.hookBefore();
  const models = modelsFor(which);
  const avatars: DebuggableAvatar[] = models.map((m, i) => {
    const a = createAvatar(game, m) as DebuggableAvatar;
    const x = models.length === 1 ? 0 : (i - (models.length - 1) / 2) * 1.1;
    a.placeAt(new THREE.Vector3(x, 0, 0));
    perf.wrap(a);
    game.add(a);
    if (params.has('lattice')) game.add(latticeLines(a));
    return a;
  });
  perf.hookAfter();

  // Camera follows the first creature.
  const follow: Entity = {
    object3d: new THREE.Object3D(),
    update() { game.focus(avatars[0].position); },
    dispose() {},
  };
  game.add(follow);

  const moodEl = document.getElementById('mood')!;
  const showMood = () => {
    moodEl.textContent = avatars.map((a) => `${a.model.meta.name}: ${a.mood} · ${Math.round(a.damage * 100)}%`).join(' | ');
  };
  const hitLog: HitResult[] = [];
  avatars.forEach((a) => {
    a.onMoodChange(showMood);
    a.onHit((r) => { hitLog.push(r); if (hitLog.length > 500) hitLog.shift(); showMood(); });
  });
  showMood();
  document.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
    b.addEventListener('click', () => avatars.forEach((a) => a.act(b.dataset.act as 'jump')));
  });

  const ray = new THREE.Ray();
  /** Punch / slap avatar i through receiveHit, from the camera side (yaw offset in radians). */
  const hitAvatar = (i: number, kind: HitKind, strength: number, yaw = 0, lift = 0.15) => {
    const a = avatars[i];
    const from = game.camera.position.clone().sub(a.position).setY(0);
    from.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).setLength(2).add(a.position).setY(a.position.y + 0.1);
    ray.origin.copy(from);
    ray.direction.copy(a.position).sub(from).normalize();
    const cand = a.pick!(ray);
    if (!cand) return null;
    const point = ray.at(cand.distance, new THREE.Vector3());
    const dir = ray.direction.clone().setY(0).normalize();
    if (kind === 'slap') dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 * (Math.random() < 0.5 ? 1 : -1)).lerp(ray.direction, 0.3).normalize();
    dir.y += lift;
    dir.normalize();
    return a.receiveHit!({ kind, point, direction: dir, speed: 2 + strength * 10, strength });
  };
  document.querySelectorAll<HTMLButtonElement>('button[data-hit]').forEach((b) => {
    b.addEventListener('click', () => avatars.forEach((_, i) => hitAvatar(i, b.dataset.hit as HitKind, 0.8)));
  });
  document.querySelectorAll<HTMLButtonElement>('button[data-heal]').forEach((b) => {
    b.addEventListener('click', () => { avatars.forEach((a) => a.heal()); showMood(); });
  });
  const harness = {
    game,
    avatars,
    perf: () => perf.report(),
    resetPerf: () => perf.reset(),
    /** Screen position (CSS px) of avatar i's center. */
    project: (i = 0) => {
      const v = avatars[i].position.clone().project(game.camera);
      const r = game.canvas.getBoundingClientRect();
      return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
    },
    state: (i = 0) => {
      const a = avatars[i];
      const p = a.debug.positions();
      let finite = true, minY = Infinity, maxY = -Infinity;
      for (let k = 0; k < p.length; k++) if (!Number.isFinite(p[k])) finite = false;
      for (let k = 1; k < p.length; k += 3) { minY = Math.min(minY, p[k]); maxY = Math.max(maxY, p[k]); }
      const m = a.debug.motor;
      return {
        mood: a.mood, finite, upY: a.debug.up().y, tilt: m.tilt, grounded: m.grounded,
        pos: a.position.toArray(), minY, maxY, resets: m.resets, shapeError: m.shapeError, untangles: m.untangles, pops: m.pops,
        speed: Math.hypot(m.comVel[0], m.comVel[1], m.comVel[2]),
        damage: a.damage, debris: a.debug.debris.alive, debrisSpawned: a.debug.debris.spawned,
        voxelsRemoved: a.debug.wear.removed, voxelTotal: a.debug.wear.total, impacts: m.impacts,
        stats: { ...a.debug.stats }, meshVerts: a.debug.meshVertexCount,
      };
    },
    /** Programmatic grab-and-throw through the public pick()/GrabHandle API. */
    async fling(i: number, vx: number, vy: number, vz: number, holdMs = 250) {
      const a = avatars[i];
      ray.origin.copy(game.camera.position);
      ray.direction.copy(a.position).sub(game.camera.position).normalize();
      const cand = a.pick!(ray);
      if (!cand) return false;
      const h = cand.begin();
      const start = ray.at(cand.distance, new THREE.Vector3());
      const t0 = performance.now();
      await new Promise<void>((res) => {
        const tick = () => {
          const t = (performance.now() - t0) / 1000;
          h.move(start.clone().add(new THREE.Vector3(vx, vy, vz).multiplyScalar(Math.min(t, holdMs / 1000) * 0.5)).setY(start.y + 0.4 + vy * t * 0.1));
          if (performance.now() - t0 < holdMs) requestAnimationFrame(tick); else res();
        };
        tick();
      });
      h.release(new THREE.Vector3(vx, vy, vz));
      return true;
    },
    hit: (i: number, kind: HitKind, strength: number, yaw = 0, lift = 0.15) => {
      const r = hitAvatar(i, kind, strength, yaw, lift);
      return r && { kind: r.kind, dealt: r.damageDealt, total: r.totalDamage, ko: r.ko, lost: r.voxelsLost };
    },
    hits: (since = 0) => hitLog.slice(since).map((r) => ({ kind: r.kind, s: +r.strength.toFixed(2), speed: +r.speed.toFixed(1), dealt: +r.damageDealt.toFixed(3), total: +r.totalDamage.toFixed(3), ko: r.ko, lost: r.voxelsLost, y: +r.point.y.toFixed(2) })),
    hitCount: () => hitLog.length,
    heal: (i = 0) => avatars[i].heal(),
    tap(i = 0) {
      ray.origin.copy(game.camera.position);
      ray.direction.copy(avatars[i].position).sub(game.camera.position).normalize();
      return !!avatars[i].pick!(ray);
    },
  };
  (window as unknown as Record<string, unknown>).__avatarHarness = harness;
}

main().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;top:0;left:0;color:red">${String(err?.stack ?? err)}</pre>`);
});
