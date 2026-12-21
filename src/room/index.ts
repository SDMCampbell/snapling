import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import { LAYER_NON_MOVING, type CreateRoom, type Entity } from '../core/contracts';
import {
  getRoomBounds, getStageFrame, getStageView, onRoomBoundsChange, type RoomBounds,
} from '../engine/bounds';
import { blendRoomPalette, createRoomMaterial, type RoomPalette, type RoomTime } from './material';
import { createDecor, type Decor } from './decor';
import { createCanStack, type CanStack, type PropEvent } from './props';
import { createCannon, type Cannon } from './cannon';
import { createMicrowave, createPress, createToaster, createWasher } from './attractions';
import type { Attraction } from './gadget';
import { ROOMS, roomDef, type AttractionId, type RoomId } from './rooms';
import type { Avatar, Game, VoxelModel } from '../core/contracts';

export { ROOMS, normalizeRoomId, roomDef, type RoomId, type RoomDef, type AttractionId } from './rooms';
export type { Attraction, AttractionEvent, GadgetEvent } from './gadget';

/** The live room's decor and the creature to show on its WANTED poster (set by the UI). */
let liveDecor: Decor | null = null;
let posterModel: VoxelModel | null = null;
/** A hit landed (UI forwards every HitResult): the wall decor rattles; wall smashes shake dust loose. */
export function roomImpact(strength: number, kind: string, x: number): void {
  if (kind === 'zap' || kind === 'splash' || kind === 'tickle') return;
  try { liveDecor?.impact(strength, x, kind === 'smash'); } catch (e) { console.warn('[room] impact:', e); }
}
let posterKos = 0;
/** Number of K.O.s this session for the poster's creature (stamps the WANTED poster). */
export function setRoomKos(n: number): void {
  posterKos = n;
  try { liveDecor?.setKos(n); } catch (e) { console.warn('[room] kos:', e); }
}
/** Time of day for the live room (rounds: day -> dusk -> night); the room tweens to it. */
let roomTime: RoomTime = 'day';
let liveSetTime: ((t: RoomTime) => void) | null = null;
export function setRoomTime(t: RoomTime): void {
  if (!ROOMS[0].palettes[t]) return;
  roomTime = t;
  try { liveSetTime?.(t); } catch (e) { console.warn('[room] time:', e); }
}
export function getRoomTime(): RoomTime { return roomTime; }
/** Decor tint per time (multiplies the window + poster so they sit in the room's light). */
const DECOR_TINT: Record<RoomTime, number> = { day: 0xffffff, dusk: 0xfff0e6, night: 0xc9c4ec };
/** Gadgets stand in front of the wall: a lighter tint than the decor so they keep reading at night. */
const GADGET_TINT: Record<RoomTime, number> = { day: 0xffffff, dusk: 0xfff3ea, night: 0xdcd8f6 };
const LIGHT: Record<RoomTime, { hemi: number; key: number; shadow: number }> = {
  day: { hemi: 0xfff6f0, key: 0xfff3e8, shadow: 0x6e3448 },
  dusk: { hemi: 0xffe7d8, key: 0xffd9b8, shadow: 0x7a3a3e },
  night: { hemi: 0xd8d6ff, key: 0xc8c4ff, shadow: 0x1e1840 },
};

/** The room's prop (a tin-can pyramid): its events (clanks, knocked cans) for the HUD and sound. */
export type { PropEvent };
let liveCans: CanStack | null = null;
const propListeners = new Set<(e: PropEvent) => void>();
export function onRoomProps(cb: (e: PropEvent) => void): () => void {
  propListeners.add(cb);
  return () => propListeners.delete(cb);
}
let creaturePos: (() => { x: number; y: number } | null) | null = null;
/** Where the creature is, so props never restack on top of it. */
export function setRoomCreature(get: (() => { x: number; y: number } | null) | null): void {
  creaturePos = get;
  liveCans?.setCreature(get);
}
let liveAttractions: Attraction[] = [];
let liveRoomId: RoomId = 'playroom';
let roomAvatar: Avatar | null = null;
/** The creature the room's gadgets (the cannon, the washer...) can take. */
export function setRoomAvatar(a: Avatar | null): void {
  roomAvatar = a;
  for (const g of liveAttractions) { try { g.setAvatar(a); } catch (e) { console.warn('[room] attraction avatar:', e); } }
}
/** Tests/debug: the live cannon (null in rooms without one). */
export function getRoomCannon(): Cannon | null { return (liveAttractions.find((g) => g.id === 'cannon') as Cannon | undefined) ?? null; }
/** The live room's attractions (the first is the one the coach points at). */
export function getRoomAttractions(): readonly Attraction[] { return liveAttractions; }
/** One attraction by id, or the room's main one. */
export function getRoomAttraction(id?: AttractionId): Attraction | null {
  return (id ? liveAttractions.find((g) => g.id === id) : liveAttractions[0]) ?? null;
}
/** Which room is built right now. */
export function getRoomId(): RoomId { return liveRoomId; }
/** Stand every attraction down (the creature comes out where it is, no payoff). */
export function cancelRoomAttractions(): void {
  for (const g of liveAttractions) { try { g.cancel(); } catch (e) { console.warn('[room] cancel:', e); } }
}

const ATTRACTION_FACTORIES: Record<AttractionId, (game: Game) => Attraction> = {
  cannon: createCannon, washer: createWasher, toaster: createToaster, microwave: createMicrowave, press: createPress,
};
/** Put the props back (a new round). */
export function restackRoomProps(): void {
  try { liveCans?.restack(); } catch (e) { console.warn('[room] restack:', e); }
}

export function setRoomPoster(model: VoxelModel | null): void {
  posterKos = 0;
  posterModel = model;
  try { liveDecor?.setPoster(model); } catch (e) { console.warn('[room] poster:', e); }
}

const COLLIDER_THICKNESS = 1; // thick so nothing tunnels through
const COLLIDER_DEPTH = 2; // half-extent on Z: covers the z = 0 plane generously
const FRICTION = 0.85;
const RESTITUTION = 0.15;
/** The backdrop sits this far behind the z = 0 play plane; drop shadows fall onto it. */
const BACKDROP_Z = -0.6;
const CORNER_RADIUS = 0.34;

/**
 * The 2D room: a side-view pastel stage fitted to the screen.
 * Visual: one unlit full-screen quad with a procedural backdrop (dotted wall, wainscot,
 * tiled floor band, stage frame), plus a shadow-catcher quad so anything at z = 0 that
 * casts shadows gets a soft drop shadow on the wall / floor band.
 * Physics: static Jolt boxes on the floor line, side walls and ceiling, rebuilt whenever
 * the room bounds change (resize / rotation).
 */
export const createRoom: CreateRoom = (game, roomId) => {
  const { scene } = game;
  const def = roomDef(roomId);
  const PALETTES = def.palettes;
  liveRoomId = def.id;
  const { Jolt, bodyInterface } = game.physics;

  const group = new THREE.Group();
  group.name = 'room';

  // --- Backdrop -----------------------------------------------------------------------
  const quad = new THREE.PlaneGeometry(1, 1);
  const backMat = createRoomMaterial(def.style);
  const back = new THREE.Mesh(quad, backMat);
  back.name = 'room-backdrop';
  back.frustumCulled = false;
  back.renderOrder = -10;
  group.add(back);

  const decor = createDecor({ items: def.decor, curtains: def.curtains });
  group.add(decor.group);
  liveDecor = decor;
  if (posterModel) decor.setPoster(posterModel);
  if (posterKos) decor.setKos(posterKos);

  let cans: CanStack | null = null;
  if (def.props.includes('cans')) try {
    cans = createCanStack(game);
    group.add(cans.group);
    cans.setCreature(creaturePos);
    cans.onEvent((e) => { for (const cb of propListeners) { try { cb(e); } catch (err) { console.error('[room] prop listener', err); } } });
    liveCans = cans;
  } catch (e) { console.warn('[room] props failed (the room works without them):', e); cans = null; }
  const attractions: Attraction[] = [];
  for (const id of def.attractions) {
    try {
      const g = ATTRACTION_FACTORIES[id](game);
      group.add(g.group);
      g.setAvatar(roomAvatar);
      g.onEvent((e) => { for (const cb of propListeners) { try { cb(e); } catch (err) { console.error('[room] prop listener', err); } } });
      attractions.push(g);
    } catch (e) { console.warn(`[room] ${id} failed (the room works without it):`, e); }
  }
  liveAttractions = attractions;

  const shadowMat = new THREE.ShadowMaterial({ color: 0x6e3448, opacity: 0.16, depthWrite: false });
  const catcher = new THREE.Mesh(quad, shadowMat);
  catcher.name = 'room-shadow-catcher';
  catcher.receiveShadow = true;
  catcher.frustumCulled = false;
  catcher.renderOrder = -9;
  group.add(catcher);

  // --- Lighting (for lit materials + drop shadows) -------------------------------------
  const hemi = new THREE.HemisphereLight(0xfff6f0, 0xf3d2c4, 1.6);
  group.add(hemi);

  // From the upper-front-left: shadows fall down-right onto the backdrop.
  const LIGHT_DIR = new THREE.Vector3(-0.24, 0.3, 1).normalize();
  const key = new THREE.DirectionalLight(0xfff3e8, 1.5);
  key.castShadow = true;
  const sh = key.shadow;
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 600;
  sh.mapSize.set(isSmall ? 1024 : 2048, isSmall ? 1024 : 2048);
  sh.radius = 5;
  sh.bias = -0.0005;
  sh.normalBias = 0.01;
  group.add(key, key.target);

  // --- Colliders ----------------------------------------------------------------------
  let bodies: JoltNS.BodyID[] = [];

  const addBox = (hx: number, hy: number, x: number, y: number) => {
    const half = new Jolt.Vec3(hx, hy, COLLIDER_DEPTH);
    const shape = new Jolt.BoxShape(half, 0.05);
    const pos = new Jolt.RVec3(x, y, 0);
    const rot = new Jolt.Quat(0, 0, 0, 1);
    const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Static, LAYER_NON_MOVING);
    bcs.mFriction = FRICTION;
    bcs.mRestitution = RESTITUTION;
    const body = bodyInterface.CreateBody(bcs);
    // BodyID by value is a shared temporary: copy it.
    const id = new Jolt.BodyID(body.GetID().GetIndexAndSequenceNumber());
    bodyInterface.AddBody(id, Jolt.EActivation_DontActivate);
    bodies.push(id);
    Jolt.destroy(bcs);
    Jolt.destroy(half);
    Jolt.destroy(pos);
    Jolt.destroy(rot);
  };

  const clearColliders = () => {
    for (const id of bodies) {
      if (bodyInterface.IsAdded(id)) bodyInterface.RemoveBody(id);
      bodyInterface.DestroyBody(id);
      Jolt.destroy(id);
    }
    bodies = [];
  };

  const build = (b: RoomBounds) => {
    clearColliders();
    const T = COLLIDER_THICKNESS;
    const cx = (b.left + b.right) / 2;
    const hw = b.width / 2 + T * 2;
    const hh = b.height / 2 + T * 2;
    addBox(hw, T / 2, cx, b.floor - T / 2); // floor
    addBox(hw, T / 2, cx, b.ceiling + T / 2); // ceiling
    addBox(T / 2, hh, b.left - T / 2, b.floor + b.height / 2); // left wall
    addBox(T / 2, hh, b.right + T / 2, b.floor + b.height / 2); // right wall

    // visuals
    const v = getStageView();
    const f = getStageFrame();
    const vw = v.right - v.left, vh = v.top - v.bottom;
    const mx = (v.left + v.right) / 2, my = (v.bottom + v.top) / 2;
    // oversize a little so camera shake never shows an edge
    back.scale.set(vw + 1, vh + 1, 1);
    back.position.set(mx, my, BACKDROP_Z);
    // drop shadows only on the wall (above the floor line); the floor band stays clean
    const top = v.top + 0.5;
    catcher.scale.set(vw + 1, top - b.floor, 1);
    catcher.position.set(mx, (top + b.floor) / 2, BACKDROP_Z + 0.01);
    const u = backMat.uniforms;
    u.uBounds.value.set(b.left, b.right, b.floor, b.ceiling);
    u.uFrame.value.set(f.wall, f.floorBand, f.ceilingBand, CORNER_RADIUS);
    u.uPxPerM.value = b.pxPerMeter;
    // same wainscot height as the backdrop shader
    decor.layout(b, b.floor + Math.min(0.7, Math.max(0.42, (b.ceiling - b.floor) * 0.2)), BACKDROP_Z + 0.005);
    cans?.layout(b);
    for (const g of attractions) g.layout(b);

    key.target.position.set(mx, my, 0);
    key.position.copy(key.target.position).addScaledVector(LIGHT_DIR, 10);
    const sc = sh.camera;
    sc.left = -(vw / 2 + 1);
    sc.right = vw / 2 + 1;
    sc.top = vh / 2 + 1;
    sc.bottom = -(vh / 2 + 1);
    sc.near = 1;
    sc.far = 20;
    sc.updateProjectionMatrix();
    hemi.position.set(mx, b.ceiling, 2);
  };

  build(getRoomBounds());
  const unsub = onRoomBoundsChange(build);

  const prevBg = scene.background;
  scene.background = new THREE.Color(PALETTES.day.frame);
  const bg = scene.background;

  // --- Time of day: blend palettes over ~1.2 s (instant when the room is first built) --------
  let from: RoomPalette = PALETTES[roomTime], to: RoomPalette = from, k = 1;
  const applyTime = (t: number) => {
    blendRoomPalette(backMat, from, to, t);
    bg.setHex(from.frame).lerp(new THREE.Color(to.frame), t);
  };
  const setTime = (t: RoomTime) => {
    // start from where the blend is now
    const cur = {} as RoomPalette;
    const ca = new THREE.Color(), cb = new THREE.Color();
    for (const key of Object.keys(from) as (keyof RoomPalette)[]) { ca.setHex(from[key]); cb.setHex(to[key]); cur[key] = ca.lerp(cb, k).getHex(); }
    from = cur; to = PALETTES[t]; k = 0;
    decor.setTime(t, DECOR_TINT[t]);
    for (const g of attractions) g.setTint?.(GADGET_TINT[t]);
    hemi.color.setHex(LIGHT[t].hemi); key.color.setHex(LIGHT[t].key); shadowMat.color.setHex(LIGHT[t].shadow);
  };
  liveSetTime = setTime;
  applyTime(1);
  if (roomTime !== 'day') { for (const g of attractions) g.setTint?.(GADGET_TINT[roomTime]); decor.setTime(roomTime, DECOR_TINT[roomTime]); hemi.color.setHex(LIGHT[roomTime].hemi); key.color.setHex(LIGHT[roomTime].key); shadowMat.color.setHex(LIGHT[roomTime].shadow); }

  let disposed = false;
  const room: Entity = {
    object3d: group,
    update(dt) {
      decor.update(dt);
      cans?.update(dt);
      for (const g of attractions) g.update(dt);
      if (k < 1) { k = Math.min(1, k + dt / 1.2); const e = k * k * (3 - 2 * k); applyTime(e); if (k >= 1) applyTime(1); }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsub();
      clearColliders();
      quad.dispose();
      backMat.dispose();
      decor.dispose();
      if (liveDecor === decor) liveDecor = null;
      cans?.dispose();
      if (liveCans === cans) liveCans = null;
      // switching rooms mid-run: every gadget lets the creature out (no payoff) before it goes
      for (const g of attractions) { try { g.dispose(); } catch (e) { console.warn('[room] attraction dispose:', e); } }
      if (liveAttractions === attractions) liveAttractions = [];
      if (liveSetTime === setTime) liveSetTime = null;
      shadowMat.dispose();
      key.shadow.map?.dispose();
      key.dispose();
      hemi.dispose();
      if (scene.background === bg) {
        scene.background = prevBg;
      }
      group.removeFromParent();
    },
  };

  game.add(room);
  return room;
};
