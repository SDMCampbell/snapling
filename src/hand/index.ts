import * as THREE from 'three';
import type {
  BurstKind, Entity, HandEvent, HandEventType, HitInfo, HitResult, ImpactFrameOptions, ToolId, ToolInfo,
} from '../core/contracts';
import { getRoomBounds } from '../engine/bounds';
import type { StageCamera } from '../engine/camera';
import { GloveSprite, POSES } from './glove';
import { hittableAt } from './pick';
import { TOOLS, isToolId, toolDef } from './tools';
import { artFlags, clearShadow, setShadow } from './tools/art';
import type { ImpactSpec, Juice, PointerKind, ToolController, ToolHit, ToolHost } from './tools/types';
import { HAND } from './tuning';

export { HAND } from './tuning';
export { POSES, type GlovePose } from './glove';
export { pickAtPoint, pickDistance } from './pick';
export { TOOLS, TOOL_DEFS, drawToolIcon, isToolId, toolDef } from './tools';
export type { ImpactSpec, PointerKind, ToolController, ToolDef, ToolHost } from './tools/types';

/** What the hand needs from the engine. */
export interface HandHost {
  /** The hand draws into its own overlay canvas inside this element (above the WebGL canvas). */
  readonly container: HTMLElement;
  readonly stage: StageCamera;
  /** The live entity list (tools hit-test it themselves: taser, water, bat, rag, feather). */
  readonly entities: readonly Entity[];
  /** Canvas size in CSS px. */
  viewport(): { width: number; height: number };
  burst(kind: BurstKind, at: THREE.Vector3): void;
  shake(intensity: number): void;
  hitStop(ms: number): void;
  /** Impact frames (optional: without it tools simply don't get them). */
  impactFrame?(opts: ImpactFrameOptions): boolean;
  /** True while a full-screen impact frame is up: the overlay hides (the frame traces the tool itself). */
  impactHidesTool?(): boolean;
  emitHand(e: HandEvent): void;
  /** Cosmetic floor puddle (water). */
  puddle?(x: number, y: number, size: number): void;
  /** Gravity in multiples of normal (1 = normal, negative = up): the Gravity Switch. */
  setGravity?(scale: number): void;
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = THREE.MathUtils.clamp;

/**
 * The player's hand: the cursor and everything it holds. It tracks the pointer (velocity,
 * visibility, swing whooshes), owns the overlay canvas the cursor is drawn into, delivers hits
 * with the standard juice, and delegates gestures + art to the equipped tool (hand/tools/*).
 * Driven by the engine's InputController.
 */
export class Hand {
  private readonly host: HandHost;
  private readonly overlay: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private overlayW = 0;
  private overlayH = 0;
  private overlayDpr = 1;
  private drewLastFrame = false;

  // --- pointer / visibility ----------------------------------------------------
  private readonly ptr = new THREE.Vector3();
  private hasPointer = false;
  private kind: PointerKind = 'mouse';
  private inside = false; // mouse over canvas / finger down
  private liftTime = -1;
  private appear = 0;
  private appearVel = 0;

  // --- intent flags (set by input) --------------------------------------------
  private hover = false;
  private pressed = false;
  private swiping = false;
  private gripping = false;
  private down = false;
  private readonly gripTarget = new THREE.Vector3();

  // --- motion -------------------------------------------------------------------
  private readonly prevPtr = new THREE.Vector3();
  private hasPrev = false;
  private readonly ptrVel = new THREE.Vector3();
  private speedValue = 0;
  private swingArmed = true;
  private lastSwing = -10;
  private time = 0;

  // --- tools ----------------------------------------------------------------------
  private toolId: ToolId = 'hand';
  private ctl: ToolController;
  private readonly ctls = new Map<ToolId, ToolController>();
  private readonly toolHost: ToolHost;
  private readonly fistSprite = new GloveSprite();
  private drawFailed = false;
  /** The entity the current tool last hit (impact frames silhouette it). */
  private lastHitEntity: Entity | null = null;

  private readonly tmp = new THREE.Vector3();
  private hiddenForImpact = false;

  constructor(host: HandHost) {
    this.host = host;
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'snapling-hand';
    Object.assign(this.overlay.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '1',
    } as Partial<CSSStyleDeclaration>);
    host.container.appendChild(this.overlay);
    this.ctx = this.overlay.getContext('2d')!;
    this.toolHost = this.makeToolHost();
    this.ctl = this.controller('hand');
    this.ctl.equip();
  }

  /** Current hand speed (m/s), from the pointer's motion. */
  get speed() { return this.speedValue; }
  /** World-space hand velocity estimate (m/s, z = 0). Do not mutate. */
  get velocity(): THREE.Vector3 { return this.ptrVel; }
  /** Mid-action (punch, slam, swing...). */
  get isPunching() { return this.ctl.busy; }
  /** The equipped tool's remaining cooldown (1 just used .. 0 ready; 0 for tools without one). */
  get cooldown(): number { return this.ctl.cooldown ?? 0; }
  /** The equipped tool's big effect in flight, as a canvas CSS px box (see ToolController.effectRect). */
  effectRect(out: { l: number; t: number; r: number; b: number }): boolean {
    try { return !!this.ctl.effectRect?.(out); } catch { return false; }
  }
  /** True while the cursor is on screen. */
  get visible() { return this.appear > 0.01; }
  /** The tool's business end (world, z = 0). Do not mutate. */
  get position(): THREE.Vector3 { return this.ctl.anchor; }
  /** The overlay canvas the cursor is drawn into. */
  get canvas(): HTMLCanvasElement { return this.overlay; }

  // ---------------------------------------------------------------------------------
  // Tools
  // ---------------------------------------------------------------------------------

  /** The toolbox, in display order. */
  get tools(): readonly ToolInfo[] { return TOOLS; }
  get tool(): ToolId { return this.toolId; }
  /** Press-and-hold uses the tool (taser / water / feather) instead of grabbing. */
  get holdUse() { return this.ctl.holdUse; }
  /** Swipes are hit-tested by the input sweep. */
  get sweeps() { return this.ctl.sweeps; }
  /** Dragging off a creature swings the tool instead of grabbing (bat / rag). */
  get dragSwings() { return this.ctl.dragSwings === true; }

  /** Equip a tool (no-op for unknown ids or the current one). Sends 'equip'. */
  setTool(id: ToolId) {
    if (!isToolId(id) || id === this.toolId) return;
    try { this.ctl.reset(); } catch (err) { console.error('[hand] tool reset failed', err); }
    this.toolId = id;
    this.ctl = this.controller(id);
    this.ctl.equip();
    this.drawFailed = false;
    if (this.appear > 0.05) {
      // pop the new tool in
      this.appear = 0.35;
      this.appearVel = 9;
    }
    this.emit('equip', this.ptr, 0);
  }

  private controller(id: ToolId): ToolController {
    let c = this.ctls.get(id);
    if (!c) {
      c = toolDef(id).create(this.toolHost);
      this.ctls.set(id, c);
    }
    return c;
  }

  // ---------------------------------------------------------------------------------
  // Input API (world coordinates, z = 0)
  // ---------------------------------------------------------------------------------

  setPointer(x: number, y: number, kind: PointerKind) {
    this.ptr.set(x, y, 0);
    this.kind = kind;
    if (!this.hasPointer) this.prevPtr.copy(this.ptr);
    this.hasPointer = true;
  }

  /** Mouse entered/left the canvas, or finger down (true) / lifted (false). */
  setInside(v: boolean) {
    if (v === this.inside) return;
    this.inside = v;
    if (!v) this.liftTime = this.time;
    else if (this.appear < 0.02) {
      // appearing: start exactly at the pointer, no fly-in
      this.prevPtr.copy(this.ptr);
      this.ptrVel.set(0, 0, 0);
      this.ctl.equip();
    }
  }

  setHover(v: boolean) { this.hover = v; }
  setPressed(v: boolean) { this.pressed = v; }
  /** Pointer pressed on the canvas (any mode). */
  setDown(v: boolean) { this.down = v; }
  setSwipe(v: boolean) {
    this.swiping = v;
    if (v) this.swingArmed = true;
  }

  beginGrab(point: THREE.Vector3) {
    this.gripping = true;
    this.gripTarget.copy(point);
    this.swingArmed = true;
    this.emit('grab', point, this.speedValue);
    this.ctl.grabStart();
  }

  grabTo(target: THREE.Vector3) {
    this.gripTarget.copy(target);
  }

  endGrab(velocity: THREE.Vector3) {
    if (!this.gripping) return;
    this.gripping = false;
    const s = velocity.length();
    this.emit(s >= HAND.throwSpeed ? 'throw' : 'release', this.ctl.anchor, s);
    this.ctl.grabEnd();
  }

  /** Quick click / tap at `point`; `entity` is what was under the finger (null = whiff). */
  punch(point: THREE.Vector3, entity: Entity | null) {
    this.ctl.tap(point, entity);
  }

  /**
   * The swiping finger passed through `entity` at `point`. `segSpeed` / `segDir` describe the
   * finger segment that crossed it (from the input sweep); the faster of that and the hand's
   * smoothed speed counts. Returns true if it counted as a hit.
   */
  slap(entity: Entity, point: THREE.Vector3, segSpeed = 0, segDir?: THREE.Vector3): boolean {
    const speed = Math.max(this.speedValue, segSpeed);
    const dir = this.tmp;
    if (segDir && segSpeed >= this.speedValue && segDir.lengthSq() > 1e-6) dir.copy(segDir);
    else dir.copy(this.ptrVel);
    dir.z = 0;
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
    dir.normalize();
    // let the cursor's look (smear, lean) catch up with a flick it hasn't seen yet
    if (segSpeed > this.speedValue) {
      this.ptrVel.copy(dir).multiplyScalar(segSpeed);
      this.speedValue = segSpeed;
    }
    return this.ctl.swipeHit(entity, point.clone().setZ(0), speed, dir.clone());
  }

  /** holdUse tools: pressed at `point` (`entity` under it or null) / released. */
  useStart(point: THREE.Vector3, entity: Entity | null) {
    this.ctl.useStart(point.clone().setZ(0), entity);
  }

  useEnd() {
    this.ctl.useEnd();
  }

  /** Finger lifted on touch: keep the hand briefly (to finish a punch / throw), then pop out. */
  touchLifted() {
    this.setInside(false);
  }

  /** Drop all gesture state (pause, cancel). */
  reset() {
    this.hover = false;
    this.pressed = false;
    this.swiping = false;
    this.gripping = false;
    this.down = false;
    this.ctl.reset();
  }

  // ---------------------------------------------------------------------------------
  // Hits & events
  // ---------------------------------------------------------------------------------

  private emit(type: HandEventType, point: THREE.Vector3, speed = this.speedValue, tool: ToolId = this.toolId) {
    this.host.emitHand({ type, tool, speed, point: point.clone().setZ(0) });
  }

  /** Deliver a hit from the current tool, with the standard juice (see Juice). */
  private landHit(entity: Entity | null, h: ToolHit, juice: Juice = {}): HitResult | null {
    const dir = h.direction.clone().setZ(0);
    if (dir.lengthSq() < 1e-8) dir.set(1, 0, 0);
    dir.normalize();
    const info: HitInfo = {
      kind: h.kind,
      point: h.point.clone().setZ(0),
      direction: dir,
      speed: h.speed,
      strength: clamp(h.strength, 0, 1),
      tool: h.tool ?? this.toolId,
    };
    let res: HitResult | null = null;
    if (entity?.receiveHit) {
      try {
        res = entity.receiveHit(info) ?? null;
      } catch (err) {
        console.error('[hand] receiveHit() failed', err);
      }
    }
    const s = clamp(res ? res.strength : info.strength, 0, 1);
    const ko = !juice.quiet && !!res?.ko;
    const host = this.host;
    const js = juice.shake ?? 1, jh = juice.hitStop ?? 1;
    if (js > 0) host.shake((HAND.shakeBase + s * HAND.shakeScale + (ko ? 0.35 : 0)) * js);
    if (jh > 0) host.hitStop((HAND.hitStopBase + s * HAND.hitStopScale + (ko ? 40 : 0)) * jh);
    const b = juice.burst === undefined ? 'impact' : juice.burst;
    if (b && !(juice.burstIfIgnored && res)) {
      // the burst pops just ahead of the contact so the cursor doesn't cover it
      host.burst(b, this.tmp.copy(info.point).addScaledVector(dir, juice.burstAhead ?? 0.07).setZ(0));
    }
    if (!juice.quiet && !res && s >= HAND.debrisStrength) host.burst('debris', info.point);
    if (ko) host.burst('stars', info.point);
    if (entity) this.lastHitEntity = entity;
    if (juice.impact && res && !res.blocked) {
      try {
        const spec = juice.impact(res);
        if (spec && spec.intensity > 0) this.playImpact({ ...spec, point: spec.point ?? info.point, direction: spec.direction ?? dir }, entity);
      } catch (err) {
        console.error('[hand] impact spec failed', err);
      }
    }
    return res;
  }

  private playImpact(spec: ImpactSpec & { point: THREE.Vector3 | ImpactFrameOptions['point'] }, entity: Entity | null | undefined): boolean {
    const fn = this.host.impactFrame;
    if (!fn) return false;
    const e = entity === undefined ? this.lastHitEntity : entity;
    const o = e?.object3d;
    return fn({ ...spec, subjects: o ? [o] : undefined });
  }

  private unitCss() {
    const ppm = getRoomBounds().pxPerMeter;
    return clamp(HAND.gloveSize * ppm, HAND.gloveMinPx, HAND.gloveMaxPx);
  }

  private makeToolHost(): ToolHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      get time() { return self.time; },
      get ptr() { return self.gripping ? self.gripTarget : self.ptr; },
      get vel() { return self.ptrVel; },
      get speed() { return self.speedValue; },
      get kind() { return self.kind; },
      get down() { return self.down; },
      get hover() { return self.hover; },
      get pressed() { return self.pressed; },
      get swiping() { return self.swiping; },
      get gripping() { return self.gripping; },
      get appear() { return Math.max(0, self.appear); },
      get entities() { return self.host.entities; },
      get dpr() { return self.overlayDpr; },
      unitWorld: () => this.unitCss() / getRoomBounds().pxPerMeter,
      unitCss: () => this.unitCss(),
      toScreen: (x, y, out) => {
        const { width, height } = this.host.viewport();
        return this.host.stage.worldToScreen(x, y, width, height, out);
      },
      entityAt: (x, y) => hittableAt(this.host.entities, x, y),
      hit: (e, h, j) => this.landHit(e, h, j),
      emit: (type, point, speed, tool) => this.emit(type, point, speed, tool),
      burst: (k, at) => this.host.burst(k, at),
      shake: (v) => this.host.shake(v),
      hitStop: (ms) => this.host.hitStop(ms),
      impactFrame: (spec, subject) => this.playImpact(spec, subject),
      puddle: (x, y, size) => this.host.puddle?.(x, y, size),
      setGravity: this.host.setGravity ? (scale) => this.host.setGravity!(scale) : undefined,
      drawFist: (g, x, y, ang, side, scale) => this.drawFist(g, x, y, ang, side, scale),
    };
  }

  /** A gloved fist wrapped around a handle running along screen angle `ang`. */
  private drawFist(g: CanvasRenderingContext2D, x: number, y: number, ang: number, side: number, scale: number) {
    if (scale <= 0.01) return;
    const dpr = this.overlayDpr;
    const unitCss = this.unitCss() * 0.62;
    this.fistSprite.render(POSES.hold, unitCss * dpr);
    const r = this.fistSprite.ref;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(x, y);
    g.rotate(ang);
    g.scale(scale, scale * (side < 0 ? -1 : 1));
    g.translate(0, unitCss * 0.1); // the curled fingers sit over the handle
    setShadow(g, unitCss, dpr);
    g.drawImage(r.canvas, -r.ox / dpr, -r.oy / dpr, r.canvas.width / dpr, r.canvas.height / dpr);
    clearShadow(g);
  }

  // ---------------------------------------------------------------------------------
  // Per frame
  // ---------------------------------------------------------------------------------

  /** dt: real frame time. frozen: hit-stop (tool animation pauses; pointer still tracked). */
  update(dt: number, frozen: boolean) {
    if (dt <= 0) return;
    this.time += dt;
    this.syncOverlaySize();

    // ---- pointer velocity (drives slaps, lean, stretch)
    const target = this.gripping ? this.gripTarget : this.ptr;
    if (this.hasPrev) {
      const k = damp(26, dt);
      this.tmp.copy(target).sub(this.prevPtr).divideScalar(dt);
      this.tmp.z = 0;
      if (this.tmp.lengthSq() > 900) this.tmp.setLength(30);
      this.ptrVel.lerp(this.tmp, k);
    }
    this.prevPtr.copy(target);
    this.hasPrev = true;
    this.speedValue = this.ptrVel.length();

    if (!this.ctl.ownSwing) {
      if ((this.swiping || this.gripping) && this.swingArmed && this.speedValue > HAND.swingSpeed
        && this.time - this.lastSwing > HAND.swingMinInterval) {
        this.swingArmed = false;
        this.lastSwing = this.time;
        this.emit('swing', this.ctl.anchor);
      } else if (this.speedValue < HAND.swingRearm) {
        this.swingArmed = true;
      }
    }

    // ---- visibility (pop in / out)
    const keep = this.ctl.busy || this.gripping;
    const lingering = this.kind === 'touch' && this.time - this.liftTime < 0.3;
    const want = this.hasPointer && (this.inside || keep || lingering) ? 1 : 0;
    {
      const w = want ? 18 : 24, z = want ? 0.55 : 1;
      const a = w * w * (want - this.appear) - 2 * z * w * this.appearVel;
      this.appearVel += a * dt;
      this.appear += this.appearVel * dt;
      if (this.appear < 0) { this.appear = 0; this.appearVel = 0; }
    }

    try {
      this.ctl.update(dt, frozen);
    } catch (err) {
      if (!this.drawFailed) console.error('[hand] tool update failed', err);
      this.drawFailed = true;
    }
    // impact frame: the frame traces the tool from this canvas, so it is still drawn, just not shown
    const hide = !!this.host.impactHidesTool?.();
    if (hide !== this.hiddenForImpact) {
      this.hiddenForImpact = hide;
      this.overlay.style.visibility = hide ? 'hidden' : '';
    }
    // traps other tools left in the room (banana peels) stay live while this tool is equipped
    let traps: ToolController[] | null = null;
    for (const c of this.ctls.values()) if (c !== this.ctl && c.lingers && c.linger) (traps ??= []).push(c);
    if (this.appear <= 0.01 && !want && !this.ctl.busy && !this.ctl.effects && !traps) {
      this.clearOverlay();
      return;
    }
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    g.globalAlpha = 1;
    // no drop shadows while traced: they would become lines too
    artFlags.shadows = !hide;
    if (traps) {
      for (const c of traps) {
        try { c.linger!(dt, frozen, g); } catch (err) { console.error('[hand] lingering tool failed', err); }
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalAlpha = 1;
      }
    }
    try {
      this.ctl.draw(g, dt);
    } catch (err) {
      if (!this.drawFailed) console.error('[hand] tool draw failed', err);
      this.drawFailed = true;
    } finally {
      artFlags.shadows = true;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    this.drewLastFrame = true;
  }

  // ---------------------------------------------------------------------------------
  // Overlay
  // ---------------------------------------------------------------------------------

  private syncOverlaySize() {
    const { width, height } = this.host.viewport();
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    if (width === this.overlayW && height === this.overlayH && dpr === this.overlayDpr) return;
    this.overlayW = width;
    this.overlayH = height;
    this.overlayDpr = dpr;
    this.overlay.width = Math.max(1, Math.round(width * dpr));
    this.overlay.height = Math.max(1, Math.round(height * dpr));
    this.drewLastFrame = true; // force a clear
  }

  private clearOverlay() {
    if (!this.drewLastFrame) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    this.drewLastFrame = false;
  }

  dispose() {
    for (const c of this.ctls.values()) {
      try { c.reset(); } catch { /* ignore */ }
    }
    this.overlay.remove();
  }
}
