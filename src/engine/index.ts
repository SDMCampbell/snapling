import * as THREE from 'three';
import type { CreateGame, Entity, Game, HandEvent, ImpactFrameOptions, TapEvent, ToolId } from '../core/contracts';
import { Hand, TOOLS, isToolId } from '../hand';
import {
  fitStage, getRoomBounds, getStageView, onRoomBoundsChange, type RoomBounds, type ViewInsets,
} from './bounds';
import { StageCamera } from './camera';
import { ImpactFrames, type ImpactEnd, type ImpactRecord } from './impact';
import { InputController } from './input';
import { Particles, type BurstKind } from './particles';
import { createPhysics, type EnginePhysics } from './physics';
import { DebugStats } from './stats';

export * from './constants';
export * from './bounds';
export { loadJolt } from './physics';
export type { ImpactEnd, ImpactRecord } from './impact';
export { TOOLS, drawToolIcon } from '../hand';

/** localStorage key for the equipped tool. */
const TOOL_KEY = 'snapling.tool';

function loadTool(): ToolId | null {
  try {
    const v = localStorage.getItem(TOOL_KEY);
    return isToolId(v) ? v : null;
  } catch {
    return null;
  }
}

function saveTool(id: ToolId) {
  try { localStorage.setItem(TOOL_KEY, id); } catch { /* private mode */ }
}

/**
 * The Game, plus a few engine extras other modules may use (optional; everything in
 * the `Game` contract works without them).
 */
export interface EngineGame extends Game {
  readonly physics: EnginePhysics;
  /** Simulation time in seconds (does not advance while paused/hidden). */
  readonly time: number;
  /** True while the player is dragging something. */
  readonly isGrabbing: boolean;
  /** True when the `?debug` query flag is set. */
  readonly debug: boolean;
  /** Current renderer pixel ratio (adaptive, capped at 2). */
  readonly pixelRatio: number;
  /** The player's hand (cursor / puncher). Created automatically. */
  readonly hand: Hand;
  /** The 2D stage camera (fit + shake). */
  readonly stage: StageCamera;
  /** Current inner room bounds (same object as getRoomBounds()). */
  readonly roomBounds: RoomBounds;
  /** Subscribe to room bounds changes (resize / rotation). */
  onRoomBounds(cb: (b: RoomBounds) => void): () => void;
  /**
   * Screen insets (CSS px) covered by HUD: the room is fitted inside the rest of the canvas
   * (the backdrop still fills the whole canvas). Re-fits immediately.
   */
  setViewInsets(insets: Partial<ViewInsets>): void;
  /** The last impact frame played (tests / debugging), and how many have played. */
  readonly lastImpactFrame: ImpactRecord | null;
  readonly impactFrameCount: number;
  /** True while an impact frame holds time frozen. */
  readonly impactFrameActive: boolean;
  /** The equipped tool's big effect in flight (a falling anvil, a black hole) as a canvas CSS px box; false if none. */
  toolEffectRect(out: { l: number; t: number; r: number; b: number }): boolean;
  /** Debug / captures: stretch impact-frame timing by this factor (1 = normal). */
  impactTimeScale: number;
  /** Called when an impact frame snaps back (its `word`, for the HUD to pop up beside the hit). */
  onImpactEnd(cb: (e: ImpactEnd) => void): () => void;
}

const MAX_DPR = 2;
/** Skip rAF callbacks closer than this (caps 120 Hz displays at 60 fps rendering). */
const MIN_FRAME_MS = 9.5;
const MAX_FRAME_DT = 0.1;

export const createGame: CreateGame = async (container) => {
  const physics = await createPhysics();
  return buildGame(container, physics);
};

function buildGame(container: HTMLElement, physics: EnginePhysics): EngineGame {
  const debug = new URLSearchParams(location.search).has('debug');
  const ac = new AbortController();
  const signal = ac.signal;

  // --- DOM ----------------------------------------------------------------------
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const canvas = document.createElement('canvas');
  canvas.className = 'snapling-canvas';
  Object.assign(canvas.style, {
    display: 'block',
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    touchAction: 'none',
    userSelect: 'none',
    webkitUserSelect: 'none',
    outline: 'none',
  } as Partial<CSSStyleDeclaration>);
  canvas.style.setProperty('-webkit-tap-highlight-color', 'transparent');
  container.appendChild(canvas);

  // --- Renderer -------------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // 2D: flat art, colours as authored (no filmic curve).
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  // r187: PCFShadowMap is the soft (Vogel-disk, hardware-filtered) PCF; PCFSoftShadowMap was removed.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0xe9a99a, 1);

  const deviceDpr = Math.max(1, window.devicePixelRatio || 1);
  const maxDpr = Math.min(MAX_DPR, deviceDpr);
  const minDpr = Math.min(maxDpr, 1);
  let dpr = maxDpr;
  let dprCeiling = maxDpr;
  renderer.setPixelRatio(dpr);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9a99a);

  const stage = new StageCamera();
  const camera = stage.camera;

  const particles = new Particles();
  scene.add(particles.points);

  // --- Entities & taps ------------------------------------------------------------
  const entities: Entity[] = [];
  const entitySnapshot: Entity[] = [];
  const failedEntities = new WeakSet<Entity>();
  const tapListeners: Array<(e: TapEvent) => void> = [];
  const handListeners: Array<(e: HandEvent) => void> = [];

  // --- Juice: hit-stop + shake -----------------------------------------------------
  const MAX_HIT_STOP_MS = 120;
  let hitStopUntil = 0;
  const hitStop = (ms: number) => {
    if (!(ms > 0)) return;
    const until = performance.now() + Math.min(MAX_HIT_STOP_MS, ms);
    if (until > hitStopUntil) hitStopUntil = until;
  };
  const shake = (intensity: number) => stage.addTrauma(intensity);
  // Slow motion (the K.O. finisher): time scale `slowScale`, easing back to 1 over the last 40%.
  let slowFrom = 0, slowUntil = 0, slowScale = 1;
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const slowMo = (scale: number, ms: number) => {
    if (reducedMotion || !(ms > 0) || !(scale > 0)) return;
    slowFrom = performance.now(); slowUntil = slowFrom + Math.min(1500, ms); slowScale = Math.max(0.05, Math.min(1, scale));
  };
  const timeScale = (now: number) => {
    if (now >= slowUntil) return 1;
    const t = (now - slowFrom) / (slowUntil - slowFrom);
    return t < 0.6 ? slowScale : slowScale + (1 - slowScale) * ((t - 0.6) / 0.4);
  };
  const zoomPunch = (at: THREE.Vector3, zoom: number, ms: number) => {
    if (reducedMotion || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
    stage.punch(at.x, at.y, zoom, ms / 1000, at); // `at` may be live (the creature): the camera follows it
  };
  const burst = (kind: BurstKind, at: THREE.Vector3) => {
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z)) return;
    particles.burst(kind, at);
  };

  // --- The hand (the cursor; punches, slaps, grabs) --------------------------------
  // --- Sizing state (declared early: hand + input read it) --------------------------
  let width = 0;
  let height = 0;
  const insets: ViewInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  const viewport = () => ({ width: Math.max(1, width), height: Math.max(1, height) });

  // --- Impact frames (anime freeze-frames on big hits) -------------------------------
  let hand: Hand | null = null;
  const impact = new ImpactFrames({
    renderer, scene, camera, stage, container, viewport,
    toolCanvas: () => hand?.canvas ?? null,
  });
  const impactFrame = (opts: ImpactFrameOptions): boolean => {
    try { return impact.trigger(opts); } catch (err) { console.error('[engine] impact frame failed', err); return false; }
  };

  hand = new Hand({
    container,
    stage,
    entities,
    viewport,
    burst,
    shake,
    hitStop,
    impactFrame,
    impactHidesTool: () => impact.hidesTool(),
    puddle: (x, y, size) => particles.puddle(x, y, size),
    setGravity: (scale) => physics.setGravityScale?.(scale),
    emitHand(e) {
      for (const cb of handListeners.slice()) {
        try { cb(e); } catch (err) { console.error('[engine] hand listener failed', err); }
      }
    },
  });

  const input = new InputController({
    canvas,
    stage,
    viewport,
    entities,
    hand,
    emitTap(e) {
      for (const cb of tapListeners.slice()) {
        try { cb(e); } catch (err) { console.error('[engine] tap listener failed', err); }
      }
    },
  });

  // --- Tools ------------------------------------------------------------------------
  const setTool = (id: ToolId) => {
    if (!isToolId(id) || id === hand.tool) return;
    input.cancelGesture(); // let go of anything held with the old tool
    hand.setTool(id);
    saveTool(id);
  };
  {
    const saved = loadTool();
    if (saved) hand.setTool(saved);
  }
  // Desktop: number keys 1-9 (and 0 for the tenth) pick tools (in toolbox order).
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || disposed) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    let n = e.key.length === 1 ? e.key.charCodeAt(0) - 48 : -1;
    if (n === 0) n = 10;
    if (n >= 1 && n <= 10 && n <= TOOLS.length) setTool(TOOLS[n - 1].id);
  }, { signal });

  // --- Loop state (declared before sizing, which may render once) -----------------
  let running = false;
  let userPaused = false;
  let lastFrame = 0;
  let simTime = 0;
  let disposed = false;

  // --- Sizing: fit the 2D stage to the canvas ---------------------------------------------
  const renderOnce = () => {
    if (disposed || width === 0) return;
    stage.update(0);
    renderer.render(scene, camera);
  };
  const refit = () => {
    fitStage(width, height, insets); // notifies room / avatar listeners when the bounds change
    stage.setView(getStageView());
    particles.setPixelsPerMeter(getRoomBounds().pxPerMeter * dpr);
  };
  // Bodies left outside after the room shrank (rotation, window resize) are put back inside.
  const unsubBounds = onRoomBoundsChange((b) => {
    try {
      physics.keepInside(b.left, b.right, b.floor, b.ceiling);
    } catch (err) {
      console.error('[engine] keepInside failed', err);
    }
  });
  const resize = (force = false) => {
    if (disposed) return;
    const w = Math.max(1, Math.round(container.clientWidth));
    const h = Math.max(1, Math.round(container.clientHeight));
    if (!force && w === width && h === height && renderer.getPixelRatio() === dpr) return;
    width = w;
    height = h;
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    refit();
    if (!running) renderOnce();
  };
  const ro = new ResizeObserver(() => resize());
  ro.observe(container);
  window.addEventListener('resize', () => resize(), { signal });
  window.addEventListener('orientationchange', () => {
    // Some mobile browsers report the old size during the event itself.
    resize();
    setTimeout(() => resize(), 300);
  }, { signal });

  // --- Debug overlay -------------------------------------------------------------------
  const stats = debug ? new DebugStats(container) : null;

  // --- Adaptive resolution ------------------------------------------------------------
  let perfWindowStart = 0;
  let perfFrames = 0;
  let perfIntervalSum = 0;
  let goodWindows = 0;
  let warmupUntil = 0;
  const setDpr = (v: number) => {
    if (Math.abs(v - dpr) < 1e-3) return;
    dpr = v;
    width = 0; // force resize
    resize();
  };
  const adaptDpr = (now: number, intervalMs: number) => {
    if (now < warmupUntil) return;
    if (perfWindowStart === 0) perfWindowStart = now;
    perfFrames++;
    perfIntervalSum += intervalMs;
    if (now - perfWindowStart < 2000) return;
    const avg = perfIntervalSum / perfFrames;
    perfWindowStart = now;
    perfFrames = 0;
    perfIntervalSum = 0;
    if (avg > 24 && dpr > minDpr) {
      dprCeiling = dpr; // don't climb back to a level that struggled
      goodWindows = 0;
      setDpr(Math.max(minDpr, dpr - 0.25));
    } else if (avg < 18) {
      goodWindows++;
      if (goodWindows >= 4 && dpr < dprCeiling - 1e-3) {
        goodWindows = 0;
        setDpr(Math.min(dpr + 0.25, dprCeiling));
      }
    } else {
      goodWindows = 0;
    }
  };

  // --- Loop -------------------------------------------------------------------------------
  const frame = (now: number) => {
    if (!running) return;
    if (lastFrame !== 0 && now - lastFrame < MIN_FRAME_MS) return;
    const intervalMs = lastFrame === 0 ? 1000 / 60 : now - lastFrame;
    lastFrame = now;
    const dt = Math.min(intervalMs / 1000, MAX_FRAME_DT);
    const t0 = performance.now();

    input.update(dt, t0);
    impact.update(t0);
    const frozen = t0 < hitStopUntil || impact.freezing(t0);
    // Hit-stop: physics and entity animation freeze; particles, camera and hand keep going.
    // Slow motion: physics, creature and particles run at timeScale; the hand and camera at real time.
    const ts = timeScale(t0);
    const simDt = dt * ts;
    const steps = frozen ? 0 : physics.advance(dt, ts);
    if (!frozen) simTime += simDt;

    const n = frozen ? 0 : entities.length;
    entitySnapshot.length = n;
    for (let i = 0; i < n; i++) entitySnapshot[i] = entities[i];
    for (let i = 0; i < n; i++) {
      const e = entitySnapshot[i];
      try {
        e.update(simDt, simTime);
      } catch (err) {
        if (!failedEntities.has(e)) {
          failedEntities.add(e);
          console.error('[engine] entity update failed', err);
        }
      }
    }
    entitySnapshot.length = 0;

    particles.update(simDt, simTime);
    stage.update(dt);
    hand.update(dt, frozen);
    if (!impact.render(t0)) renderer.render(scene, camera);
    impact.drawOverlay(t0);

    adaptDpr(now, intervalMs);
    if (stats) {
      stats.frame(performance.now() - t0, physics.lastStepMs, steps, renderer, physics.system.GetNumBodies(), dpr);
    }
  };

  const updateRunning = () => {
    const shouldRun = !disposed && !userPaused && document.visibilityState !== 'hidden';
    if (shouldRun === running) return;
    running = shouldRun;
    if (running) {
      lastFrame = 0;
      warmupUntil = performance.now() + 2500;
      perfWindowStart = 0;
      perfFrames = 0;
      perfIntervalSum = 0;
      renderer.setAnimationLoop(frame);
    } else {
      renderer.setAnimationLoop(null);
      input.cancelAll();
    }
  };

  document.addEventListener('visibilitychange', updateRunning, { signal });
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault(), { signal });

  resize();
  impact.prewarm();
  updateRunning();

  const game: EngineGame = {
    scene,
    camera,
    renderer,
    physics,
    canvas,
    get pointerWorld() { return input.pointerWorld; },
    get time() { return simTime; },
    get isGrabbing() { return input.isGrabbing; },
    get pixelRatio() { return dpr; },
    hand,
    stage,
    debug,
    tools: TOOLS,
    get tool() { return hand.tool; },
    get toolCooldown() { return hand.cooldown; },
    toolEffectRect: (out) => hand.effectRect(out),
    setTool,
    setGravity: (scale) => physics.setGravityScale?.(scale),
    get roomBounds() { return getRoomBounds(); },
    onRoomBounds: (cb) => onRoomBoundsChange(cb),
    setViewInsets(next) {
      const clampPx = (v: number | undefined, cur: number) => (v === undefined || !Number.isFinite(v) ? cur : Math.max(0, v));
      insets.top = clampPx(next.top, insets.top);
      insets.right = clampPx(next.right, insets.right);
      insets.bottom = clampPx(next.bottom, insets.bottom);
      insets.left = clampPx(next.left, insets.left);
      resize(true);
    },
    add(entity) {
      if (entities.includes(entity)) return;
      entities.push(entity);
      if (entity.object3d && !entity.object3d.parent) scene.add(entity.object3d);
    },
    remove(entity) {
      const i = entities.indexOf(entity);
      if (i >= 0) entities.splice(i, 1);
      if (entity.object3d && entity.object3d.parent === scene) scene.remove(entity.object3d);
    },
    focus() {
      // 2D: the whole room is always on screen; the camera does not follow.
    },
    burst,
    shake,
    hitStop,
    slowMo,
    zoomPunch,
    impactFrame,
    setImpactFrameLevel(level) { impact.setLevel(level); },
    get lastImpactFrame() { return impact.last; },
    get impactFrameCount() { return impact.count; },
    get impactFrameActive() { return impact.active; },
    get impactTimeScale() { return impact.timeScale; },
    set impactTimeScale(v: number) { impact.timeScale = Number.isFinite(v) && v > 0 ? v : 1; },
    onImpactEnd: (cb) => impact.onEnd(cb),
    onHand(cb) {
      handListeners.push(cb);
      return () => {
        const i = handListeners.indexOf(cb);
        if (i >= 0) handListeners.splice(i, 1);
      };
    },
    onTap(cb) {
      tapListeners.push(cb);
      return () => {
        const i = tapListeners.indexOf(cb);
        if (i >= 0) tapListeners.splice(i, 1);
      };
    },
    pause() {
      userPaused = true;
      updateRunning();
    },
    resume() {
      userPaused = false;
      updateRunning();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      updateRunning();
      renderer.setAnimationLoop(null);
      ac.abort();
      ro.disconnect();
      unsubBounds();
      input.dispose();
      // Entities first: they may own Jolt bodies that must go before the physics system.
      for (const e of entities.slice().reverse()) {
        try { e.dispose(); } catch (err) { console.error('[engine] entity dispose failed', err); }
        if (e.object3d?.parent) e.object3d.parent.remove(e.object3d);
      }
      entities.length = 0;
      tapListeners.length = 0;
      handListeners.length = 0;
      hand.dispose();
      impact.dispose();
      particles.dispose();
      stats?.dispose();
      physics.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
  return game;
}
