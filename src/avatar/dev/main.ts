/**
 * Living-avatar dev harness, 2D (not part of the app).
 * Open /src/avatar/dev/index.html?model=bean|tall|wide|washer|all
 *   &stub     use the stand-in 2D stage (stage2d.ts) instead of the real engine
 *   &lattice  draw the soft-body lattice
 */
import * as THREE from 'three';
import type { Entity, Game, HitKind, HitResult, ToolId, VoxelModel } from '../../core/contracts';
import { getRoomBounds } from '../../engine/bounds';
import { createDemoModel } from '../../voxel/demo';
import { createAvatar, type DebuggableAvatar } from '../index';
import { createTallModel, createWasherModel, createWideModel } from './models';
import { createStubGame } from './stage2d';

const params = new URLSearchParams(location.search);
const which = params.get('model') ?? 'bean';

function modelsFor(name: string): VoxelModel[] {
  switch (name) {
    case 'tall': return [createTallModel()];
    case 'wide': return [createWideModel()];
    case 'washer': return [createWasherModel()];
    case 'all': return [createDemoModel(), createTallModel(), createWideModel(), createWasherModel()];
    default: return [createDemoModel()];
  }
}

/** Times the avatar pre-step, Jolt step and avatar update. */
function createPerf(game: Game) {
  const acc = { pre: 0, jolt: 0, update: 0, steps: 0, frames: 0 };
  let tPre = 0, tAfterPre = 0;
  return {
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
        arr.set([p[i], p[i + 1], 0.05, p[j], p[j + 1], 0.05], e * 6);
      }
      geo.attributes.position.needsUpdate = true;
    },
    dispose() { geo.dispose(); },
  };
}

async function makeGame(app: HTMLElement): Promise<{ game: Game; engine: string }> {
  if (!params.has('stub')) {
    try {
      const { createGame } = await import('../../engine/index');
      const { createRoom } = await import('../../room/index');
      const game = await createGame(app);
      game.add(createRoom(game));
      return { game, engine: 'real' };
    } catch (err) {
      console.warn('[harness] real engine unavailable, using the stub stage', err);
      app.replaceChildren();
    }
  }
  return { game: await createStubGame(app), engine: 'stub' };
}

async function main() {
  const app = document.getElementById('app')!;
  const { game, engine } = await makeGame(app);
  // ?nofx: drop particle bursts (to look at the creature itself in screenshots)
  if (params.has('nofx')) (game as { burst: Game['burst'] }).burst = () => { /* muted */ };

  const perf = createPerf(game);
  perf.hookBefore();
  const models = modelsFor(which);
  const B0 = getRoomBounds();
  const avatars: DebuggableAvatar[] = models.map((m, i) => {
    const a = createAvatar(game, m) as DebuggableAvatar;
    const x = models.length === 1 ? 0 : B0.left + ((i + 0.5) / models.length) * B0.width;
    a.placeAt(new THREE.Vector3(x, 0, 0));
    perf.wrap(a);
    game.add(a);
    if (params.has('lattice')) game.add(latticeLines(a));
    return a;
  });
  perf.hookAfter();

  const moodEl = document.getElementById('mood')!;
  const showMood = () => {
    moodEl.textContent = `[${engine}] ` + avatars.map((a) => `${a.model.meta.name}: ${a.mood} · ${Math.round(a.damage * 100)}%`).join(' | ');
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
  /** Ray from the camera straight down -Z through (x, y). */
  const rayAt = (x: number, y: number) => { ray.origin.set(x, y, 10); ray.direction.set(0, 0, -1); return ray; };
  /** The creature's edge point on `side` (-1 left, +1 right) at height dy above its COM. */
  const edgePoint = (a: DebuggableAvatar, side: number, dy: number): THREE.Vector3 | null => {
    const B = getRoomBounds();
    const y = a.position.y + dy;
    const reach = Math.max(a.debug.motor.size * 2.5, 0.5);
    for (let k = reach; k >= 0; k -= 0.01) {
      const x = THREE.MathUtils.clamp(a.position.x + side * k, B.left, B.right);
      const c = a.pick!(rayAt(x, y));
      if (c) return new THREE.Vector3(x, y, 0);
    }
    return null;
  };
  /** Punch / slap avatar i from `side` (default: the side facing the room's center), PLAN-2D style. */
  const hitAvatar = (i: number, kind: HitKind, strength: number, side = 0, lift = 0.2, dy = 0, tool: ToolId = 'hand') => {
    const a = avatars[i];
    if (tool === 'mallet') {
      // overhead: the top of the creature, straight down
      const point = topPoint(a) ?? a.position.clone();
      return a.receiveHit!({ kind, point, direction: new THREE.Vector3(0, -1, 0), speed: 2 + strength * 10, strength, tool });
    }
    const s = side || (a.position.x > 0 ? 1 : -1) * (Math.random() < 0.8 ? 1 : -1);
    const point = edgePoint(a, s, dy) ?? edgePoint(a, s, 0) ?? a.position.clone();
    const dir = new THREE.Vector3(-s, lift, 0).normalize();
    return a.receiveHit!({ kind, point, direction: dir, speed: 2 + strength * 10, strength, tool });
  };
  /** The top of the creature above its COM. */
  const topPoint = (a: DebuggableAvatar): THREE.Vector3 | null => {
    const B = getRoomBounds();
    for (let y = Math.min(B.ceiling, a.position.y + a.debug.motor.size * 3); y > a.position.y - 0.5; y -= 0.01) {
      if (a.pick!(rayAt(a.position.x, y))) return new THREE.Vector3(a.position.x, y, 0);
    }
    return null;
  };
  document.querySelectorAll<HTMLButtonElement>('button[data-hit]').forEach((b) => {
    b.addEventListener('click', () => avatars.forEach((_, i) => hitAvatar(i, b.dataset.hit as HitKind, 0.8)));
  });
  document.querySelectorAll<HTMLButtonElement>('button[data-heal]').forEach((b) => {
    b.addEventListener('click', () => { avatars.forEach((a) => a.heal()); showMood(); });
  });
  const harness = {
    game,
    engine,
    avatars,
    bounds: () => ({ ...getRoomBounds() }),
    perf: () => perf.report(),
    resetPerf: () => perf.reset(),
    /** Screen position (CSS px) of a world point (default: avatar i's center). */
    project: (i = 0, dx = 0, dy = 0) => {
      const v = avatars[i].position.clone().add(new THREE.Vector3(dx, dy, 0)).project(game.camera);
      const r = game.canvas.getBoundingClientRect();
      return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
    },
    state: (i = 0) => {
      const a = avatars[i];
      const p = a.debug.positions();
      const B = getRoomBounds();
      let finite = true, minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, maxZ = 0;
      for (let k = 0; k < p.length; k++) if (!Number.isFinite(p[k])) finite = false;
      for (let k = 0; k < p.length; k += 3) {
        minX = Math.min(minX, p[k]); maxX = Math.max(maxX, p[k]);
        minY = Math.min(minY, p[k + 1]); maxY = Math.max(maxY, p[k + 1]);
        maxZ = Math.max(maxZ, Math.abs(p[k + 2]));
      }
      const m = a.debug.motor;
      const tol = 0.03;
      return {
        mood: a.mood, finite, angle: m.angle, tilt: m.tilt, grounded: m.grounded,
        pos: a.position.toArray(), minX, maxX, minY, maxY, maxZ,
        inBounds: minX > B.left - tol && maxX < B.right + tol && minY > B.floor - tol && maxY < B.ceiling + tol,
        resets: m.resets, pops: m.pops, unfolds: m.unfolds, minArea: m.minAreaRatio,
        speed: Math.hypot(m.comVel[0], m.comVel[1]),
        damage: a.damage, debris: a.debug.debris.alive, debrisSpawned: a.debug.debris.spawned,
        pixelsRemoved: a.debug.wear.removed, pixelTotal: a.debug.wear.total, impacts: m.impacts,
        stats: { ...a.debug.stats }, meshVerts: a.debug.meshVertexCount,
        status: { ...a.status }, flatX: m.flatX, flatY: m.flatY,
      };
    },
    /** Programmatic grab-and-throw through the public pick()/GrabHandle API. */
    async fling(i: number, vx: number, vy: number, holdMs = 250) {
      const a = avatars[i];
      const cand = a.pick!(rayAt(a.position.x, a.position.y));
      if (!cand) return false;
      const h = cand.begin();
      const start = new THREE.Vector3(a.position.x, a.position.y, 0);
      const t0 = performance.now();
      await new Promise<void>((res) => {
        const tick = () => {
          const t = Math.min((performance.now() - t0) / 1000, holdMs / 1000);
          h.move(start.clone().add(new THREE.Vector3(vx * t * 0.5, 0.35 + vy * t * 0.2, 0)));
          if (performance.now() - t0 < holdMs) requestAnimationFrame(tick); else res();
        };
        tick();
      });
      h.release(new THREE.Vector3(vx, vy, 0));
      return true;
    },
    hit: (i: number, kind: HitKind, strength: number, side = 0, lift = 0.2, dy = 0) => {
      const r = hitAvatar(i, kind, strength, side, lift, dy);
      return r && { kind: r.kind, dealt: r.damageDealt, total: r.totalDamage, ko: r.ko, lost: r.voxelsLost };
    },
    /** A tool hit (mallet comes from above). */
    tool: (i: number, kind: HitKind, tool: ToolId, strength: number, side = 0, lift = 0.2, dy = 0) => {
      const r = hitAvatar(i, kind, strength, side, lift, dy, tool);
      return r && { kind: r.kind, tool: r.tool, dealt: r.damageDealt, total: r.totalDamage, ko: r.ko, lost: r.voxelsLost };
    },
    /** Hold a continuous tool on avatar i for ms at ~rate ticks/s (taser / water / feather). Resolves with the tick count. */
    hold: (i: number, kind: HitKind, tool: ToolId, ms: number, strength = 0.5, rate = 10, side = 0) => new Promise<number>((res) => {
      const t0 = performance.now();
      let ticks = 0;
      const id = setInterval(() => {
        if (performance.now() - t0 >= ms) { clearInterval(id); res(ticks); return; }
        hitAvatar(i, kind, strength, side, 0, 0.02, tool);
        ticks++;
      }, 1000 / rate);
    }),
    hits: (since = 0) => hitLog.slice(since).map((r) => ({ kind: r.kind, tool: r.tool, s: +r.strength.toFixed(2), speed: +r.speed.toFixed(1), dealt: +r.damageDealt.toFixed(3), total: +r.totalDamage.toFixed(3), ko: r.ko, lost: r.voxelsLost, x: +r.point.x.toFixed(2), y: +r.point.y.toFixed(2) })),
    hitCount: () => hitLog.length,
    heal: (i = 0) => avatars[i].heal(),
    placeAt: (i: number, x: number) => avatars[i].placeAt(new THREE.Vector3(x, 0, 0)),
    pickAt: (i: number, x: number, y: number) => !!avatars[i].pick!(rayAt(x, y)),
    pointerTo: (x: number, y: number) => { const pw = game.pointerWorld; return pw ? [pw.x, pw.y, x, y] : null; },
  };
  (window as unknown as Record<string, unknown>).__avatarHarness = harness;
}

main().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;top:0;left:0;color:red">${String(err?.stack ?? err)}</pre>`);
});
