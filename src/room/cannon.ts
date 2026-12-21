import * as THREE from 'three';
import type { Avatar, Game } from '../core/contracts';
import type { RoomBounds } from '../engine/bounds';
import { BARREL, CARRIAGE, PEEK, drawBarrel, drawCarriage, drawPeekFace, mainColor } from './art';
import { pixelTexture, type Attraction, type CannonEvent } from './gadget';

export type { CannonEvent } from './gadget';

/**
 * A circus cannon by the left-hand wall. Drop the creature at its mouth (or fling it in from a grab)
 * and it gets stuffed in (punches never load it, so a tapper keeps their target): the barrel shakes while the fuse burns, then BOOM, the creature
 * is fired across the room into the far wall and the tin cans. The cannon aims itself for the room
 * it is in (flat and fast in a wide room, steep in a tall phone room).
 *
 * Pure decoration for the physics (no collider): the creature passes in front of it. It drives the
 * avatar through the optional Avatar.stow / Avatar.launch.
 */

export const CANNON = {
  /** World meters per art pixel (the creature's pixel scale). */
  px: 0.02,
  /** The creature's centre within this of the muzzle loads it (m). */
  loadRadius: 0.42,
  /** After a player drops / throws it, this long (s) to reach the mouth and still count (punches never load it). */
  dropWindow: 0.9,
  /** Fuse time (s) from loading to the shot. */
  fuse: 1.1,
  /** Muzzle speed (m/s). */
  speed: 13.5,
  /** Spin on the way out (rad/s). */
  spin: 9,
  /** No reload for this long after a shot (s). */
  cooldown: 1.6,
};

const BW = BARREL.w, BH = BARREL.h; // barrel art
const CW = CARRIAGE.w, CH = CARRIAGE.h; // carriage art
const tex = pixelTexture;

export interface Cannon extends Attraction {
  readonly state: 'idle' | 'loaded' | 'cooldown';
  /** Where the mouth is (world), for tests and hints (same as `mouth`). */
  readonly muzzle: THREE.Vector3;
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
  const PW = PEEK.w, PH = PEEK.h;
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
    drawPeekFace(peekCanvas.getContext('2d')!, mainColor(a.model));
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

  // Only a carry loads it: the creature dropped at the mouth, or flung into it, just after a grab.
  const unsubHand = game.onHand((e) => {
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

  const standDown = () => { state = 'cooldown'; coolT = CANNON.cooldown; spark.visible = false; peek.visible = false; };

  const cannon: Cannon = {
    id: 'cannon',
    group,
    get state() { return state; },
    get busy() { return state === 'loaded'; },
    get muzzle() { return muzzle; },
    get mouth() { return muzzle; },
    cancel() {
      if (state !== 'loaded') return;
      try { avatar?.stow?.(null); } catch { /* gone */ }
      standDown();
    },
    setTint(tint) { barrelMat.color.setHex(tint); cartMat.color.setHex(tint); },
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
      if (droppedT >= 0) { droppedT += dt; if (droppedT > CANNON.dropWindow) droppedT = -1; }
      const a = avatar;
      if (state === 'loaded' && a && (a.stowed === false || (a.stowed === undefined && a.object3d.visible))) {
        // taken out some other way (healed, "Fresh one"): no shot
        standDown();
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
          // v22: only a carry loads it (dropped there, or flung in from a grab); punches and bounces never do
          if (d < CANNON.loadRadius && droppedT >= 0) { droppedT = -1; load(); }
        }
      }
      place();
      // the barrel shudders harder as the fuse burns down
      if (state === 'loaded') pivot.rotation.z = angle + Math.sin(t * 55) * 0.03 * (1.3 - Math.max(0, fuseT) / CANNON.fuse);
    },
    setAvatar(next) {
      if (avatar && avatar !== next && state === 'loaded') { try { avatar.stow?.(null); } catch { /* gone */ } state = 'idle'; spark.visible = false; peek.visible = false; }
      avatar = next;
    },
    onEvent(cb) { listeners.add(cb as (e: CannonEvent) => void); return () => listeners.delete(cb as (e: CannonEvent) => void); },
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
