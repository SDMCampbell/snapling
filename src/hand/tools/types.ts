import type * as THREE from 'three';
import type {
  BurstKind, Entity, HandEventType, HitKind, HitResult, ImpactFrameOptions, ToolId, ToolInfo,
} from '../../core/contracts';

/** A tool's impact frame for a hit that landed (the Hand fills in the point, direction and subject). */
export type ImpactSpec = Omit<ImpactFrameOptions, 'point' | 'subjects' | 'direction'> & Partial<Pick<ImpactFrameOptions, 'point' | 'direction'>>;

export type PointerKind = 'mouse' | 'touch';

/** A hit a tool wants to deliver (the Hand fills in `tool`). */
export interface ToolHit {
  kind: HitKind;
  point: THREE.Vector3;
  direction: THREE.Vector3;
  speed: number;
  strength: number;
  /** Whose hit it is, when not the equipped tool's: a trap a tool left in the room (see ToolController.lingers). */
  tool?: ToolId;
}

/**
 * Engine-side juice for a hit. Multipliers on the hand's standard shake / hit-stop (0 = none).
 * The real creature adds its own juice for whack / zap / splash / whip / tickle, so tools keep
 * theirs light for those and only add bursts when the target did not answer (`burstIfIgnored`).
 */
export interface Juice {
  shake?: number;
  hitStop?: number;
  /** Burst at the contact (default 'impact'); null = none. */
  burst?: BurstKind | null;
  /** Only burst when the target returned no HitResult (it does its own effects). */
  burstIfIgnored?: boolean;
  /** Push the burst this far along the hit direction (m, default 0.07). */
  burstAhead?: number;
  /** Ticks (zap / splash / tickle): no KO stars or debris. */
  quiet?: boolean;
  /**
   * Impact frame for this hit, decided from what actually landed (null / intensity 0 = none). Not
   * called for hits the guard blocked or that the target ignored.
   */
  impact?: (r: HitResult) => ImpactSpec | null;
}

/** What a tool gets from the Hand. Positions are world (z = 0); screen is canvas CSS px. */
export interface ToolHost {
  readonly time: number;
  /** Exactly under the finger / mouse (while gripping: the clamped grab target). */
  readonly ptr: THREE.Vector3;
  /** Smoothed pointer velocity (m/s, z = 0) and its length. */
  readonly vel: THREE.Vector3;
  readonly speed: number;
  readonly kind: PointerKind;
  /** Pointer pressed on the canvas (any mode). */
  readonly down: boolean;
  /** Mouse over / finger on a creature. */
  readonly hover: boolean;
  /** Pressed on a creature, gesture not decided yet. */
  readonly pressed: boolean;
  readonly swiping: boolean;
  readonly gripping: boolean;
  /** Pop-in scale (0 hidden .. 1, overshoots a little). */
  readonly appear: number;
  readonly entities: readonly Entity[];
  readonly dpr: number;
  /** World size of one tool unit (the glove's size), and the same in CSS px. */
  unitWorld(): number;
  unitCss(): number;
  /** World -> canvas CSS px (includes camera shake). */
  toScreen(x: number, y: number, out: THREE.Vector2): THREE.Vector2;
  /** First hittable entity covering (x, y). */
  entityAt(x: number, y: number): Entity | null;
  hit(entity: Entity | null, h: ToolHit, juice?: Juice): HitResult | null;
  /** `tool`: whose event it is, when not the equipped tool's (a lingering trap). */
  emit(type: HandEventType, point: THREE.Vector3, speed?: number, tool?: ToolId): void;
  burst(kind: BurstKind, at: THREE.Vector3): void;
  shake(v: number): void;
  hitStop(ms: number): void;
  /** Play an impact frame on whatever the tool last hit (or `subject`). */
  impactFrame(spec: ImpactSpec & { point: THREE.Vector3 }, subject?: Entity | null): boolean;
  /** A little water puddle on the floor (cosmetic). */
  puddle(x: number, y: number, size: number): void;
  /**
   * Optional: set gravity for the whole room, in multiples of normal (1 = normal, negative = up). A tool that
   * changes it must put it back to 1 (also in reset()).
   */
  setGravity?(scale: number): void;
  /**
   * Draw the gloved fist that holds a tool: at canvas CSS px (x, y), `ang` = the direction the
   * held handle runs (screen radians), `side` = which side the wrist comes from (+1 / -1).
   */
  drawFist(g: CanvasRenderingContext2D, x: number, y: number, ang: number, side: number, scale: number): void;
}

/** One tool's behaviour + cursor art. One instance per tool per Hand. */
export interface ToolController {
  readonly id: ToolId;
  /** Press-and-hold uses the tool (taser / water / feather) instead of grabbing. */
  readonly holdUse: boolean;
  /** Swipes are hit-tested by the input sweep (swipeHit); false = the tool tests its own shape. */
  readonly sweeps: boolean;
  /** Mid-action (keep on screen after the pointer leaves / lifts). */
  readonly busy: boolean;
  /** Effects still in flight (droplets...): keep drawing even while the cursor is hidden. */
  readonly effects: boolean;
  /** The business end (world, z = 0). */
  readonly anchor: THREE.Vector3;
  /** The tool sends its own 'swing' (whoosh) events. */
  readonly ownSwing: boolean;
  /** Optional: remaining cooldown before the tool can be used again, 1 just used .. 0 ready. */
  readonly cooldown?: number;
  /** A drag that starts on a creature swings the tool (bat / rag) instead of grabbing it;
   *  a still press-and-hold still grabs. */
  readonly dragSwings?: boolean;
  /**
   * Optional: the canvas CSS px box of a big effect in flight away from the cursor (a falling anvil, an open black
   * hole), so DOM panels over the room can fade out of its way. False when there's none.
   */
  effectRect?(out: { l: number; t: number; r: number; b: number }): boolean;
  /**
   * Optional: this tool left things in the room (traps) that stay live while another tool is equipped.
   * While true and not equipped, the hand calls `linger` every frame instead of update / draw.
   */
  readonly lingers?: boolean;
  /** Update and draw what was left in the room (no cursor). Hits and events from here must name their `tool`. */
  linger?(dt: number, frozen: boolean, g: CanvasRenderingContext2D): void;
  equip(): void;
  /** Quick click / tap at `point` (`entity` = under it, or null). */
  tap(point: THREE.Vector3, entity: Entity | null): void;
  /** The swiping pointer passed through `entity` (sweeping tools). True = it counted as a hit. */
  swipeHit(entity: Entity, point: THREE.Vector3, speed: number, dir: THREE.Vector3): boolean;
  /** holdUse tools: pressed / released. */
  useStart(point: THREE.Vector3, entity: Entity | null): void;
  useEnd(): void;
  grabStart(): void;
  grabEnd(): void;
  /** Drop gesture state and stop continuous effects (sends 'tool-stop' if running). */
  reset(): void;
  /** dt: real frame time; frozen: hit-stop (animation pauses, the pointer is still tracked). */
  update(dt: number, frozen: boolean): void;
  /** Draw into the overlay (already cleared; identity transform). */
  draw(g: CanvasRenderingContext2D, dt: number): void;
}

export interface ToolDef {
  readonly info: ToolInfo;
  create(host: ToolHost): ToolController;
  /** Same art as the cursor, fitted into a size x size square at the context's current transform. */
  drawIcon(g: CanvasRenderingContext2D, size: number): void;
}
