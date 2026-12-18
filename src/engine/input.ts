import * as THREE from 'three';
import type { Entity, GrabCandidate, GrabHandle, TapEvent } from '../core/contracts';
import { getRoomBounds, insideRoom } from './bounds';
import type { StageCamera } from './camera';
import { HAND, pickAtPoint, pickDistance, type Hand, type PointerKind } from '../hand';

const VEL_SAMPLES = 8;
const VEL_WINDOW_MS = 90;
const MAX_FLING_SPEED = 14;
const HOVER_PICK_MS = 45;
const RAY_Z = 9;

/** The event's own timestamp (same clock as performance.now) when it looks sane, else `now`. */
const eventTime = (e: Event, now: number) =>
  e.timeStamp > 0 && Math.abs(e.timeStamp - now) < 1000 ? e.timeStamp : now;

/**
 * Gesture map (2D; mouse left button or one finger — other buttons / extra fingers are ignored)
 *   starting ON a grabbable entity:
 *     quick click/tap          -> punch (hand jabs; entity.receiveHit)
 *     hold 260 ms or drag      -> grab; release with velocity = throw
 *   starting OFF entities:
 *     quick click/tap          -> whiff jab (+ onTap)
 *     drag                     -> swipe: slap whatever the hand passes through
 * Tools change what these do (hand.tap / swipe hits); hold tools (taser, water, feather) skip
 * all that: press = use, release = stop (a quick tap is a short use).
 */
type Mode = 'idle' | 'pending' | 'grab' | 'swipe' | 'use';

interface SlapState {
  inside: boolean;
  lastInside: number;
  lastSlap: number;
}

export interface InputHost {
  readonly canvas: HTMLCanvasElement;
  readonly stage: StageCamera;
  readonly entities: readonly Entity[];
  readonly hand: Hand;
  /** Canvas size in CSS px. */
  viewport(): { width: number; height: number };
  emitTap(e: TapEvent): void;
}

export class InputController {
  /** The finger / mouse in world space (z = 0) while it is over the room, else null. */
  pointerWorld: THREE.Vector3 | null = null;

  private readonly host: InputHost;
  private mode: Mode = 'idle';
  private kind: PointerKind = 'mouse';
  private activeId = -1;

  // primary pointer state (canvas-relative CSS px)
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private lastMoveTime = 0;
  private screenX = 0;
  private screenY = 0;

  // entity under the press
  private candidate: GrabCandidate | null = null;
  private candidateEntity: Entity | null = null;

  // grab state
  private handle: GrabHandle | null = null;
  private readonly grabTarget = new THREE.Vector3();
  /** Unclamped finger position: throw velocity comes from the finger, not the clamped target. */
  private readonly rawTarget = new THREE.Vector3();
  private readonly sampleT = new Float64Array(VEL_SAMPLES);
  private readonly sampleP = new Float32Array(VEL_SAMPLES * 2);
  private sampleCount = 0;
  private sampleHead = 0;

  // swipe / slap
  private readonly slapStates = new Map<Entity, SlapState>();
  /** Time (ms) of the last finger sample that was swept: the segment speed comes from it. */
  private lastSweepTime = 0;
  private readonly segDir = new THREE.Vector3();

  // hover
  private hoverMouse = false;
  private lastHoverPick = 0;

  // scratch
  private readonly ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
  private readonly world = new THREE.Vector3();
  private readonly pw = new THREE.Vector3();
  private readonly releaseVel = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private rect: DOMRect | null = null;
  private rectTime = 0;

  private readonly abort = new AbortController();

  constructor(host: InputHost) {
    this.host = host;
    const c = host.canvas;
    const opts: AddEventListenerOptions = { signal: this.abort.signal };
    c.style.touchAction = 'none';
    c.style.cursor = 'none'; // the hand is the cursor
    c.addEventListener('pointerdown', this.onDown, opts);
    c.addEventListener('pointermove', this.onMove, opts);
    c.addEventListener('pointerup', this.onUp, opts);
    c.addEventListener('pointercancel', this.onCancel, opts);
    c.addEventListener('lostpointercapture', this.onLostCapture, opts);
    c.addEventListener('pointerenter', this.onEnter, opts);
    c.addEventListener('pointerleave', this.onLeave, opts);
    c.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
    c.addEventListener('gesturestart', (e) => e.preventDefault(), opts); // iOS Safari pinch
  }

  get isGrabbing() { return this.mode === 'grab'; }

  /** Call once per rendered frame (before physics). */
  update(_dt: number, now: number) {
    if (this.mode === 'pending' && now - this.downTime >= HAND.holdToGrabMs) {
      if (this.candidate) this.beginGrab(now);
      else this.enterSwipe();
    }
    if (this.mode === 'grab' && this.handle) {
      // re-send every frame so the creature keeps being pulled even if the finger rests
      this.toGrabTarget(this.screenX, this.screenY);
      this.handle.move(this.grabTarget);
      this.host.hand.grabTo(this.grabTarget);
      this.pushSample(now);
    }
    // Mouse resting over a creature that moves: refresh hover now and then.
    if (this.hoverMouse && this.mode === 'idle' && now - this.lastHoverPick > 150) this.updateHover(now);
  }

  // ---------------------------------------------------------------------------
  private getRect(): DOMRect {
    const now = performance.now();
    if (!this.rect || now - this.rectTime > 500) {
      this.rect = this.host.canvas.getBoundingClientRect();
      this.rectTime = now;
    }
    return this.rect;
  }

  /** Client -> canvas-relative CSS px (stored in screenX/Y). */
  private local(e: PointerEvent | { clientX: number; clientY: number }) {
    const r = this.getRect();
    this.screenX = e.clientX - r.left;
    this.screenY = e.clientY - r.top;
  }

  private toWorld(x: number, y: number, out: THREE.Vector3) {
    const { width, height } = this.host.viewport();
    return this.host.stage.screenToWorld(x, y, width, height, out);
  }

  /** A ray straight into the screen through a canvas point (orthographic). */
  private setRay(x: number, y: number) {
    this.toWorld(x, y, this.world);
    this.ray.origin.set(this.world.x, this.world.y, RAY_Z);
    this.ray.direction.set(0, 0, -1);
    return this.ray;
  }

  /** Tell the hand where the pointer is (exactly; no offset). */
  private feedHand() {
    this.toWorld(this.screenX, this.screenY, this.world);
    this.host.hand.setPointer(this.world.x, this.world.y, this.kind);
    if (insideRoom(this.world.x, this.world.y)) this.pointerWorld = this.pw.copy(this.world);
    else this.pointerWorld = null;
  }

  /** Closest entity under the canvas point that accepts a grab. */
  private pickAt(x: number, y: number): boolean {
    const ray = this.setRay(x, y).clone(); // entities may keep it
    let best: GrabCandidate | null = null;
    let bestEntity: Entity | null = null;
    const list = this.host.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.pick) continue;
      let c: GrabCandidate | null = null;
      try {
        c = e.pick(ray);
      } catch (err) {
        console.error('[engine] pick() failed', err);
      }
      if (c && Number.isFinite(c.distance) && c.distance >= 0 && (!best || c.distance < best.distance)) {
        best = c;
        bestEntity = e;
      }
    }
    this.candidate = best;
    this.candidateEntity = bestEntity;
    return best !== null;
  }

  private updateHover(now: number) {
    this.lastHoverPick = now;
    this.setRay(this.screenX, this.screenY);
    let over = false;
    const list = this.host.entities;
    for (let i = 0; i < list.length && !over; i++) {
      if (pickDistance(list[i], this.ray) !== null) over = true;
    }
    this.host.hand.setHover(over);
  }

  // --- grab ---------------------------------------------------------------------
  private beginGrab(now: number) {
    const cand = this.candidate;
    this.candidate = null;
    if (!cand) return;
    let handle: GrabHandle | null = null;
    try {
      handle = cand.begin();
    } catch (err) {
      console.error('[engine] begin() failed', err);
    }
    if (!handle) {
      this.enterSwipe();
      return;
    }
    this.handle = handle;
    this.mode = 'grab';
    this.sampleCount = 0;
    const grabPoint = this.toWorld(this.downX, this.downY, new THREE.Vector3());
    this.host.hand.setPressed(false);
    this.host.hand.beginGrab(grabPoint);
    this.toGrabTarget(this.screenX, this.screenY);
    handle.move(this.grabTarget);
    this.host.hand.grabTo(this.grabTarget);
    this.pushSample(now);
  }

  private toGrabTarget(x: number, y: number) {
    this.toWorld(x, y, this.grabTarget);
    this.rawTarget.copy(this.grabTarget);
    const b = getRoomBounds();
    const m = HAND.grabMargin;
    this.grabTarget.set(
      THREE.MathUtils.clamp(this.grabTarget.x, b.left + m, b.right - m),
      THREE.MathUtils.clamp(this.grabTarget.y, b.floor + 0.05, b.ceiling - m),
      0,
    );
  }

  private pushSample(now: number) {
    const h = this.sampleHead;
    this.sampleT[h] = now;
    this.sampleP[h * 2] = this.rawTarget.x;
    this.sampleP[h * 2 + 1] = this.rawTarget.y;
    this.sampleHead = (h + 1) % VEL_SAMPLES;
    this.sampleCount = Math.min(VEL_SAMPLES, this.sampleCount + 1);
  }

  /** Finger velocity over the last ~90ms (damped if the finger stopped before lifting). */
  private computeReleaseVelocity(now: number): THREE.Vector3 {
    const v = this.releaseVel.set(0, 0, 0);
    if (this.sampleCount < 2) return v;
    const newest = (this.sampleHead - 1 + VEL_SAMPLES) % VEL_SAMPLES;
    if (now - this.sampleT[newest] > VEL_WINDOW_MS) return v;
    let oldest = newest;
    for (let k = 1; k < this.sampleCount; k++) {
      const idx = (newest - k + VEL_SAMPLES) % VEL_SAMPLES;
      if (this.sampleT[newest] - this.sampleT[idx] > VEL_WINDOW_MS) break;
      oldest = idx;
    }
    const dtMs = this.sampleT[newest] - this.sampleT[oldest];
    if (dtMs < 8) return v;
    const s = 1000 / dtMs;
    v.set(
      (this.sampleP[newest * 2] - this.sampleP[oldest * 2]) * s,
      (this.sampleP[newest * 2 + 1] - this.sampleP[oldest * 2 + 1]) * s,
      0,
    );
    if (now - this.lastMoveTime > 100) v.multiplyScalar(0.25);
    const len = v.length();
    if (len > MAX_FLING_SPEED) v.multiplyScalar(MAX_FLING_SPEED / len);
    return v;
  }

  private endGrab(now: number, cancelled: boolean) {
    const h = this.handle;
    this.handle = null;
    if (!h) return;
    const v = cancelled ? this.releaseVel.set(0, 0, 0) : this.computeReleaseVelocity(now);
    const out = v.clone();
    try {
      h.release(out);
    } catch (err) {
      console.error('[engine] release() failed', err);
    }
    this.host.hand.endGrab(out);
  }

  // --- swipe / slap -------------------------------------------------------------
  private enterSwipe() {
    this.mode = 'swipe';
    this.candidate = null;
    this.candidateEntity = null;
    this.host.hand.setPressed(false);
    this.host.hand.setSwipe(true);
  }

  /**
   * Sweep the finger's whole segment from canvas point (x0,y0) to (x1,y1): slap every entity
   * it passes through. The slap speed comes from this segment (finger distance / event time),
   * so it works even when several moves arrive within one frame or on the very first move.
   */
  private sweep(x0: number, y0: number, x1: number, y1: number, now: number) {
    const list = this.host.entities;
    const dtS = Math.max(HAND.sweepMinDt, (now - this.lastSweepTime) / 1000);
    this.lastSweepTime = now;
    if (list.length === 0) return;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.min(64, Math.ceil(len / HAND.sweepStepPx)));
    const tSec = now / 1000;
    const a = this.toWorld(x0, y0, new THREE.Vector3());
    const b = this.toWorld(x1, y1, new THREE.Vector3());
    const segLen = a.distanceTo(b);
    const segSpeed = Math.min(HAND.slapMaxSpeed * 1.5, segLen / dtS);
    this.segDir.subVectors(b, a);
    if (segLen > 1e-6) this.segDir.divideScalar(segLen);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.pick) continue;
      let st = this.slapStates.get(e);
      if (!st) {
        st = { inside: false, lastInside: -1, lastSlap: -1 };
        this.slapStates.set(e, st);
      }
      let hitAny = false;
      let lastHit = false;
      for (let k = 1; k <= n; k++) {
        const f = k / n;
        const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
        lastHit = pickAtPoint(e, x, y);
        if (!lastHit) continue;
        hitAny = true;
        if (!st.inside && tSec - st.lastSlap > HAND.slapMinInterval) {
          this.hitPoint.set(x, y, 0);
          if (this.host.hand.slap(e, this.hitPoint, segSpeed, this.segDir)) {
            st.inside = true;
            st.lastSlap = tSec;
          }
        }
      }
      if (hitAny) st.lastInside = tSec;
      if (!lastHit && st.inside && tSec - st.lastInside > HAND.slapExitTime) st.inside = false;
    }
  }

  // ---------------------------------------------------------------------------
  private readonly onEnter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.kind = 'mouse';
    this.hoverMouse = true;
    this.local(e);
    this.feedHand();
    this.host.hand.setInside(true);
  };

  private readonly onDown = (e: PointerEvent) => {
    e.preventDefault();
    const now = performance.now();
    this.rect = null; // refresh layout on interaction
    const isMouse = e.pointerType === 'mouse';
    if (isMouse && e.button !== 0) return;
    if (this.activeId !== -1) return; // one pointer at a time
    try { this.host.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    this.activeId = e.pointerId;
    this.kind = isMouse || e.pointerType === 'pen' ? 'mouse' : 'touch';
    this.mode = 'pending';
    this.local(e);
    this.downX = this.screenX;
    this.downY = this.screenY;
    this.downTime = this.lastMoveTime = now;
    this.lastSweepTime = eventTime(e, now);
    const onEntity = this.pickAt(this.screenX, this.screenY);
    this.feedHand();
    const hand = this.host.hand;
    hand.setInside(true);
    hand.setDown(true);
    hand.setHover(onEntity);
    if (hand.holdUse) {
      // taser / water / feather: pressing uses the tool right away
      this.mode = 'use';
      this.candidate = null;
      hand.setPressed(false);
      hand.useStart(this.toWorld(this.screenX, this.screenY, new THREE.Vector3()), this.candidateEntity);
      return;
    }
    hand.setPressed(onEntity);
  };

  private readonly onMove = (e: PointerEvent) => {
    const now = performance.now();
    if (e.pointerId !== this.activeId) {
      // Mouse hover: the hand follows; creatures can look at it.
      if (e.pointerType === 'mouse' && this.activeId === -1) {
        this.kind = 'mouse';
        this.hoverMouse = true;
        this.local(e);
        this.feedHand();
        this.host.hand.setInside(true);
        if (now - this.lastHoverPick > HOVER_PICK_MS) this.updateHover(now);
      }
      return;
    }

    const px = this.screenX, py = this.screenY;
    const evt = eventTime(e, now);
    this.local(e);
    this.lastMoveTime = now;
    this.feedHand();

    if (this.mode === 'pending') {
      const moved = Math.hypot(this.screenX - this.downX, this.screenY - this.downY);
      if (moved > HAND.tapMaxPx) {
        if (this.candidate && !this.host.hand.dragSwings) {
          this.beginGrab(now);
        } else {
          this.enterSwipe();
          if (this.host.hand.sweeps) this.sweep(this.downX, this.downY, this.screenX, this.screenY, evt);
        }
      }
    } else if (this.mode === 'swipe') {
      if (this.host.hand.sweeps) this.sweep(px, py, this.screenX, this.screenY, evt);
    } else if (this.mode === 'grab' && this.handle) {
      this.toGrabTarget(this.screenX, this.screenY);
      this.handle.move(this.grabTarget);
      this.host.hand.grabTo(this.grabTarget);
      this.pushSample(now);
    }
  };

  private finishPointer(e: PointerEvent, cancelled: boolean) {
    if (e.pointerId !== this.activeId) return;
    const now = performance.now();
    this.activeId = -1;
    this.local(e);
    const hand = this.host.hand;
    if (this.mode === 'pending') {
      const moved = Math.hypot(this.screenX - this.downX, this.screenY - this.downY);
      if (!cancelled && moved <= HAND.tapMaxPx && now - this.downTime <= HAND.tapMaxMs) {
        const point = this.toWorld(this.screenX, this.screenY, new THREE.Vector3());
        const target = this.candidateEntity;
        hand.punch(point, target);
        // Entities that can't take a hit still get the classic tap (poke).
        if (!target || !target.receiveHit) {
          const ray = this.setRay(this.screenX, this.screenY).clone();
          this.host.emitTap({ ray, screen: { x: this.screenX, y: this.screenY } });
        }
      }
    } else if (this.mode === 'grab') {
      this.endGrab(now, cancelled);
    } else if (this.mode === 'swipe') {
      hand.setSwipe(false);
    } else if (this.mode === 'use') {
      hand.useEnd();
      const moved = Math.hypot(this.screenX - this.downX, this.screenY - this.downY);
      const target = this.candidateEntity;
      if (!cancelled && moved <= HAND.tapMaxPx && now - this.downTime <= HAND.tapMaxMs && (!target || !target.receiveHit)) {
        const ray = this.setRay(this.screenX, this.screenY).clone();
        this.host.emitTap({ ray, screen: { x: this.screenX, y: this.screenY } });
      }
    }
    hand.setPressed(false);
    hand.setDown(false);
    this.candidate = null;
    this.candidateEntity = null;
    this.mode = 'idle';
    this.slapStates.clear();
    if (e.pointerType !== 'mouse') {
      hand.touchLifted();
      hand.setHover(false);
      this.pointerWorld = null;
    }
  }

  private readonly onUp = (e: PointerEvent) => this.finishPointer(e, false);
  private readonly onCancel = (e: PointerEvent) => this.finishPointer(e, true);
  private readonly onLostCapture = (e: PointerEvent) => {
    if (e.pointerId === this.activeId) this.finishPointer(e, false);
  };
  private readonly onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && this.activeId === -1) {
      this.hoverMouse = false;
      this.pointerWorld = null;
      this.host.hand.setInside(false);
      this.host.hand.setHover(false);
    }
  };

  /**
   * End the current gesture (drop a grab, stop a hold tool, end a swipe) but keep the cursor:
   * used when the tool changes mid-gesture.
   */
  cancelGesture() {
    const now = performance.now();
    const hand = this.host.hand;
    if (this.mode === 'grab') this.endGrab(now, true);
    else if (this.mode === 'use') hand.useEnd();
    else if (this.mode === 'swipe') hand.setSwipe(false);
    if (this.activeId !== -1) {
      try { this.host.canvas.releasePointerCapture(this.activeId); } catch { /* ignore */ }
    }
    this.activeId = -1;
    this.candidate = null;
    this.candidateEntity = null;
    this.mode = 'idle';
    this.slapStates.clear();
    hand.setPressed(false);
    hand.setDown(false);
  }

  /** Force-release anything held (e.g. on pause / visibility change). */
  cancelAll() {
    const now = performance.now();
    if (this.mode === 'grab') this.endGrab(now, true);
    else if (this.mode === 'use') this.host.hand.useEnd();
    if (this.activeId !== -1) {
      try { this.host.canvas.releasePointerCapture(this.activeId); } catch { /* ignore */ }
    }
    this.activeId = -1;
    this.candidate = null;
    this.candidateEntity = null;
    this.mode = 'idle';
    this.slapStates.clear();
    this.pointerWorld = null;
    this.host.hand.reset();
    this.host.hand.setInside(false);
  }

  dispose() {
    this.cancelAll();
    this.abort.abort();
  }
}
