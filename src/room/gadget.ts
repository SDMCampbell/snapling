import * as THREE from 'three';
import type { Avatar, Game, GadgetTreatment, HitResult, ImpactFrameOptions } from '../core/contracts';
import type { RoomBounds } from '../engine/bounds';
import type { AttractionId } from './rooms';
import { PEEK, drawPeekFace, mainColor, makeCanvas, type G } from './art';
import { CarryWatch, Sequence, inZone, type PhaseSpec, type Zone } from './sequence';

/**
 * Room attractions: gadgets in the room that do something to the creature when you carry it in
 * (the cannon, the washing machine, the toaster, the microwave, the hydraulic press).
 *
 * Rules every attraction keeps (the cannon set them):
 *   - Only a carry loads it: the creature dropped there or flung in just after a grab (CarryWatch).
 *     Taps and punches never do, so a tapper keeps their target.
 *   - While it has the creature it parks it with Avatar.stow (hidden inside, or in plain sight on the
 *     press bed). If the creature is taken out some other way (Fresh / heal, a grab off the press bed,
 *     a new creature, a room switch), Avatar.stowed goes false or the avatar changes, and the gadget
 *     stands down at once without its payoff: no shot from an empty gadget, no creature stuck inside.
 *   - Pure decoration for the physics (no colliders): the creature passes in front of it.
 */

/** World meters per art pixel (the creature's pixel scale). */
export const GADGET_PX = 0.02;

export type CannonEvent =
  | { type: 'cannon'; phase: 'load'; x: number; y: number }
  | { type: 'cannon'; phase: 'fire'; x: number; y: number; speed: number };

/**
 * A gadget's run: 'load' (it took the creature), 'start' (the machine starts: spin, heat, hum, press;
 * `dur` = how long, for the sound), 'payoff' (the big moment; `word` is its sound word and `framed`
 * says whether an impact frame already lettered it), 'done', or 'cancel' (stood down early).
 */
export type GadgetPhase = 'load' | 'start' | 'payoff' | 'done' | 'cancel';
export interface GadgetEvent {
  type: 'gadget';
  gadget: AttractionId;
  phase: GadgetPhase;
  x: number;
  y: number;
  word?: string;
  framed?: boolean;
  dur?: number;
}
export type AttractionEvent = CannonEvent | GadgetEvent;

export interface Attraction {
  readonly id: AttractionId;
  readonly group: THREE.Group;
  layout(b: RoomBounds): void;
  update(dt: number): void;
  setAvatar(a: Avatar | null): void;
  onEvent(cb: (e: AttractionEvent) => void): () => void;
  /** Debug/tests: take the creature now, as if it had been carried in (true if it was loaded). */
  load(): boolean;
  /** 'idle', 'cooldown', or the name of the running phase. */
  readonly state: string;
  /** True from loading until the payoff is over (not during the cooldown). */
  readonly busy: boolean;
  /** Where you drop it (world): the coach's target, and tests carry it here. */
  readonly mouth: THREE.Vector3;
  /** Stand down now: let the creature out where it is, no payoff. */
  cancel(): void;
  /** Time-of-day tint (multiplies the sprites). */
  setTint?(tint: number): void;
  dispose(): void;
}

// ------------------------------------------------------------------------------------------
// Sprites
// ------------------------------------------------------------------------------------------

export function pixelTexture(w: number, h: number, draw: (g: G) => void): THREE.CanvasTexture {
  const [c, g] = makeCanvas(w, h);
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const QUAD = new THREE.PlaneGeometry(1, 1);

export interface Sprite {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.MeshBasicMaterial;
  readonly tex: THREE.CanvasTexture;
  /** Redraw the canvas (live sprites: drum, microwave window, display). */
  redraw(draw: (g: G) => void): void;
  dispose(): void;
}

/** A pixel-art quad (w x h art pixels) at `px` meters per pixel. Soft: alpha-blended instead of cut out. */
export function sprite(w: number, h: number, draw: (g: G) => void, opts: { px?: number; order?: number; shadow?: boolean; soft?: boolean } = {}): Sprite {
  const [c, g] = makeCanvas(w, h);
  draw(g);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, ...(opts.soft ? { depthWrite: false } : { alphaTest: 0.5 }) });
  const mesh = new THREE.Mesh(QUAD, mat);
  const px = opts.px ?? GADGET_PX;
  mesh.scale.set(w * px, h * px, 1);
  mesh.castShadow = opts.shadow ?? true;
  mesh.frustumCulled = false;
  mesh.renderOrder = opts.order ?? 2;
  return {
    mesh, mat, tex,
    redraw(fn) { fn(g); tex.needsUpdate = true; },
    dispose() { tex.dispose(); mat.dispose(); mesh.removeFromParent(); },
  };
}

// ------------------------------------------------------------------------------------------
// The shared machinery
// ------------------------------------------------------------------------------------------

export interface GadgetHost<N extends string> {
  readonly game: Game;
  readonly avatar: Avatar | null;
  readonly bounds: RoomBounds | null;
  readonly seq: Sequence<N>;
  /** Seconds since the gadget was made (for wobbles). */
  readonly t: number;
  emit(phase: GadgetPhase, extra?: Partial<GadgetEvent>): void;
  /** The creature's face (PEEK size), drawn once per creature; `dizzy` draws spiral eyes. */
  face(dizzy?: boolean): HTMLCanvasElement | null;
  /** Park the creature's centre here (hidden unless visible). */
  park(x: number, y: number, visible?: boolean): void;
  /** Let it out (the gadget is done with it). */
  release(): void;
  /** An impact frame of the gadget's payoff (calm mode is the engine's business); true if it played. */
  frame(opts: Omit<ImpactFrameOptions, 'subjects'>, subjects?: THREE.Object3D[]): boolean;
  treat(fx: GadgetTreatment): HitResult | null;
  burst(kind: Parameters<Game['burst']>[0], x: number, y: number): void;
}

export interface GadgetSpec<N extends string> {
  id: AttractionId;
  group: THREE.Group;
  /** The run after loading. Include a final 'cooldown' phase (the gadget is idle again after it). */
  phases: PhaseSpec<N>[];
  /** Phases during which the creature is parked in or on the gadget (a cancel lets it out). */
  holds: readonly N[];
  /** Where carrying it in loads it (world), or null before layout. */
  zone(): Zone | null;
  readonly mouth: THREE.Vector3;
  layout(b: RoomBounds): void;
  /** It took the creature: park it (host.park). */
  onLoad(h: GadgetHost<N>, a: Avatar): void;
  /** A phase starts (the first one right after onLoad). */
  onPhase(h: GadgetHost<N>, phase: N): void;
  /** Every frame (animate by h.seq.phase / h.seq.k). */
  animate(h: GadgetHost<N>, dt: number): void;
  /** Stood down early: put the visuals back. */
  onCancel(h: GadgetHost<N>): void;
  setTint?(tint: number): void;
  dispose(): void;
}

export function createGadget<N extends string>(game: Game, spec: GadgetSpec<N>): Attraction {
  const listeners = new Set<(e: AttractionEvent) => void>();
  const carry = new CarryWatch(0.9);
  const seq = new Sequence<N>(spec.phases);
  let avatar: Avatar | null = null;
  let bounds: RoomBounds | null = null;
  let t = 0;
  let faceFor: Avatar | null = null;
  const [faceC, faceG] = makeCanvas(PEEK.w, PEEK.h);
  const [dizzyC, dizzyG] = makeCanvas(PEEK.w, PEEK.h);
  const tmp = new THREE.Vector3();

  const emit = (phase: GadgetPhase, extra: Partial<GadgetEvent> = {}) => {
    const e: GadgetEvent = { type: 'gadget', gadget: spec.id, phase, x: spec.mouth.x, y: spec.mouth.y, ...extra };
    for (const cb of listeners) { try { cb(e); } catch (err) { console.error('[room] gadget listener', err); } }
  };
  const holding = () => { const p = seq.phase; return p !== null && spec.holds.includes(p); };

  const host: GadgetHost<N> = {
    game,
    get avatar() { return avatar; },
    get bounds() { return bounds; },
    seq,
    get t() { return t; },
    emit,
    face(dizzy = false) {
      if (!avatar) return null;
      if (faceFor !== avatar) {
        faceFor = avatar;
        try {
          const col = mainColor(avatar.model);
          drawPeekFace(faceG, col, 0, false);
          drawPeekFace(dizzyG, col, 0, true);
        } catch { /* cosmetic */ }
      }
      return dizzy ? dizzyC : faceC;
    },
    park(x, y, visible = false) {
      try { avatar?.stow?.({ x, y, z: 0 }, { visible }); } catch (e) { console.warn('[room] park:', e); }
    },
    release() {
      try { if (avatar?.stowed !== false) avatar?.stow?.(null); } catch { /* gone */ }
    },
    frame(opts, subjects) {
      try {
        const subs = subjects ?? (avatar ? [avatar.object3d] : undefined);
        return !!game.impactFrame?.({ ...opts, ...(subs ? { subjects: subs } : {}) });
      } catch { return false; }
    },
    treat(fx) {
      try { return avatar?.treat?.(fx) ?? null; } catch (e) { console.warn('[room] treat:', e); return null; }
    },
    burst(kind, x, y) { try { game.burst(kind, tmp.set(x, y, 0).clone()); } catch { /* cosmetic */ } },
  };

  const unsubHand = game.onHand((e) => {
    if (e.type === 'grab') carry.noteGrab();
    else if (e.type === 'release' || e.type === 'throw') carry.noteRelease();
  });

  const cancel = () => {
    if (!seq.running || seq.phase === ('cooldown' as N)) return;
    if (holding()) host.release();
    seq.stop();
    try { spec.onCancel(host); } catch (e) { console.warn('[room] gadget cancel:', e); }
    if (!seq.jump('cooldown' as N)) seq.stop();
    emit('cancel');
  };

  const load = (): boolean => {
    const a = avatar;
    if (!a?.stow || seq.running || !bounds) return false;
    carry.consume();
    try { spec.onLoad(host, a); } catch (e) { console.warn('[room] gadget load:', e); return false; }
    emit('load');
    const first = seq.start();
    try { spec.onPhase(host, first); } catch (e) { console.warn('[room] gadget phase:', e); }
    return true;
  };

  const attraction: Attraction = {
    id: spec.id,
    group: spec.group,
    get mouth() { return spec.mouth; },
    get state() { return seq.phase ?? 'idle'; },
    get busy() { return seq.running && seq.phase !== ('cooldown' as N); },
    layout(b) {
      bounds = b;
      spec.layout(b);
    },
    update(dt) {
      if (!bounds) return;
      t += dt;
      carry.tick(dt);
      if (seq.running) {
        // taken out some other way (Fresh, a grab off the bed, a new creature): stand down, no payoff
        if (holding() && (!avatar || avatar.stowed === false)) cancel();
        else {
          for (const p of seq.update(dt)) {
            try { spec.onPhase(host, p); } catch (e) { console.warn('[room] gadget phase:', e); }
          }
          if (!seq.running) emit('done');
        }
      } else if (avatar && carry.ready) {
        const z = spec.zone();
        const p = avatar.position;
        if (z && inZone(z, p.x, p.y)) load();
      }
      try { spec.animate(host, dt); } catch (e) { console.warn('[room] gadget animate:', e); }
    },
    setAvatar(next) {
      if (next === avatar) return;
      if (seq.running && holding()) cancel(); // the old one is let out (or already gone)
      avatar = next;
      carry.reset();
    },
    onEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    load,
    cancel,
    setTint(tint) { spec.setTint?.(tint); },
    dispose() {
      unsubHand();
      cancel();
      listeners.clear();
      try { spec.dispose(); } catch { /* ignore */ }
      spec.group.removeFromParent();
    },
  };
  return attraction;
}
