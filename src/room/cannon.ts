import * as THREE from 'three';
import type { Avatar, Game } from '../core/contracts';
import type { RoomBounds } from '../engine/bounds';

/**
 * A circus cannon by the left-hand wall. Throw the creature into its mouth (or knock it in, or drop
 * it there) and it gets stuffed in: the barrel shakes while the fuse burns, then BOOM, the creature
 * is fired across the room into the far wall and the tin cans. The cannon aims itself for the room
 * it is in (flat and fast in a wide room, steep in a tall phone room).
 *
 * Pure decoration for the physics (no collider): the creature passes in front of it. It drives the
 * avatar through the optional Avatar.stow / Avatar.launch.
 */

export type CannonEvent =
  | { type: 'cannon'; phase: 'load'; x: number; y: number }
  | { type: 'cannon'; phase: 'fire'; x: number; y: number; speed: number };

export const CANNON = {
  /** World meters per art pixel (the creature's pixel scale). */
  px: 0.02,
  /** The creature's centre within this of the muzzle loads it (m). */
  loadRadius: 0.42,
  /** A creature flying in on its own must be this fast (m/s) to get stuffed in (walking past never loads it). */
  loadSpeed: 2.2,
  /** After a player drops / throws it, this long (s) to reach the mouth and still count. */
  dropWindow: 0.9,
  /** A flying creature only loads within this long (s) of the player's last punch / swing / throw. */
  playerWindow: 1.3,
  /** Fuse time (s) from loading to the shot. */
  fuse: 1.1,
  /** Muzzle speed (m/s). */
  speed: 13.5,
  /** Spin on the way out (rad/s). */
  spin: 9,
  /** No reload for this long after a shot (s). */
  cooldown: 1.6,
};

const OUT = '#3b2733';
const BW = 26, BH = 12; // barrel art
const CW = 22, CH = 13; // carriage art

function drawBarrel(g: CanvasRenderingContext2D) {
  g.clearRect(0, 0, BW, BH);
  // outline: a tapered tube, breech (left) rounded, muzzle ring on the right
  g.fillStyle = OUT;
  g.fillRect(2, 1, BW - 6, BH - 2); g.fillRect(1, 2, 2, BH - 4); g.fillRect(0, 4, 1, BH - 8);
  g.fillRect(BW - 5, 0, 5, BH);
  // body
  g.fillStyle = '#5b5f7a'; g.fillRect(2, 2, BW - 7, BH - 4);
  g.fillStyle = '#7d82a3'; g.fillRect(3, 3, BW - 9, 2);
  g.fillStyle = '#a9aed0'; g.fillRect(4, 3, 6, 1);
  g.fillStyle = '#41445a'; g.fillRect(2, BH - 4, BW - 7, 2);
  // gold bands
  g.fillStyle = '#f4b63f'; g.fillRect(8, 2, 2, BH - 4); g.fillRect(15, 2, 2, BH - 4);
  g.fillStyle = '#c98d24'; g.fillRect(8, BH - 4, 2, 2); g.fillRect(15, BH - 4, 2, 2);
  // muzzle ring + dark bore
  g.fillStyle = '#e8584f'; g.fillRect(BW - 4, 1, 3, BH - 2);
  g.fillStyle = '#ff8a7a'; g.fillRect(BW - 4, 1, 3, 1);
  g.fillStyle = '#1a1220'; g.fillRect(BW - 2, 3, 2, BH - 6);
  // star
  g.fillStyle = '#fff3e0'; g.fillRect(11, 5, 3, 1); g.fillRect(12, 4, 1, 3);
}

function drawCarriage(g: CanvasRenderingContext2D) {
  g.clearRect(0, 0, CW, CH);
  // wooden cheek
  g.fillStyle = OUT; g.fillRect(3, 0, 15, 7); g.fillRect(2, 1, 17, 5);
  g.fillStyle = '#b8743a'; g.fillRect(3, 1, 15, 5);
  g.fillStyle = '#d99a5b'; g.fillRect(4, 1, 13, 1);
  g.fillStyle = '#8a5228'; g.fillRect(3, 5, 15, 1);
  // trail to the ground (left)
  g.fillStyle = OUT; g.fillRect(0, 6, 6, 5);
  g.fillStyle = '#8a5228'; g.fillRect(1, 7, 4, 3);
  // wheel (right of centre)
  const cx = 13, cy = 8, r = 5;
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y);
    if (d > r + 0.3) continue;
    g.fillStyle = d > r - 0.9 ? OUT : d > r - 2 ? '#e8584f' : (x === 0 || y === 0) ? '#f4b63f' : '#fff3e0';
    g.fillRect(cx + x, cy + y, 1, 1);
  }
  g.fillStyle = OUT; g.fillRect(cx, cy, 1, 1);
}

function tex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface Cannon {
  readonly group: THREE.Group;
  layout(b: RoomBounds): void;
  update(dt: number): void;
  setAvatar(a: Avatar | null): void;
  onEvent(cb: (e: CannonEvent) => void): () => void;
  /** Debug/tests: stuff the creature in now (true if it was loaded). */
  load(): boolean;
  readonly state: 'idle' | 'loaded' | 'cooldown';
  /** Where the mouth is (world), for tests and hints. */
  readonly muzzle: THREE.Vector3;
  dispose(): void;
}

export function createCannon(game: Game): Cannon {
  const group = new THREE.Group();
  group.name = 'room-cannon';
  const quad = new THREE.PlaneGeometry(1, 1);
  const barrelTex = tex(BW, BH, drawBarrel), cartTex = tex(CW, CH, drawCarriage);
  const mat = (t: THREE.Texture) => new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.5, toneMapped: false });
  const barrelMat = mat(barrelTex), cartMat = mat(cartTex);
  const P = CANNON.px;
  // the barrel pivots at its breech-ish trunnion: a child mesh offset so rotation is about the pivot
  const pivot = new THREE.Group();
  const barrel = new THREE.Mesh(quad, barrelMat);
  barrel.scale.set(BW * P, BH * P, 1);
  barrel.position.set((BW * P) / 2 - 6 * P, 0, 0);
  barrel.castShadow = true;
  barrel.frustumCulled = false;
  pivot.add(barrel);
  const cart = new THREE.Mesh(quad, cartMat);
  cart.scale.set(CW * P, CH * P, 1);
  cart.castShadow = true;
  cart.frustumCulled = false;
  group.add(pivot, cart);
  // a little fuse spark at the breech while it burns
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, toneMapped: false });
  const spark = new THREE.Mesh(quad, sparkMat);
  spark.scale.set(P * 3, P * 3, 1);
  spark.visible = false;
  spark.frustumCulled = false;
  group.add(spark);
  barrel.renderOrder = cart.renderOrder = spark.renderOrder = 2;
  // while it's inside: its face (its main colour, two googly eyes) peeks out of the mouth
  const PW = 14, PH = 12;
  const peekCanvas = document.createElement('canvas');
  peekCanvas.width = PW; peekCanvas.height = PH;
  const peekTex = new THREE.CanvasTexture(peekCanvas);
  peekTex.magFilter = THREE.NearestFilter; peekTex.minFilter = THREE.NearestFilter; peekTex.generateMipmaps = false;
  peekTex.colorSpace = THREE.SRGBColorSpace;
  const peekMat = new THREE.MeshBasicMaterial({ map: peekTex, transparent: true, alphaTest: 0.5, toneMapped: false });
  const peek = new THREE.Mesh(quad, peekMat);
  peek.scale.set(PW * P, PH * P, 1);
  peek.visible = false;
  peek.frustumCulled = false;
  peek.renderOrder = 1;
  group.add(peek);
  const drawPeek = (a: Avatar) => {
    const g = peekCanvas.getContext('2d')!;
    g.clearRect(0, 0, PW, PH);
    // the creature's most common colour
    const m = a.model, counts = new Map<number, number>();
    for (let i = 0; i < m.data.length; i++) { const v = m.data[i]; if (v) counts.set(v, (counts.get(v) ?? 0) + 1); }
    let best = 0, bestN = -1;
    for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
    const col = '#' + ((m.palette[best - 1] ?? 0x6cb4ee) >>> 0).toString(16).padStart(6, '0');
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
      const d = Math.hypot((x + 0.5 - PW / 2) / (PW / 2), (y + 0.5 - PH / 2) / (PH / 2));
      if (d > 1) continue;
      g.fillStyle = d > 0.82 ? OUT : col;
      g.fillRect(x, y, 1, 1);
    }
    for (const ex of [2, 8]) {
      g.fillStyle = OUT; g.fillRect(ex - 1, 2, 5, 5);
      g.fillStyle = '#ffffff'; g.fillRect(ex, 3, 3, 3);
      g.fillStyle = '#1a1220'; g.fillRect(ex + 1, 4, 2, 2);
    }
    peekTex.needsUpdate = true;
  };

  const listeners = new Set<(e: CannonEvent) => void>();
  const emit = (e: CannonEvent) => { for (const cb of listeners) { try { cb(e); } catch (err) { console.error('[room] cannon listener', err); } } };

  let avatar: Avatar | null = null;
  let bounds: RoomBounds | null = null;
  let angle = Math.PI / 4;
  const pivotPos = new THREE.Vector3();
  const muzzle = new THREE.Vector3();
  const dir = new THREE.Vector3(1, 1, 0).normalize();
  let state: 'idle' | 'loaded' | 'cooldown' = 'idle';
  let fuseT = 0, coolT = 0, recoil = 0, recoilV = 0, droppedT = -1, t = 0;
  let grabbed = false;
  const lastPos = new THREE.Vector3();
  let haveLast = false;

  // Only the player's own doing loads it (a punch, a swing, a throw or a drop just now), never a bounce back from a shot.
  let playerT = 99;
  const unsubHand = game.onHand((e) => {
    if (e.type === 'punch' || e.type === 'swing' || e.type === 'throw' || e.type === 'release' || e.type === 'grab') playerT = 0;
    if (e.type === 'grab') grabbed = true;
    else if (e.type === 'release' || e.type === 'throw') { if (grabbed) droppedT = 0; grabbed = false; }
  });

  /** Aim at the far wall about 60% up: the low solution at our muzzle speed, kept between 18° and 68°. */
  const aim = (b: RoomBounds) => {
    const v = CANNON.speed, g = 9.81;
    const dx = Math.max(0.5, b.right - 0.25 - (pivotPos.x + 0.4));
    const dy = b.floor + (b.ceiling - b.floor) * 0.6 - (pivotPos.y + 0.3);
    const disc = v ** 4 - g * (g * dx * dx + 2 * dy * v * v);
    let a = disc >= 0 ? Math.atan((v * v - Math.sqrt(disc)) / (g * dx)) : Math.PI / 4;
    a = Math.max((18 * Math.PI) / 180, Math.min((68 * Math.PI) / 180, a));
    return a;
  };

  const place = () => {
    pivot.position.copy(pivotPos);
    pivot.rotation.z = angle;
    dir.set(Math.cos(angle), Math.sin(angle), 0);
    barrel.position.x = (BW * P) / 2 - 6 * P - recoil;
    muzzle.copy(pivotPos).addScaledVector(dir, (BW - 6) * P - recoil);
    spark.position.set(pivotPos.x - dir.x * 7 * P, pivotPos.y - dir.y * 7 * P + 2 * P, 0.02);
    peek.position.set(muzzle.x + dir.x * 3 * P, muzzle.y + dir.y * 3 * P + 2 * P, -0.02);
  };

  const load = (): boolean => {
    if (!avatar?.stow || !avatar.launch || state !== 'idle' || !bounds) return false;
    state = 'loaded';
    fuseT = CANNON.fuse;
    avatar.stow({ x: muzzle.x - dir.x * 0.1, y: muzzle.y - dir.y * 0.1, z: 0 });
    try { drawPeek(avatar); peek.visible = true; } catch { /* cosmetic */ }
    try { game.burst('dust', muzzle.clone()); } catch { /* cosmetic */ }
    recoilV = -1.2; // a little gulp backwards
    emit({ type: 'cannon', phase: 'load', x: muzzle.x, y: muzzle.y });
    return true;
  };

  const fire = () => {
    if (!avatar?.launch) { state = 'idle'; return; }
    const out = muzzle.clone().addScaledVector(dir, 0.12);
    avatar.stow?.({ x: out.x, y: out.y, z: 0 }); // out at the mouth (launch shows it again)
    avatar.launch(dir.x * CANNON.speed, dir.y * CANNON.speed, -CANNON.spin);
    state = 'cooldown';
    coolT = CANNON.cooldown;
    recoil = 0.16; recoilV = 0;
    spark.visible = false;
    peek.visible = false;
    try {
      game.burst('impact', muzzle.clone());
      game.burst('dust', muzzle.clone());
      game.burst('stars', muzzle.clone());
      game.shake(0.85);
      game.hitStop(45);
    } catch { /* cosmetic */ }
    emit({ type: 'cannon', phase: 'fire', x: muzzle.x, y: muzzle.y, speed: CANNON.speed });
  };

  const cannon: Cannon = {
    group,
    get state() { return state; },
    get muzzle() { return muzzle; },
    layout(b) {
      bounds = b;
      const roomW = b.right - b.left;
      pivotPos.set(b.left + Math.max(0.32, Math.min(0.6, roomW * 0.1)), b.floor + 9 * P, -0.015);
      cart.position.set(pivotPos.x + 1 * P, b.floor + (CH * P) / 2, -0.012);
      angle = aim(b);
      place();
    },
    update(dt) {
      if (!bounds) return;
      t += dt;
      // recoil spring
      recoilV += (-recoil * 140 - recoilV * 14) * dt;
      recoil += recoilV * dt;
      if (Math.abs(recoil) < 1e-4 && Math.abs(recoilV) < 1e-3) { recoil = 0; recoilV = 0; }
      playerT += dt;
      if (droppedT >= 0) { droppedT += dt; if (droppedT > CANNON.dropWindow) droppedT = -1; }
      const a = avatar;
      if (state === 'loaded' && a && a.object3d.visible) {
        // taken out some other way (healed, "Fresh one"): no shot
        state = 'cooldown'; coolT = CANNON.cooldown; spark.visible = false; peek.visible = false;
      }
      if (state === 'loaded') {
        fuseT -= dt;
        // the barrel shudders harder as the fuse burns down
        spark.visible = Math.floor(t * 20) % 2 === 0;
        spark.scale.setScalar(P * (2 + 2 * Math.random()));
        if (fuseT <= 0) fire();
      } else {
        if (state === 'cooldown') { coolT -= dt; if (coolT <= 0) state = 'idle'; }
        // stuffed in: thrown / knocked into the mouth, or dropped there after a carry
        if (state === 'idle' && a && !grabbed) {
          const p = a.position;
          const d = Math.hypot(p.x - muzzle.x, p.y - muzzle.y);
          let speed = 0;
          if (haveLast && dt > 0) speed = Math.hypot(p.x - lastPos.x, p.y - lastPos.y) / dt;
          if (d < CANNON.loadRadius && ((speed > CANNON.loadSpeed && playerT < CANNON.playerWindow) || droppedT >= 0)) { droppedT = -1; load(); }
        }
      }
      if (a) { lastPos.copy(a.position); haveLast = true; } else haveLast = false;
      place();
      // the barrel shudders harder as the fuse burns down
      if (state === 'loaded') pivot.rotation.z = angle + Math.sin(t * 55) * 0.03 * (1.3 - Math.max(0, fuseT) / CANNON.fuse);
    },
    setAvatar(next) {
      if (avatar && avatar !== next && state === 'loaded') { try { avatar.stow?.(null); } catch { /* gone */ } state = 'idle'; spark.visible = false; peek.visible = false; }
      avatar = next;
      haveLast = false;
    },
    onEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    load,
    dispose() {
      unsubHand();
      if (state === 'loaded') { try { avatar?.stow?.(null); } catch { /* gone */ } }
      listeners.clear();
      quad.dispose();
      barrelTex.dispose(); cartTex.dispose();
      barrelMat.dispose(); cartMat.dispose(); sparkMat.dispose(); peekMat.dispose(); peekTex.dispose();
      group.removeFromParent();
    },
  };
  return cannon;
}
