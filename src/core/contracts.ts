/**
 * Snapling shared contracts.
 *
 * This file is the agreement between the four modules:
 *   engine/ + room/   -> Game, PhysicsWorld, input, camera, the blank room
 *   capture/ + voxel/ -> photo -> VoxelModel pipeline
 *   avatar/           -> VoxelModel -> living, physically simulated creature
 *   ui/               -> mobile screens, storage, wiring everything together
 *
 * Change it only by agreement (the project lead owns it). Additive changes are OK
 * if every module still compiles.
 *
 * Conventions (2D, since the 2d branch — see docs/PLAN-2D.md):
 *   - The game is 2D, seen from the side. Everything lives in the XY plane at z = 0.
 *     +X is right, +Y is up, Z points at the viewer and is only used for draw order.
 *   - Units are meters and seconds. Gravity is -9.81 Y.
 *   - The room floor is the line y = 0, centered on x = 0; walls left/right, ceiling on top.
 *   - Rigid bodies use Jolt's EAllowedDOFs_Plane2D; soft bodies are kept on z = 0 by the avatar.
 *   - A VoxelModel is a 2D pixel picture: size.z === 1 (z = 0 is the only layer).
 *     "voxel" in names below means "pixel" in 2D.
 */
import type * as THREE from 'three';
import type JoltNS from 'jolt-physics';

// ---------------------------------------------------------------------------
// Jolt typing helpers
// ---------------------------------------------------------------------------

/** The initialised Jolt module (what `await initJolt()` resolves to). */
export type JoltApi = typeof JoltNS;

// ---------------------------------------------------------------------------
// Voxel data (produced by capture/voxel, consumed by avatar + ui)
// ---------------------------------------------------------------------------

export type Archetype = 'blob' | 'biped' | 'quadruped' | 'object';

export interface VoxelModelMeta {
  name: string;
  source: 'photo' | 'demo';
  createdAt: number; // epoch ms
  /** Best guess at body plan. 'blob' is the safe default. */
  archetype: Archetype;
  /** Small JPEG/PNG data URL of the cut-out subject, for gallery cards. */
  thumbnail?: string;
  /** Optional "what did it do to you?" text the player typed (venting flavour). */
  grudge?: string;
  /** Where the eyes should sit, in voxel coordinates (float). Optional hint. */
  eyeHint?: EyeHint;
  /**
   * The automatic placement the creature was born with (the pipeline's eyeHint, or null for "no hint,
   * use the silhouette"), kept once the player has moved the eyes so "Auto" can restore it.
   * Undefined = the player never moved them (eyeHint, if any, is still the automatic one).
   */
  eyeHintAuto?: EyeHint | null;
}

/**
 * Eye centers in pixel space (pixel (x, y) spans [x, x+1] x [y, y+1], y = 0 is the bottom row).
 * left = the creature's left = the viewer's right (+X).
 */
export interface EyeHint {
  left: Vec3;
  right: Vec3;
  /** Eye radius in pixels (set when the player picked a size). Absent: derived from the eye spacing. */
  radius?: number;
}

export interface Vec3 { x: number; y: number; z: number }

export interface VoxelModel {
  /** Grid dimensions in voxels. Each axis <= 48. */
  size: Vec3;
  /** Edge length of one voxel in meters (so the whole creature is ~0.4-0.9m tall). */
  voxelSize: number;
  /**
   * Dense grid, index = x + y * size.x + z * size.x * size.y.
   * 0 = empty, n > 0 = palette[n - 1].
   * y = 0 is the bottom (feet), z = size.z - 1 is the front face.
   */
  data: Uint16Array;
  /** Colors as 0xRRGGBB, sRGB. <= 256 entries. */
  palette: number[];
  meta: VoxelModelMeta;
}

export const voxelIndex = (m: Pick<VoxelModel, 'size'>, x: number, y: number, z: number) =>
  x + y * m.size.x + z * m.size.x * m.size.y;

// ---------------------------------------------------------------------------
// Photo -> voxel pipeline (capture/)
// ---------------------------------------------------------------------------

export type PipelineStage =
  | 'loading-image'
  | 'loading-models'   // downloading / warming ML models (first run only)
  | 'segmenting'       // cutting the subject out of the background
  | 'estimating-depth'
  | 'voxelizing'
  | 'done';

export interface PipelineProgress {
  stage: PipelineStage;
  /** 0..1 within the whole pipeline. */
  progress: number;
  /** Short human text, e.g. "Downloading brain (12 MB)". */
  message: string;
  /** While a model downloads: bytes so far / expected (for a real progress bar). */
  bytes?: { loaded: number; total: number };
}

export interface PhotoToVoxelOptions {
  /** Target resolution on the longest axis. Default 32. */
  resolution?: number;
  /** 'auto' tries ML models then falls back to the heuristic path. */
  quality?: 'auto' | 'heuristic';
  onProgress?: (p: PipelineProgress) => void;
  signal?: AbortSignal;
}

/** Implemented in src/capture/index.ts */
export type PhotoToVoxel = (image: Blob | HTMLImageElement | ImageBitmap, opts?: PhotoToVoxelOptions) => Promise<VoxelModel>;

// ---------------------------------------------------------------------------
// Engine (engine/, room/)
// ---------------------------------------------------------------------------

/** Object layers. Two-layer setup like the Jolt samples. */
export const LAYER_NON_MOVING = 0;
export const LAYER_MOVING = 1;

export interface PhysicsWorld {
  readonly Jolt: JoltApi;
  readonly jolt: JoltNS.JoltInterface;
  readonly system: JoltNS.PhysicsSystem;
  readonly bodyInterface: JoltNS.BodyInterface;
  /** Fixed physics timestep in seconds (1/60). */
  readonly fixedDt: number;
  /** Called before every fixed physics step (apply forces / drive soft bodies here). */
  onPreStep(cb: (dt: number) => void): () => void;
  /** Called after every fixed physics step. */
  onPostStep(cb: (dt: number) => void): () => void;
  /**
   * Optional: gravity in multiples of normal (1 = -9.81 Y; negative = up), and a way to change it (the Gravity
   * Switch). Changing it wakes every sleeping body. Code that removes gravity from a measurement reads `gravityScale`.
   */
  readonly gravityScale?: number;
  setGravityScale?(scale: number): void;
  /** Cast a ray against the physics world. Returns null on miss. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null;
}

export interface RayHit {
  bodyId: JoltNS.BodyID;
  point: THREE.Vector3;
  distance: number;
}

/**
 * Anything in the world that wants per-frame updates and touch interaction.
 * The engine calls update() once per rendered frame (after physics steps),
 * and routes pointer interaction through pick()/GrabHandle.
 */
export interface Entity {
  readonly object3d: THREE.Object3D;
  /** Per render frame, after physics. dt in seconds (clamped). */
  update(dt: number, time: number): void;
  /**
   * Called when the player touches the screen. Return a handle if this entity
   * accepts the grab (closest hit wins), else null.
   */
  pick?(ray: THREE.Ray): GrabCandidate | null;
  /** The hand hit this entity (punch / slap). Return what happened, or null if ignored. */
  receiveHit?(hit: HitInfo): HitResult | null;
  dispose(): void;
}

export interface GrabCandidate {
  distance: number; // along the ray
  begin(): GrabHandle;
}

export interface GrabHandle {
  /** World-space point the finger is dragging toward (on a camera-facing plane). */
  move(target: THREE.Vector3): void;
  /** Finger lifted. velocity = finger's world-space velocity (m/s) for flings. */
  release(velocity: THREE.Vector3): void;
}

// ---------------------------------------------------------------------------
// Hits, damage, hand (the "beat it up" loop)
// ---------------------------------------------------------------------------

export type BurstKind = 'dust' | 'sparkle' | 'stars' | 'impact' | 'debris'
  | 'spark'   // electric sparks (taser)
  | 'splash'  // water droplets (spray bottle, wet rag)
  | 'feather';// floaty feathers (tickle)

/**
 * 'punch' = click/tap jab, 'slap' = swiping hand passes through it,
 * 'smash' = the creature itself slammed into floor/wall/ceiling (after a throw).
 */
export type HitKind =
  | 'punch' | 'slap' | 'smash'
  | 'whack'   // blunt swing/overhead: mallet (squash flat), bat (launch), frying pan (bonk)
  | 'zap'     // taser: sent repeatedly (~10/s) while held on the creature; strength per tick is small
  | 'splash'  // water: makes it wet (wet amplifies zaps), little/no damage
  | 'whip'    // wet rag / towel snap: sharp sting at the tip
  | 'tickle'; // feather: no damage, makes it giggle/squirm

/**
 * The toolbox. 'hand' is the default glove. Tools change the cursor art, the gestures and the
 * HitInfo they produce; the creature reacts per kind and per tool.
 */
export type ToolId = 'hand' | 'boxing' | 'mallet' | 'bat' | 'pan' | 'taser' | 'water' | 'rag' | 'feather'
  | 'overkill' // the Overkill Fist: a huge gauntlet whose every hit gets the full impact-frame sequence
  | 'anvil'    // the Sky Anvil: a gigantic anvil dropped out of the sky onto the creature
  | 'slingshot' // pull back and fire rubber balls that bounce round the room
  | 'plunger'  // a plunger on a bungee: shoot it, it sticks, reel the creature in, fling it
  | 'blackhole' // a pocket black hole: sucks the creature in along a spiral, spits it into the far wall
  | 'bubble'   // a bubble wand: hold to blow bubbles; enough and it floats off in a big one; tap to pop it
  | 'peel'     // a banana peel: toss it on the floor, a trap; the creature slips when it steps on it
  | 'express'  // the Doodle Express: draw a track through the room and a train comes along it
  | 'gravity'; // the Gravity Switch: hold to charge, let go and gravity flips: it falls up, then is thrown back

/**
 * Where a tool sits in the toolbox (sections in the toolbox sheet, runs on the phone's belt):
 *   'hit'   punch & bonk: fists and swung things
 *   'mess'  zap, soak & tickle: gadgets that do something to it over time
 *   'throw' from afar: things you fire or throw at it
 *   'over'  way too much: absurd, spectacular, short cooldowns
 */
export type ToolGroup = 'hit' | 'mess' | 'throw' | 'over';

export interface ToolInfo {
  id: ToolId;
  /** Toolbox section (default 'hit'). */
  group?: ToolGroup;
  name: string;        // "Boxing gloves"
  blurb: string;       // one line: "Big, bouncy haymakers"
  /** How to use it, per input type, shown in the toolbox and help. */
  howTo: { mouse: string; touch: string };
}

export interface HitInfo {
  kind: HitKind;
  /** World-space contact point (on/near the surface). */
  point: THREE.Vector3;
  /** Unit vector: the direction the force pushes. */
  direction: THREE.Vector3;
  /** Speed of the hand (or of the impact) in m/s. */
  speed: number;
  /** Normalised 0..1 (0.1 = light tap, 1 = hardest). Drives damage, juice and sound. */
  strength: number;
  /** Which tool produced it ('hand' for the glove; smashes carry the tool that launched it, or 'hand'). */
  tool: ToolId;
}

export interface HitResult extends HitInfo {
  /** Damage this hit added (0..1 scale). */
  damageDealt: number;
  /** Damage after the hit, 0..1. */
  totalDamage: number;
  /** True on the hit that knocked it out (damage reached 1). */
  ko: boolean;
  /** Voxels knocked off by this hit. */
  voxelsLost: number;
  /** Optional: the hit bounced off the creature's guard (it was winding up to fight back): no damage. */
  blocked?: boolean;
}

export type HandEventType = 'grab' | 'release' | 'throw' | 'swing' | 'punch' | 'whiff'
  | 'tool-start' | 'tool-stop'  // continuous tools (taser buzzing, water spraying) start/stop
  | 'equip';                    // tool changed
export interface HandEvent {
  type: HandEventType;
  tool: ToolId;
  /** Hand speed m/s at the moment of the event. */
  speed: number;
  point: THREE.Vector3;
}

/** A quick tap (no drag). Entities may react (poke, boop). */
export interface TapEvent {
  ray: THREE.Ray;
  screen: { x: number; y: number };
}

/**
 * Impact frames (the anime "impact frame" cut): time stops and the room cuts, for a few very short
 * frames, to stylised stills: glowing white line art on black, an inverted white frame with a dark
 * spiky "urchin" burst, a cross-shaped flare, a white-out beam, a tinted urchin. Colour is almost
 * absent (monochrome plus red/cyan colour fringes); the palette is the tint those frames take on
 * (glow, fringe bias, the tinted urchin):
 *   'ink'      neutral white glow
 *   'red'      red-white (bat, gloves, mallet)
 *   'gold'     gold (home runs, jackpots)
 *   'electric' electric cyan (zaps, short circuits)
 *   'water'    teal (soakings, the washer)
 *   'purple'   violet (the Overkill Fist)
 *   'void'     hot orange-magenta, an accretion disk's colours (the Pocket Black Hole)
 */
export type ImpactPalette = 'ink' | 'red' | 'gold' | 'electric' | 'water' | 'purple' | 'void';

/**
 * One frame of an impact sequence:
 *   'lines'  black, the creature and the tool as glowing white line art, streaks out of the contact
 *   'urchin' inverted: white, a dark needle burst around the creature (a white hole), small bursts flung off
 *   'cross'  black, a long thin cross-shaped flare through the contact with jagged shards
 *   'beam'   near white-out: a huge bright blob with a thick beam streaking in along the blow
 *   'tint'   white, the urchin tinted with the palette, the creature as a hatched silhouette, a dark cross
 */
export type ImpactFrameKind = 'lines' | 'urchin' | 'cross' | 'beam' | 'tint';

export interface ImpactFrameOptions {
  /** World contact point (z is ignored). Streaks and the cross flare start here. */
  point: Vec3;
  /**
   * How big: 0..1 for ordinary hits (1 = the biggest regular blow), up to 1.5 for over-the-top ones.
   * <= 0 does nothing. Drives the freeze, spike and streak counts, burst sizes, the beam, the camera
   * push and the shake after. Below ~0.35 a hit gets one subtle frame drawn over the scene (no flash).
   */
  intensity: number;
  palette?: ImpactPalette;
  /** Frames in the sequence (1..8); default from the intensity. Ignored when `sequence` is given. */
  frames?: number;
  /** The exact frames, in order (overrides `frames`). The flash guard may still reorder or drop light ones. */
  sequence?: readonly ImpactFrameKind[];
  /** Direction of the blow (world, unit): the urchin's long spikes and the beam come from behind it. */
  direction?: Vec3;
  /**
   * What is traced as line art / cut out of the urchin (usually the creature hit). The first one places
   * the urchin; an object whose geometry bounds are meaningless (GPU skinning) can give its world box
   * as `userData.worldBounds(box: THREE.Box3): THREE.Box3`.
   */
  subjects?: readonly THREE.Object3D[];
  /**
   * A sound word ("TOING!") the HUD pops up beside the hit right after the frame snaps back
   * (never drawn into the frame itself). See EngineGame.onImpactEnd.
   */
  word?: string;
  /** Crack the screen's "glass" (glowing white cracks) out from the contact point; 0..1 = size. */
  crack?: number;
  /** Multiplier on the freeze length (default 1). */
  hold?: number;
}

/**
 * How impact frames are shown. 'full' = the stylised frames (never more than 3 flashes a second);
 * 'calm' = never flashing: a brief freeze with the glowing line art and streaks drawn over the
 * normal picture. prefers-reduced-motion always gets 'calm'.
 */
export type ImpactFrameLevel = 'full' | 'calm';

export interface Game {
  readonly scene: THREE.Scene;
  /** 2D: an OrthographicCamera looking down -Z at the room. */
  readonly camera: THREE.OrthographicCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly physics: PhysicsWorld;
  readonly canvas: HTMLCanvasElement;
  add(entity: Entity): void;
  remove(entity: Entity): void;
  /** 2D: the camera is fixed on the room; focus() may gently follow/zoom or be a no-op. */
  focus(target: THREE.Vector3): void;
  /** Spawn a small particle burst (dust, sparkles, stars) at a point. */
  burst(kind: BurstKind, at: THREE.Vector3): void;
  /** Camera shake. intensity 0..1 (1 = biggest hit). Stacks and decays. */
  shake(intensity: number): void;
  /** Freeze physics + animation for a few ms on big impacts (hit-stop). */
  hitStop(ms: number): void;
  /** Optional: slow motion (physics, creature, particles) at `scale` (0..1) for `ms`, easing back. */
  slowMo?(scale: number, ms: number): void;
  /** Optional: punch the camera in on a world point (zoom > 1) for `ms`, then ease back out. If `at` is a live vector (e.g. avatar.position) the camera follows it. */
  zoomPunch?(at: THREE.Vector3, zoom: number, ms: number): void;
  /**
   * Optional: an impact frame (see ImpactFrameOptions). Any tool, prop or room gadget may call it.
   * Returns false when it was ignored (a bigger one is already playing, or intensity <= 0).
   */
  impactFrame?(opts: ImpactFrameOptions): boolean;
  /** Optional: tone impact frames down ('calm', the player's "Calmer hits" setting) or back up. */
  setImpactFrameLevel?(level: ImpactFrameLevel): void;
  /** Optional: which way and how hard gravity pulls, in multiples of normal (1 = normal, negative = up). The caller puts it back. */
  setGravity?(scale: number): void;
  /** Hand gestures (for sound/HUD). */
  onHand(cb: (e: HandEvent) => void): () => void;
  /** The toolbox: all tools, in display order. */
  readonly tools: readonly ToolInfo[];
  readonly tool: ToolId;
  /** Optional: the equipped tool's remaining cooldown, 1 just used .. 0 ready (the Overkill Fist has one). */
  readonly toolCooldown?: number;
  setTool(id: ToolId): void;
  /** Subscribe to taps that did not start a grab. */
  onTap(cb: (e: TapEvent) => void): () => void;
  /** Where the player's finger currently is in world space (for "look at me"), or null. */
  readonly pointerWorld: THREE.Vector3 | null;
  pause(): void;
  resume(): void;
  dispose(): void;
}

/** Implemented in src/engine/index.ts */
export type CreateGame = (container: HTMLElement) => Promise<Game>;

// ---------------------------------------------------------------------------
// Avatar (avatar/)
// ---------------------------------------------------------------------------

export type Mood =
  | 'idle' | 'curious' | 'happy' | 'dizzy' | 'scared' | 'sleepy'
  | 'hurt'   // just got hit
  | 'angry'  // hit repeatedly: glares, puffs up, taunts
  | 'ko'     // damage reached 1: X eyes, limp, stars; still throwable
  | 'shocked'// being tased: rigid jitter, hair-on-end, teeth chattering
  | 'giggly' // tickled with the feather
  | 'soggy'; // soaking wet: sulky, shivering

export interface Avatar extends Entity {
  readonly model: VoxelModel;
  readonly mood: Mood;
  /** World-space center of mass. */
  readonly position: THREE.Vector3;
  /** Teleport (used when spawning / resetting). */
  placeAt(p: THREE.Vector3): void;
  /** Trigger a named reaction from UI buttons. */
  act(action: 'jump' | 'wave' | 'spin' | 'sleep' | 'wake'): void;
  onMoodChange(cb: (m: Mood) => void): () => void;
  /** 0 = fresh, 1 = beaten to a pulp (KO). */
  readonly damage: number;
  /** Fires for every hit that lands: hand hits AND 'smash' impacts from being thrown into the room. */
  onHit(cb: (r: HitResult) => void): () => void;
  /** Restore to a fresh, undamaged creature (rest shape, colors, voxels, mood). */
  heal(): void;
  /** Lingering tool effects, each 0..1 and decaying over time. */
  readonly status: Readonly<AvatarStatus>;
  /**
   * Fighting back (optional): while angry it may wind up ('windup', ~1 s), then either gets
   * caught by a hit ('counter': bonus damage, dizzy) or lunges at the glass ('lunge'); 'cancel'
   * when something else (a zap, a grab, a K.O.) interrupts the wind-up.
   */
  onFightBack?(cb: (phase: FightPhase) => void): () => void;
  /**
   * Optional (room gadgets such as the cannon): hide the creature and park its centre at a world
   * point every frame; null brings it back where it is. `visible: true` parks it in plain sight
   * (the hydraulic press holds it on its bed). A grab, heal() or launch() ends the parking.
   */
  stow?(at: Vec3 | null, opts?: { visible?: boolean }): void;
  /** Optional: true while a gadget has it parked (stow). Gadgets watch this to stand down when it was taken out. */
  readonly stowed?: boolean;
  /**
   * Optional: fire the whole creature at (vx, vy) m/s with a spin (rad/s); it smashes into the room as if thrown.
   * By default the first thing it hits is a cannon-shot smash (x3); `shot: false` makes it an ordinary throw.
   * `tool`: the tool that threw it (what it smashes into next is that tool's; default the hand's).
   */
  launch?(vx: number, vy: number, spin?: number, opts?: { shot?: boolean; tool?: ToolId }): void;
  /** Optional (bait, e.g. a banana peel on the floor): something interesting lies at world x; an idle creature wanders over for a look. */
  lure?(x: number): void;
  /** Optional (room gadgets): what a gadget did to it (soaked, cooked, pressed flat, spun dizzy, a blow). */
  treat?(fx: GadgetTreatment): HitResult | null;
}

/**
 * What a room gadget does to the creature. Status amounts add (0..1, like the tools'); `hit` is a blow
 * from the gadget (0..1) that lands as a 'smash' from the room: damage, hit words, it can K.O.
 */
export interface GadgetTreatment {
  wet?: number;
  /** Soot all over (the microwave, the toaster). */
  scorch?: number;
  /** Pancake it (the press); springs back like the mallet's. */
  flatten?: number;
  /** Spiral-eyed dizziness for this many seconds (the spin cycle). */
  dizzy?: number;
  hit?: number;
  /** Where the blow lands and which way it pushes (default: its centre, pushing down). */
  point?: Vec3;
  direction?: Vec3;
}

/** 'block': a plain punch bounced off its guard during the wind-up (slaps and tools break it). */
export type FightPhase = 'windup' | 'counter' | 'lunge' | 'cancel' | 'block';

export interface AvatarStatus {
  wet: number;       // from water/rag: drips, shivers, darker colours; amplifies zaps
  charged: number;   // from the taser: jitters, sparks, frazzled
  flattened: number; // from the mallet: squashed flat, slowly springs back
  scorched: number;  // from big zaps: sooty pixels (heals with heal())
}

/** Implemented in src/avatar/index.ts */
export type CreateAvatar = (game: Game, model: VoxelModel) => Avatar;

// ---------------------------------------------------------------------------
// Room (room/)
// ---------------------------------------------------------------------------

/**
 * Implemented in src/room/index.ts. Returns the room entity (walls, floor, light, props, attractions).
 * `roomId` picks one of the rooms in src/room/rooms.ts (default: the playroom with the cannon).
 */
export type CreateRoom = (game: Game, roomId?: string) => Entity;
