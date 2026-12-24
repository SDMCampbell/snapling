/**
 * The 2D world (side-view room, orthographic camera fitted by the engine), owned by the UI: one Game + Room for the app's lifetime, and the current Avatar.
 * Every call into engine/room/avatar is guarded: failures become `status`/`avatarError`
 * the UI can render, never an uncaught exception or a white screen.
 * Heavy modules (three, Jolt, avatar) are imported lazily so the UI paints first.
 */
import type { PropEvent } from '../room/props';
import type { Avatar, AvatarStatus, Entity, FightPhase, Game, HandEvent, HitResult, Mood, ToolId, ToolInfo, VoxelModel } from '../core/contracts';
import { FALLBACK_TOOLS } from './tools';
import { applyComfort } from './comfort';
import { prefs } from './platform';
import { normalizeRoomId, type AttractionId, type RoomId } from '../room/rooms';
import type * as ThreeNS from 'three';

/** Tests/debug handle on a live attraction (see src/room/gadget.ts). */
export interface AttractionHandle {
  readonly id: AttractionId;
  readonly state: string;
  readonly busy: boolean;
  readonly mouth: { x: number; y: number; z: number };
  load(): boolean;
  cancel(): void;
}

export type WorldStatus = 'booting' | 'ready' | 'failed';
export type AvatarAction = 'jump' | 'wave' | 'spin' | 'sleep' | 'wake';

export interface World {
  readonly status: WorldStatus;
  readonly error: unknown;
  readonly game: Game | null;
  readonly avatar: Avatar | null;
  readonly avatarError: unknown;
  readonly model: VoxelModel | null;
  readonly mood: Mood;
  /** Creature damage 0..1 (0 when the avatar doesn't report damage). */
  readonly damage: number;
  /** Boots the engine and room. Resolves when ready or failed; never rejects. */
  start(): Promise<void>;
  /** Swap in a creature. Resolves true when a live avatar is in the room. Never rejects. */
  setCreature(model: VoxelModel): Promise<boolean>;
  act(action: AvatarAction): boolean;
  /** Screen position (CSS px, relative to the stage) of a point just above the creature's head. */
  headScreenPos(out: { x: number; y: number }): boolean;
  pause(): void;
  resume(): void;
  onChange(cb: () => void): () => void;
  onMood(cb: (m: Mood) => void): () => void;
  /** Every hit that lands on the current creature (forwarded across creature swaps). */
  onHit(cb: (r: HitResult) => void): () => void;
  /** The creature fighting back (wind-up, counter, lunge, cancel), forwarded across creature swaps. */
  onFight(cb: (p: FightPhase) => void): () => void;
  /** Hand gestures from the engine (grab, throw, swing, punch, whiff). */
  onHand(cb: (e: HandEvent) => void): () => void;
  /** The room's time of day follows the round: 1 = day, 2 = sunset, 3+ = night. Props restack. */
  setRound(round: number): void;
  /** The room's prop (the tin-can pyramid): clanks and knocked-can counts. */
  onProps(cb: (e: PropEvent) => void): () => void;
  readonly roomTime: 'day' | 'dusk' | 'night';
  /** Restore the creature to fresh. Returns false if the avatar can't heal. */
  heal(): boolean;
  /** The toolbox (engine list when available, else the UI's fallback list). */
  readonly tools: readonly ToolInfo[];
  /** Equipped tool. */
  readonly tool: ToolId;
  /** The equipped tool's remaining cooldown, 1 just used .. 0 ready. */
  readonly toolCooldown: number;
  /** Equip a tool. Returns false if the engine refused (unknown id / no engine). */
  setTool(id: ToolId): boolean;
  /** Tool changed (from setTool or an engine 'equip' event). */
  onTool(cb: (id: ToolId) => void): () => void;
  /** Lingering status effects 0..1 (zeros when the avatar doesn't report them). */
  readonly effects: Readonly<AvatarStatus>;
  /** Project a world point to screen CSS px. */
  screenPos(p: { x: number; y: number; z: number }, out: { x: number; y: number }): boolean;
  /** Screen position of the creature's body center. */
  bodyScreenPos(out: { x: number; y: number }): boolean;
  /** Screen position of the cannon's mouth (false if the room has no cannon). */
  cannonScreenPos(out: { x: number; y: number }): boolean;
  /** Screen position of where you drop it into the room's main attraction (false if it has none). */
  attractionScreenPos(out: { x: number; y: number }): boolean;
  /** The room being shown (remembered on this device). */
  readonly room: RoomId;
  /**
   * Switch rooms: the room is rebuilt around the creature (same creature, damage, tools, round).
   * Any gadget that has the creature lets it out first. Resolves false if the room couldn't be built.
   */
  setRoom(id: RoomId): Promise<boolean>;
  onRoom(cb: (id: RoomId) => void): () => void;
  /** The room's attractions (tests/debug). */
  attractions(): readonly AttractionHandle[];
}

const BOOT_TIMEOUT_MS = 30000;

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} took too long`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export function createWorld(stage: HTMLElement): World {
  let status: WorldStatus = 'booting';
  let error: unknown = null;
  let game: Game | null = null;
  let room: Entity | null = null;
  let setRoomPoster: ((m: VoxelModel | null) => void) | null = null;
  let setRoomAvatar: ((a: Avatar | null) => void) | null = null;
  let getCannon: (() => { muzzle: { x: number; y: number; z: number } } | null) | null = null;
  let getAttractions: (() => readonly AttractionHandle[]) | null = null;
  let roomMod: typeof import('../room') | null = null;
  let roomId: RoomId = normalizeRoomId(prefs.get('room'));
  const roomCbs = new Set<(id: RoomId) => void>();
  let roomImpact: ((strength: number, kind: string, x: number) => void) | null = null;
  let setRoomKos: ((n: number) => void) | null = null;
  let setRoomTime: ((t: 'day' | 'dusk' | 'night') => void) | null = null;
  let roomTime: 'day' | 'dusk' | 'night' = 'day';
  let kos = 0; // K.O.s of the current creature this session (stamped on the WANTED poster)
  let avatar: Avatar | null = null;
  let avatarError: unknown = null;
  let model: VoxelModel | null = null;
  let mood: Mood = 'idle';
  let THREE: typeof ThreeNS | null = null;
  let startPromise: Promise<void> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let paused = false;
  let unsubMood: (() => void) | null = null;
  let unsubHit: (() => void) | null = null;
  let unsubFight: (() => void) | null = null;
  const fightCbs = new Set<(p: FightPhase) => void>();
  const propCbs = new Set<(e: PropEvent) => void>();
  let restackProps: (() => void) | null = null;
  const emitFight = (p: FightPhase) => fightCbs.forEach((cb) => { try { cb(p); } catch (e) { console.error(e); } });
  let tmp: ThreeNS.Vector3 | null = null;

  let tool: ToolId = 'hand';
  const toolCbs = new Set<(id: ToolId) => void>();
  const setToolLocal = (id: ToolId) => {
    if (id === tool) return;
    tool = id;
    toolCbs.forEach((cb) => { try { cb(id); } catch (e) { console.error(e); } });
  };
  const ZERO: AvatarStatus = { wet: 0, charged: 0, flattened: 0, scorched: 0 };
  const changeCbs = new Set<() => void>();
  const moodCbs = new Set<(m: Mood) => void>();
  const emit = () => changeCbs.forEach((cb) => { try { cb(); } catch (e) { console.error(e); } });
  const hitCbs = new Set<(r: HitResult) => void>();
  const handCbs = new Set<(e: HandEvent) => void>();
  const emitHit = (r: HitResult) => {
    try { roomImpact?.(r.strength || 0, r.kind, r.point?.x ?? 0); } catch { /* cosmetic */ }
    if (r.ko) { kos++; try { setRoomKos?.(kos); } catch { /* cosmetic */ } }
    hitCbs.forEach((cb) => { try { cb(r); } catch (e) { console.error(e); } });
  };
  const emitHand = (e: HandEvent) => {
    if (e.type === 'equip' && e.tool) setToolLocal(e.tool);
    handCbs.forEach((cb) => { try { cb(e); } catch (er) { console.error(er); } });
  };
  const emitMood = (m: Mood) => {
    mood = m;
    moodCbs.forEach((cb) => { try { cb(m); } catch (e) { console.error(e); } });
  };

  async function boot(): Promise<void> {
    try {
      const [three, engine, rm] = await Promise.all([import('three'), import('../engine'), import('../room')]);
      roomMod = rm;
      THREE = three;
      tmp = new three.Vector3();
      game = await withTimeout(engine.createGame(stage), BOOT_TIMEOUT_MS, 'Starting the 3D engine');
      try {
        room = rm.createRoom(game, roomId);
        game.add(room);
        getAttractions = rm.getRoomAttractions;
        setRoomPoster = rm.setRoomPoster;
        setRoomAvatar = rm.setRoomAvatar;
        getCannon = rm.getRoomCannon;
        roomImpact = rm.roomImpact;
        setRoomKos = rm.setRoomKos;
        setRoomTime = rm.setRoomTime;
        restackProps = rm.restackRoomProps;
        rm.setRoomCreature(() => (avatar ? { x: avatar.position.x, y: avatar.position.y } : null));
        rm.onRoomProps((e) => propCbs.forEach((cb) => { try { cb(e); } catch (er) { console.error(er); } }));
        if (roomTime !== 'day') setRoomTime(roomTime);
      } catch (err) {
        // A missing room is survivable: the creature can still be shown.
        console.warn('[ui] room failed:', err);
      }
      if (paused) game.pause();
      applyComfort(game);
      // Re-apply a tool picked while the engine was still booting.
      if (tool !== 'hand' && typeof game.setTool === 'function') {
        try { game.setTool(tool); } catch (e) { console.warn('[ui] setTool:', e); }
      } else {
        try { if (typeof game.tool === 'string') setToolLocal(game.tool); } catch { /* older engine */ }
      }
      // Hand events arrive once the hand/input module lands; guard for older engines.
      if (typeof game.onHand === 'function') {
        try { game.onHand(emitHand); } catch (e) { console.warn('[ui] onHand:', e); }
      }
      status = 'ready';
    } catch (err) {
      console.warn('[ui] engine failed:', err);
      error = err;
      status = 'failed';
    }
    emit();
  }

  function removeAvatar() {
    if (!avatar) return;
    unsubMood?.();
    unsubMood = null;
    unsubHit?.();
    unsubHit = null;
    unsubFight?.();
    unsubFight = null;
    const old = avatar;
    avatar = null;
    try { setRoomAvatar?.(null); } catch { /* cosmetic */ }
    try { game?.remove(old); } catch (e) { console.warn('[ui] remove avatar:', e); }
    try { old.dispose(); } catch (e) { console.warn('[ui] dispose avatar:', e); }
  }

  async function doSetCreature(next: VoxelModel): Promise<boolean> {
    model = next;
    avatarError = null;
    await (startPromise ??= boot());
    if (!game || !THREE) { emit(); return false; }
    removeAvatar();
    try {
      const { createAvatar } = await import('../avatar');
      const a = createAvatar(game, next);
      game.add(a);
      avatar = a;
      // Drop in from a little height: lands with a squish (low enough not to count as a 'smash' hit).
      const h = next.size.y * next.voxelSize;
      try { a.placeAt(new THREE.Vector3(0, h * 0.5 + 0.18, 0)); } catch (e) { console.warn('[ui] placeAt:', e); }
      try { game.burst('sparkle', new THREE.Vector3(0, h * 0.6 + 0.3, 0)); } catch { /* cosmetic */ }
      try { unsubMood = a.onMoodChange(emitMood); } catch { unsubMood = null; }
      try { unsubFight = a.onFightBack?.(emitFight) ?? null; } catch { unsubFight = null; }
      if (typeof a.onHit === 'function') {
        try { unsubHit = a.onHit(emitHit); } catch (e) { console.warn('[ui] onHit:', e); unsubHit = null; }
      }
      kos = 0;
      try { setRoomPoster?.(next); } catch { /* cosmetic */ }
      try { setRoomAvatar?.(a); } catch (e) { console.warn('[ui] room avatar:', e); }
      emitMood(safeMood(a));
      emit();
      return true;
    } catch (err) {
      console.warn('[ui] avatar failed:', err);
      removeAvatar();
      avatarError = err;
      emit();
      return false;
    }
  }

  return {
    get status() { return status; },
    get error() { return error; },
    get game() { return game; },
    get avatar() { return avatar; },
    get avatarError() { return avatarError; },
    get model() { return model; },
    get mood() { return mood; },
    get tools() {
      try {
        const t = game?.tools;
        return Array.isArray(t) && t.length ? t : FALLBACK_TOOLS;
      } catch { return FALLBACK_TOOLS; }
    },
    get tool() { return tool; },
    get toolCooldown() {
      try { const c = Number(game?.toolCooldown ?? 0); return Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0; } catch { return 0; }
    },
    setTool(id) {
      if (game && typeof game.setTool === 'function') {
        try { game.setTool(id); } catch (e) { console.warn('[ui] setTool failed:', e); return false; }
        try { if (typeof game.tool === 'string') { setToolLocal(game.tool); return game.tool === id; } } catch { /* ignore */ }
      }
      setToolLocal(id);
      return true;
    },
    onTool(cb) { toolCbs.add(cb); return () => toolCbs.delete(cb); },
    get effects() {
      try {
        const st = avatar?.status;
        if (!st) return ZERO;
        return st;
      } catch { return ZERO; }
    },
    get damage() {
      try {
        const d = avatar?.damage;
        return typeof d === 'number' && Number.isFinite(d) ? Math.max(0, Math.min(1, d)) : 0;
      } catch { return 0; }
    },
    start() { return (startPromise ??= boot()); },
    setCreature(next) {
      const p = queue.then(() => doSetCreature(next));
      queue = p.catch(() => {});
      return p.catch((e) => { console.error(e); return false; });
    },
    act(action) {
      if (!avatar) return false;
      try { avatar.act(action); return true; } catch (e) { console.warn('[ui] act failed:', e); return false; }
    },
    headScreenPos(out) {
      if (!game || !avatar || !tmp || !model) return false;
      try {
        const h = model.size.y * model.voxelSize;
        tmp.copy(avatar.position);
        tmp.y += h * 0.55 + 0.08;
        tmp.project(game.camera);
        if (tmp.z > 1 || !Number.isFinite(tmp.x)) return false;
        const r = game.canvas.getBoundingClientRect();
        out.x = (tmp.x * 0.5 + 0.5) * r.width + r.left;
        out.y = (-tmp.y * 0.5 + 0.5) * r.height + r.top;
        return true;
      } catch { return false; }
    },
    pause() {
      paused = true;
      try { game?.pause(); } catch { /* ignore */ }
    },
    resume() {
      paused = false;
      try { game?.resume(); } catch { /* ignore */ }
    },
    onChange(cb) { changeCbs.add(cb); return () => changeCbs.delete(cb); },
    onMood(cb) { moodCbs.add(cb); return () => moodCbs.delete(cb); },
    onHit(cb) { hitCbs.add(cb); return () => hitCbs.delete(cb); },
    onFight(cb) { fightCbs.add(cb); return () => fightCbs.delete(cb); },
    onProps(cb) { propCbs.add(cb); return () => propCbs.delete(cb); },
    setRound(round) {
      if (round > 1) { try { restackProps?.(); } catch { /* cosmetic */ } }
      const t = round >= 3 ? 'night' : round === 2 ? 'dusk' : 'day';
      if (t === roomTime) return;
      roomTime = t;
      try { setRoomTime?.(t); } catch { /* cosmetic */ }
    },
    get roomTime() { return roomTime; },
    onHand(cb) { handCbs.add(cb); return () => handCbs.delete(cb); },
    heal() {
      if (!avatar || typeof avatar.heal !== 'function') return false;
      try { avatar.heal(); return true; } catch (e) { console.warn('[ui] heal failed:', e); return false; }
    },
    screenPos(p, out) {
      if (!game || !tmp) return false;
      try {
        tmp.set(p.x, p.y, p.z).project(game.camera);
        if (tmp.z > 1 || !Number.isFinite(tmp.x)) return false;
        const r = game.canvas.getBoundingClientRect();
        out.x = (tmp.x * 0.5 + 0.5) * r.width + r.left;
        out.y = (-tmp.y * 0.5 + 0.5) * r.height + r.top;
        return true;
      } catch { return false; }
    },
    bodyScreenPos(out) {
      if (!avatar) return false;
      try { return this.screenPos(avatar.position, out); } catch { return false; }
    },
    cannonScreenPos(out) {
      try { const c = getCannon?.(); return !!c && this.screenPos(c.muzzle, out); } catch { return false; }
    },
    attractionScreenPos(out) {
      try { const g = getAttractions?.()[0]; return !!g && this.screenPos(g.mouth, out); } catch { return false; }
    },
    get room() { return roomId; },
    onRoom(cb) { roomCbs.add(cb); return () => roomCbs.delete(cb); },
    attractions() { try { return getAttractions?.() ?? []; } catch { return []; } },
    setRoom(next) {
      const id = normalizeRoomId(next);
      const p = queue.then(async () => {
        if (id === roomId && room) return true;
        roomId = id;
        prefs.set('room', id);
        if (!game || !roomMod) { roomCbs.forEach((cb) => { try { cb(id); } catch (e) { console.error(e); } }); return status !== 'failed'; }
        let ok = true;
        try {
          // let the creature out of any gadget first (the old room's gadgets stand down)
          roomMod.cancelRoomAttractions();
          if (room) { game.remove(room); room.dispose(); room = null; }
          room = roomMod.createRoom(game, id);
          game.add(room);
          if (roomTime !== 'day') roomMod.setRoomTime(roomTime);
          // the creature is still where it was; nudge it back onto the floor in the middle if it was parked
          if (avatar && THREE) {
            try { if (avatar.stowed) avatar.stow?.(null); } catch { /* cosmetic */ }
            try { game.burst('sparkle', avatar.position.clone()); } catch { /* cosmetic */ }
          }
        } catch (err) {
          console.warn('[ui] room switch failed:', err);
          ok = false;
        }
        roomCbs.forEach((cb) => { try { cb(id); } catch (e) { console.error(e); } });
        emit();
        return ok;
      });
      queue = p.catch(() => {});
      return p.catch((e) => { console.error(e); return false; });
    },
  };
}

function safeMood(a: Avatar): Mood {
  try { return a.mood ?? 'idle'; } catch { return 'idle'; }
}
